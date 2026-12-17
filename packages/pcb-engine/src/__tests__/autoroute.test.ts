import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { mm, type ProjectDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { buildConnectivity, getExample } from '@circuitforge/schematic-engine';
import { computeRatsnest, runDrc } from '../analysis';
import { autoroutePcb, type AutorouteOptions } from '../autoroute';
import { buildBoardModel } from '../board';
import { createBoard, flipFootprints, syncPcbFromSchematic } from '../edit';
import { PCB_EXAMPLES } from '../examples';
import { getFootprint } from '../footprints';
import { buildPcbNetlist } from '../nets';

const netlistOf = (doc: ProjectDocument) => buildPcbNetlist(doc, buildConnectivity(doc, library), library, getFootprint, doc.pcb!.settings.logicSupplyNet);

function route(doc: ProjectDocument, options: AutorouteOptions = {}) {
  const { pcb, report } = autoroutePcb(doc.pcb!, getFootprint, netlistOf(doc).padNet, options);
  const routed = { ...doc, pcb };
  const model = buildBoardModel(pcb, getFootprint, netlistOf(routed).padNet);
  const drc = runDrc(model);
  return { doc: routed, report, drc, ratsnest: computeRatsnest(model) };
}

const exampleE = () => PCB_EXAMPLES[0]!.build(library);
const unrouted = (doc: ProjectDocument) => produce(doc, (d) => void (d.pcb!.tracks = []));
const errors = (drc: { severity: string; code: string; message: string }[]) => drc.filter((v) => v.severity === 'error').map((v) => `${v.code}: ${v.message}`);
const geometry = (doc: ProjectDocument) => doc.pcb!.tracks.map((t) => `${t.layer}:${t.start.x},${t.start.y}-${t.end.x},${t.end.y}:${t.net}`).concat(doc.pcb!.vias.map((v) => `via:${v.position.x},${v.position.y}`));

describe('autorouter', () => {
  it('routes Example E from scratch: every connection, DRC clean, no dangling ends', () => {
    const { report, drc, ratsnest } = route(unrouted(exampleE()));
    expect(report.connections).toBe(3);
    expect(report.routed).toBe(3);
    expect(report.failed).toEqual([]);
    expect(ratsnest).toEqual([]);
    expect(errors(drc)).toEqual([]);
    expect(drc.filter((v) => v.code === 'DANGLING_TRACK')).toEqual([]);
    expect(report.vias).toBe(0); // a single-sided layout exists, so no via is worth its cost
    expect(report.tracks).toBeGreaterThan(0);
  });

  it('leaves a finished board alone', () => {
    const doc = exampleE();
    const { doc: out, report } = route(doc);
    expect(report.connections).toBe(0);
    expect(out.pcb!.tracks).toEqual(doc.pcb!.tracks);
  });

  it('goes round a top-layer barrier on the bottom layer, with vias, and stays DRC clean', () => {
    // Unassigned copper across the board between J1 (left) and R1 / D1 (right).
    const blocked = produce(unrouted(exampleE()), (d) => {
      d.pcb!.tracks.push({ id: 'barrier', layer: 'F.Cu', start: { x: mm(10), y: mm(1) }, end: { x: mm(10), y: mm(19) }, width: mm(0.25), net: '' });
    });
    const { doc, report, drc, ratsnest } = route(blocked);
    expect(report.failed).toEqual([]);
    expect(ratsnest).toEqual([]);
    expect(report.vias).toBeGreaterThanOrEqual(2);
    expect(doc.pcb!.tracks.some((t) => t.layer === 'B.Cu')).toBe(true);
    expect(errors(drc)).toEqual([]);
    // Without vias the two J1 nets can't reach the SMD parts: reported, not faked.
    const noVias = route(blocked, { allowVias: false });
    expect(noVias.report.routed).toBe(1);
    expect(noVias.report.failed.map((f) => f.net).sort()).toEqual(['GND', 'VCC']);
    expect(errors(noVias.drc).filter((e) => !e.startsWith('UNROUTED'))).toEqual([]);
  });

  it('follows the design rules it is given (a wider clearance and track)', () => {
    const doc = produce(unrouted(exampleE()), (d) => {
      d.pcb!.rules.clearance = mm(0.4);
      d.pcb!.rules.trackWidth = mm(0.5);
    });
    const { doc: out, report, drc } = route(doc);
    expect(report.failed).toEqual([]);
    expect(out.pcb!.tracks.every((t) => t.width === mm(0.5))).toBe(true);
    expect(errors(drc)).toEqual([]);
  });

  it('routes a part flipped to the back on the bottom layer', () => {
    const base = unrouted(exampleE());
    const r1 = base.pcb!.footprints.find((f) => f.reference === 'R1')!.id;
    const { doc, report, drc } = route(flipFootprints(base, [r1]));
    expect(report.failed).toEqual([]);
    expect(errors(drc)).toEqual([]);
    expect(doc.pcb!.tracks.some((t) => t.layer === 'B.Cu')).toBe(true);
  });

  it('routes only the nets asked for', () => {
    const { report, ratsnest } = route(unrouted(exampleE()), { nets: ['GND'] });
    expect(report.connections).toBe(1);
    expect(report.routed).toBe(1);
    expect(ratsnest.map((r) => r.net).sort()).not.toContain('GND');
    expect(ratsnest).toHaveLength(2);
  });

  it('is deterministic', () => {
    const doc = unrouted(exampleE());
    expect(geometry(route(doc).doc)).toEqual(geometry(route(doc).doc));
  });

  it('routes boards created from the bundled schematics', () => {
    for (const id of ['led-current', 'and-gate-led']) {
      let doc = getExample(id)!.build(library);
      doc = createBoard(doc);
      doc = { ...doc, pcb: syncPcbFromSchematic(doc, buildConnectivity(doc, library), library, getFootprint).pcb };
      const { report, drc, ratsnest } = route(doc);
      expect(report.failed, id).toEqual([]);
      expect(ratsnest, id).toEqual([]);
      expect(errors(drc), id).toEqual([]);
    }
  });

  it('reports progress and can be stopped, keeping what it had', () => {
    const seen: number[] = [];
    const { report } = route(unrouted(exampleE()), { passes: 1, onProgress: (p) => seen.push(p.done) });
    expect(seen.at(-1)).toBe(3);
    const stopped = route(unrouted(exampleE()), { passes: 1, shouldStop: () => true });
    expect(stopped.report.stopped).toBe(true);
    expect(stopped.report.routed).toBe(0);
    expect(report.routed).toBe(3);
  });
});
