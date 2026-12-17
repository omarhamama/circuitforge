'use client';
import { produce } from 'immer';
import { parseEngineering, type ProjectDocument } from '@circuitforge/core-model';
import { library, parseErrorDetail } from '@circuitforge/component-library';
import { Label, Select } from '@/components/ui/input';
import { useI18n, type I18n } from '@/i18n/client';
import { diagnosticText } from '@/i18n/domain';
import { CommitField } from './Field';
import { Section } from './PropertiesPanel';
import { activeSheet, editor, useEditor } from '../store';

function setSim(recipe: (sim: ProjectDocument['simulation']) => void) {
  editor.commit(
    produce(useEditor.getState().doc, (d) => {
      recipe(d.simulation);
    }),
  );
}

/** A value in engineering notation; the parse error is shown like the properties panel's parameter errors. */
const quantity = (i: I18n, unit: string) => (v: string) => {
  const r = parseEngineering(v, unit);
  if (r.ok) return null;
  const detail = parseErrorDetail(r.error);
  return diagnosticText(i, { code: 'PARAMETER_VALUE', message: r.error, params: { ...detail.params, variant: detail.reason } });
};

/** Sweep values may carry either unit, depending on the swept source. */
const sweepValue = (i: I18n) => (v: string) => (parseEngineering(v, 'V').ok || parseEngineering(v, 'A').ok ? null : quantity(i, 'V')(v));

