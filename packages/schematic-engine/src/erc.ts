import type { ProjectDocument } from '@circuitforge/core-model';
import { checkParameterValue, type ComponentLibrary } from '@circuitforge/component-library';
import { naturalCompare, type Connectivity } from './connectivity';
import { diagnostic, type Diagnostic } from './diagnostics';
import { computePinPositions, pointKey, pointOnSegment } from './geometry';

/**
 * Electrical rule check: problems in the schematic itself, independent of
 * any particular simulation (those are reported by buildCircuitIR).
 */
export function runErc(doc: ProjectDocument, connectivity: Connectivity, library: ComponentLibrary): Diagnostic[] {
  const out: Diagnostic[] = [];
  const references = new Map<string, { id: string; sheetId: string }[]>();

  for (const sheet of doc.schematic.sheets) {
    for (const c of sheet.components) {
      const def = library.get(c.type);
      if (!def) {
        out.push(
          diagnostic('error', 'UNKNOWN_COMPONENT', `${c.reference}: unknown component type "${c.type}"`, {
            sheetId: sheet.id,
            componentIds: [c.id],
            params: { ref: c.reference, type: c.type },
          }),
        );
        continue;
      }
      if (def.kind === 'device') {
        const key = c.reference.toUpperCase();
        const list = references.get(key) ?? [];
        list.push({ id: c.id, sheetId: sheet.id });
        references.set(key, list);
      }
      // Canonical geometry guard: stored pins must match the definition.
      const expected = computePinPositions(def, c);
      const mismatch =
        expected.length !== c.pins.length ||
        expected.some((p, i) => {
          const actual = c.pins[i];
          return !actual || actual.id !== p.id || actual.number !== p.number || pointKey(actual.position) !== pointKey(p.position);
        });
      if (mismatch) {
        out.push(
          diagnostic('error', 'PIN_GEOMETRY_MISMATCH', `${c.reference}: stored pin positions do not match the symbol`, {
            sheetId: sheet.id,
            componentIds: [c.id],
            params: { ref: c.reference },
          }),
        );
      }
      for (const param of def.parameters) {
        const raw = c.properties[param.key] ?? param.default;
        const issue = checkParameterValue(param, raw);
        if (issue) {
          out.push(
            diagnostic('error', 'INVALID_PARAMETER', `${c.reference}: ${param.label}: ${issue.message}`, {
              sheetId: sheet.id,
              componentIds: [c.id],
              params: {
                ...issue.params,
                ...(issue.reason === 'other' ? { error: issue.message } : {}),
                variant: issue.reason,
                ref: c.reference,
                label: param.label,
                componentType: def.id,
                paramKey: param.key,
              },
            }),
          );
        }
      }
      for (const pin of c.pins) {
        if (def.pins.find((p) => p.number === pin.number)?.optional) continue;
        const netId = connectivity.pinNet.get(pin.id);
        const net = netId ? connectivity.netById.get(netId) : undefined;
        if (net && net.pins.length === 1 && net.wireIds.length === 0 && net.labelIds.length === 0 && net.junctionIds.length === 0) {
          const isPort = def.kind !== 'device';
          const named = pin.name && pin.name !== pin.number;
          out.push(
            diagnostic('warning', 'UNCONNECTED_PIN', isPort ? `${def.name} ${c.reference} is not connected` : `Pin ${c.reference}.${pin.number}${named ? ` (${pin.name})` : ''} is unconnected`, {
              sheetId: sheet.id,
              componentIds: [c.id],
              position: pin.position,
              params: isPort
                ? { variant: 'port', name: def.name, ref: c.reference, componentType: def.id }
                : named
                  ? { variant: 'namedPin', pin: `${c.reference}.${pin.number}`, pinName: pin.name }
                  : { variant: 'pin', pin: `${c.reference}.${pin.number}` },
            }),
          );
        }
      }
    }

    for (const junction of sheet.junctions) {
      const through = sheet.wires.filter((w) => pointOnSegment(junction.position, w.start, w.end)).length;
      if (through < 2) {
        out.push(diagnostic('warning', 'UNUSED_JUNCTION', 'Junction is not on two or more wires', { sheetId: sheet.id, position: junction.position }));
      }
    }

    for (const probe of sheet.probes) {
      if (probe.kind === 'voltage' && !connectivity.netAt(sheet.id, probe.position)) {
        out.push(
          diagnostic('warning', 'PROBE_UNCONNECTED', `Probe ${probe.name} is not on a wire or pin`, {
            sheetId: sheet.id,
            position: probe.position,
            params: { variant: 'voltage', probe: probe.name },
          }),
        );
      }
      if (probe.kind === 'current' && !sheet.components.some((c) => c.pins.some((p) => pointKey(p.position) === pointKey(probe.position)))) {
        out.push(
          diagnostic('warning', 'PROBE_UNCONNECTED', `Current probe ${probe.name} must sit on a component pin`, {
            sheetId: sheet.id,
            position: probe.position,
            params: { variant: 'current', probe: probe.name },
          }),
        );
      }
    }
  }

  for (const [, list] of references) {
    if (list.length > 1) {
      const refs = list.map((x) => doc.schematic.sheets.flatMap((s) => s.components).find((c) => c.id === x.id)!.reference);
      out.push(
        diagnostic('error', 'DUPLICATE_REFERENCE', `Duplicate reference ${refs[0]} (${list.length} components)`, {
          componentIds: list.map((x) => x.id),
          params: { ref: refs[0]!, count: list.length },
        }),
      );
    }
  }

  for (const end of connectivity.danglingEnds) {
    out.push(diagnostic('warning', 'DANGLING_WIRE', 'Wire end is not connected to anything', { sheetId: end.sheetId, wireIds: [end.wireId], position: end.point }));
  }

  for (const net of connectivity.nets) {
    if (net.conflictingNames.length > 0) {
      out.push(
        diagnostic('warning', 'NET_NAME_CONFLICT', `Net ${net.name} is also labeled ${net.conflictingNames.join(', ')}`, {
          netId: net.id,
          params: { net: net.name, names: net.conflictingNames.join(', '), count: net.conflictingNames.length },
        }),
      );
    }
    const devicePins = net.pins.filter((p) => library.get(p.componentType)?.kind === 'device');
    if (devicePins.length === 1 && (net.wireIds.length > 0 || net.labelIds.length > 0)) {
      const p = devicePins[0]!;
      out.push(
        diagnostic('warning', 'SINGLE_PIN_NET', `Net ${net.name} connects to only one pin (${p.reference}.${p.pinNumber})`, {
          netId: net.id,
          componentIds: [p.componentId],
          params: { net: net.name, pin: `${p.reference}.${p.pinNumber}` },
        }),
      );
    }
  }

  return out.sort((a, b) => severityRank(a) - severityRank(b) || naturalCompare(a.message, b.message));
}

function severityRank(d: Diagnostic): number {
  return d.severity === 'error' ? 0 : d.severity === 'warning' ? 1 : 2;
}