export function SimulationSettings() {
  const i18n = useI18n();
  const { t } = i18n;
  const m = t.editor.simSettings;
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const sim = doc.simulation;
  const sources = doc.schematic.sheets
    .flatMap((s) => s.components)
    .filter((c) => {
      const def = library.get(c.type);
      return def && ['dc_voltage_source', 'battery', 'dc_current_source', 'sine_voltage_source', 'pulse_voltage_source'].includes(def.id);
    });
  const sheet = activeSheet(doc);
  const hasDigital = doc.schematic.sheets.some((sh) => sh.components.some((c) => !!library.get(c.type)?.digital));

  return (
    <>
      <Section title={m.analysis}>
        <div className="space-y-1">
          <Label htmlFor="sim-analysis">{m.type}</Label>
          <Select id="sim-analysis" value={sim.activeAnalysis} disabled={readOnly} onChange={(e) => setSim((s) => void (s.activeAnalysis = e.target.value as 'op' | 'dc' | 'tran' | 'digital'))}>
            <option value="op">{m.op}</option>
            <option value="dc">{m.dc}</option>
            <option value="tran">{m.tran}</option>
            <option value="digital">{m.digital}</option>
          </Select>
        </div>
        {sim.activeAnalysis === 'op' ? <p className="text-xs text-fg-muted">{m.opHelp}</p> : null}
        {sim.activeAnalysis === 'dc' ? (
          <>
            <div className="space-y-1">
              <Label htmlFor="sim-dc-source">{m.sweptSource}</Label>
              <Select id="sim-dc-source" value={sim.dc.source} disabled={readOnly} onChange={(e) => setSim((s) => void (s.dc.source = e.target.value))}>
                <option value="">{m.chooseSource}</option>
                {sources.map((c) => (
                  <option key={c.id} value={c.reference}>
                    {c.reference} ({c.value})
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <CommitField id="sim-dc-start" label={m.start} mono value={sim.dc.start} disabled={readOnly} validate={sweepValue(i18n)} onCommit={(v) => setSim((s) => void (s.dc.start = v))} />
              <CommitField id="sim-dc-stop" label={m.stop} mono value={sim.dc.stop} disabled={readOnly} validate={sweepValue(i18n)} onCommit={(v) => setSim((s) => void (s.dc.stop = v))} />
              <CommitField id="sim-dc-step" label={m.step} mono value={sim.dc.step} disabled={readOnly} validate={sweepValue(i18n)} onCommit={(v) => setSim((s) => void (s.dc.step = v))} />
            </div>
          </>
        ) : null}
        {sim.activeAnalysis === 'tran' ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              <CommitField id="sim-tran-stop" label={m.stopTime} mono suffix="s" value={sim.tran.tstop} disabled={readOnly} validate={quantity(i18n, 's')} onCommit={(v) => setSim((s) => void (s.tran.tstop = v))} />
              <CommitField id="sim-tran-step" label={m.timeStep} mono suffix="s" value={sim.tran.tstep} disabled={readOnly} validate={quantity(i18n, 's')} onCommit={(v) => setSim((s) => void (s.tran.tstep = v))} />
            </div>
            <CommitField id="sim-tran-start" label={m.startSaving} mono suffix="s" value={sim.tran.tstart} disabled={readOnly} validate={(v) => (v.trim() === '' ? null : quantity(i18n, 's')(v))} onCommit={(v) => setSim((s) => void (s.tran.tstart = v))} />
            <label className="flex items-center gap-2 text-xs text-fg-muted">
              <input type="checkbox" checked={sim.tran.uic} disabled={readOnly} onChange={(e) => setSim((s) => void (s.tran.uic = e.target.checked))} className="accent-[var(--accent)]" />
              {m.uic}
            </label>
          </>
        ) : null}
        <p className="text-[11px] leading-relaxed text-fg-subtle">{m.notation}</p>
      </Section>
      {sim.activeAnalysis === 'digital' ? (
        <Section title={m.logic}>
          <p className="text-xs text-fg-muted">{m.logicHelp}</p>
          <div className="grid grid-cols-2 gap-2">
            <CommitField id="sim-logic-stop" label={m.stopTime} mono suffix="s" value={sim.digital.stopTime} disabled={readOnly} validate={quantity(i18n, 's')} onCommit={(v) => setSim((s) => void (s.digital.stopTime = v))} />
            <CommitField
              id="sim-logic-speed"
              label={m.liveSpeed}
              mono
              suffix="×"
              value={sim.digital.liveSpeed}
              disabled={readOnly}
              validate={quantity(i18n, '')}
              onCommit={(v) => setSim((s) => void (s.digital.liveSpeed = v))}
            />
          </div>
          <p className="text-[11px] text-fg-subtle">{m.liveSpeedHelp}</p>
        </Section>
      ) : null}
      {hasDigital ? (
        <Section title={m.interface}>
          <p className="text-xs text-fg-muted">{m.interfaceHelp}</p>
          <div className="grid grid-cols-3 gap-2">
            <CommitField id="sim-da-vdd" label={m.vdd} mono suffix="V" value={sim.digital.vdd} disabled={readOnly} validate={quantity(i18n, 'V')} onCommit={(v) => setSim((s) => void (s.digital.vdd = v))} />
            <CommitField id="sim-da-rout" label={m.rOut} mono suffix="Ω" value={sim.digital.outputResistance} disabled={readOnly} validate={quantity(i18n, 'Ω')} onCommit={(v) => setSim((s) => void (s.digital.outputResistance = v))} />
            <CommitField id="sim-da-edge" label={m.edge} mono suffix="s" value={sim.digital.edgeTime} disabled={readOnly} validate={quantity(i18n, 's')} onCommit={(v) => setSim((s) => void (s.digital.edgeTime = v))} />
          </div>
        </Section>
      ) : null}
      <Section title={m.sheet}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <dt className="text-fg-subtle">{m.name}</dt>
          <dd className="text-fg">
            <bdi>{sheet.name}</bdi>
          </dd>
          <dt className="text-fg-subtle">{m.components}</dt>
          <dd className="text-fg">{sheet.components.length}</dd>
          <dt className="text-fg-subtle">{m.wires}</dt>
          <dd className="text-fg">{sheet.wires.length}</dd>
        </dl>
        <p className="text-[11px] text-fg-subtle">{m.sheetHelp}</p>
      </Section>
    </>
  );
}
