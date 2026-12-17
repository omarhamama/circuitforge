'use client';
import { AlertCircle, AlertTriangle, Bot, Check, CircuitBoard, Play, RotateCcw, Search, Send, Sparkles, Stethoscope, Wand2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { library } from '@circuitforge/component-library';
import type { AiOperation } from '@circuitforge/schematic-engine';
import { Badge, Spinner } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useI18n, type I18n } from '@/i18n/client';
import { diagnosticText, errorText } from '@/i18n/domain';
import { cn } from '@/lib/utils';
import { renderSheetSvg } from '../editor/render/svg';
import { runLogic } from '../editor/logic';
import { runSimulation } from '../editor/simulation';
import { activeSheet, ercFor, useEditor } from '../editor/store';
import { applyProposal, askAssistant, cancelAssistant, checksSince, discardProposal, editOperation, loadAssistantStatus, previewProposal, quickAsk, setIncluded } from './commands';
import { operationError, operationText, verificationText, type TypeOf } from './describe';
import { Markdown } from './markdown';
import { useAssistant, type AssistantError, type AssistantStatus, type AssistantTurn, type Proposal } from './store';

function errorMessage(i18n: I18n, error: AssistantError): string {
  if (error.kind === 'cancelled') return i18n.t.assistant.panel.cancelled;
  if (error.kind === 'not-configured') return i18n.t.assistant.panel.notConfiguredError;
  return errorText(i18n, error.error);
}

/**
 * The electronics assistant: questions, reviews and diagnoses, and proposed
 * schematic changes shown as an editable preview. Nothing is applied until the
 * user applies it, and applied changes stay "untested" until ERC is clean and
 * a simulation has run on the changed circuit.
 */
export function AssistantPanel() {
  const status = useAssistant((s) => s.status);
  const statusError = useAssistant((s) => s.statusError);
  const turns = useAssistant((s) => s.turns);
  const pending = useAssistant((s) => s.pending);
  const error = useAssistant((s) => s.error);
  const scroller = useRef<HTMLDivElement>(null);
  const i18n = useI18n();
  const t = i18n.t.assistant.panel;

  useEffect(() => {
    void loadAssistantStatus();
  }, []);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [turns.length, pending]);

  if (!status) {
    return (
      <div className="grid h-full place-items-center p-4 text-center text-xs text-fg-muted" data-testid="assistant-panel">
        {statusError ? (
          <div>
            <AlertCircle className="mx-auto mb-2 size-5 text-danger" />
            {errorText(i18n, statusError)}
            <Button size="sm" variant="ghost" className="mt-2" onClick={() => void loadAssistantStatus(true)}>
              <RotateCcw /> {t.retry}
            </Button>
          </div>
        ) : (
          <Spinner />
        )}
      </div>
    );
  }
  if (!status.configured) return <NotConfigured status={status} />;

  return (
    <div className="flex h-full flex-col" data-testid="assistant-panel">
      <div className="flex items-center gap-1.5 border-b border-border px-3 py-1.5 text-[11px] text-fg-muted">
        <Bot className="size-3.5" />
        <span className="truncate" data-testid="assistant-model" title={status.model}>
          {status.model}
        </span>
        <Badge tone={status.local ? 'success' : 'neutral'}>{status.local ? t.local : status.provider === 'anthropic' ? 'Anthropic' : t.remote}</Badge>
        {turns.length > 0 ? (
          <Button size="sm" variant="ghost" className="ms-auto h-6 px-1.5 text-[11px]" disabled={!!pending} onClick={() => useAssistant.setState({ turns: [], error: null })} data-testid="assistant-clear">
            <RotateCcw /> {t.newConversation}
          </Button>
        ) : null}
      </div>
      <QuickActions />
      <div ref={scroller} className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-2" data-testid="assistant-thread">
        {turns.length === 0 && !pending ? (
          <p className="pt-2 text-xs leading-relaxed text-fg-muted">{t.intro}</p>
        ) : null}
        {turns.map((t) => (
          <Turn key={t.id} turn={t} />
        ))}
        {pending ? <Pending startedAt={pending.startedAt} /> : null}
        {error ? (
          <div className="flex items-start gap-1.5 rounded bg-danger-soft px-2 py-1.5 text-xs text-danger" data-testid="assistant-error">
            <AlertCircle className="mt-px size-3.5 shrink-0" />
            {errorMessage(i18n, error)}
          </div>
        ) : null}
      </div>
      <Composer />
      <p className="border-t border-border px-3 py-1.5 text-[10.5px] leading-snug text-fg-subtle" data-testid="assistant-disclaimer">
        {t.disclaimer}
      </p>
    </div>
  );
}

/** The server's reason in the interface language (English: the server's own text). */
function reasonText(i18n: I18n, status: AssistantStatus): string | undefined {
  const reasons = i18n.t.assistant.notConfigured.reasons as Record<string, string | undefined>;
  const template = status.reasonCode ? reasons[status.reasonCode] : undefined;
  return i18n.locale !== 'en' && template ? i18n.f(template, status.reasonParams) : status.reason;
}

function NotConfigured({ status }: { status: AssistantStatus }) {
  const i18n = useI18n();
  const t = i18n.t.assistant.notConfigured;
  const reason = reasonText(i18n, status);
  return (
    <div className="space-y-2 p-3 text-xs leading-relaxed text-fg-muted" data-testid="assistant-not-configured">
      <p className="flex items-center gap-1.5 font-medium text-fg">
        <Bot className="size-4" /> {t.title}
      </p>
      {reason ? <p>{reason}</p> : null}
      <p>{t.optional}</p>
      {/* Configuration is code (left to right); each comment line takes its own language's direction. */}
      <pre className="whitespace-pre-wrap break-words rounded bg-panel-3 px-2 py-1.5 font-mono text-[11px] text-fg [unicode-bidi:plaintext]" dir="ltr">
        {`${t.localComment}\nAI_BASE_URL=http://127.0.0.1:11434/v1\nAI_MODEL=${t.modelPlaceholder}\n\n${t.claudeComment}\nAI_PROVIDER=anthropic\nANTHROPIC_API_KEY=…`}
      </pre>
      <p>{t.keysStay}</p>
    </div>
  );
}

function QuickActions() {
  const pending = useAssistant((s) => !!s.pending);
  const simIssue = useEditor((s) => !!s.sim.error || !!s.logic.error || s.sim.diagnostics.length > 0 || s.logic.diagnostics.length > 0 || s.sim.phase === 'succeeded');
  const drcCount = useEditor((s) => (s.pcb.drc && s.pcb.drc.doc === s.doc ? s.pcb.drc.violations.length : 0));
  const { t: messages, p } = useI18n();
  const t = messages.assistant.quick;
  const actions = [
    { mode: 'explain' as const, label: t.explain, icon: <Sparkles />, enabled: true, title: t.explainTitle },
    { mode: 'review' as const, label: t.review, icon: <Search />, enabled: true, title: t.reviewTitle },
    { mode: 'diagnose' as const, label: t.diagnose, icon: <Stethoscope />, enabled: simIssue, title: simIssue ? t.diagnoseTitle : t.diagnoseDisabled },
    { mode: 'drc' as const, label: t.drc, icon: <CircuitBoard />, enabled: drcCount > 0, title: drcCount > 0 ? p(t.drcTitle, drcCount) : t.drcDisabled },
  ];
  return (
    <div className="flex flex-wrap gap-1 border-b border-border px-3 py-1.5">
      {actions.map((a) => (
        <Button key={a.mode} size="sm" variant="ghost" className="h-6 px-1.5 text-[11px] [&_svg]:size-3.5" disabled={pending || !a.enabled} title={a.title} onClick={() => quickAsk(a.mode)} data-testid={`assistant-quick-${a.mode}`}>
          {a.icon}
          {a.label}
        </Button>
      ))}
    </div>
  );
}

function Pending({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const { t: messages, f } = useI18n();
  const t = messages.assistant.pending;
  const seconds = Math.max(0, Math.round((now - startedAt) / 1000));
  return (
    <div className="flex items-center gap-2 text-xs text-fg-muted" data-testid="assistant-pending">
      <Spinner />
      {f(t.thinking, { seconds })}
      <Button size="sm" variant="ghost" className="ms-auto h-6 px-1.5 text-[11px]" onClick={cancelAssistant} data-testid="assistant-cancel">
        <X /> {t.cancel}
      </Button>
    </div>
  );
}

function Composer() {
  const [text, setText] = useState('');
  const pending = useAssistant((s) => !!s.pending);
  const t = useI18n().t.assistant.composer;
  const send = (mode: 'chat' | 'edit') => {
    if (!text.trim() || pending) return;
    void askAssistant(mode, text);
    setText('');
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(e.metaKey || e.ctrlKey ? 'edit' : 'chat');
    }
  };
  return (
    <div className="space-y-1.5 border-t border-border px-3 py-2">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, 4000))}
        onKeyDown={onKey}
        rows={3}
        dir="auto"
        placeholder={t.placeholder}
        aria-label={t.label}
        className="scroll-thin w-full resize-none rounded-md border border-border bg-panel-2 px-2 py-1.5 text-[12.5px] text-fg outline-none placeholder:text-fg-subtle focus:border-accent"
        data-testid="assistant-input"
      />
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <Button size="sm" variant="secondary" disabled={pending || !text.trim()} onClick={() => send('chat')} title={t.askTitle} data-testid="assistant-ask">
          <Send className="rtl:-scale-x-100" /> {t.ask}
        </Button>
        <Button size="sm" variant="primary" disabled={pending || !text.trim()} onClick={() => send('edit')} title={t.proposeTitle} data-testid="assistant-propose">
          <Wand2 /> {t.propose}
        </Button>
      </div>
    </div>
  );
}

function Turn({ turn }: { turn: AssistantTurn }) {
  const modes = useI18n().t.assistant.modes;
  if (turn.role === 'user') {
    const label = turn.mode === 'chat' ? '' : modes[turn.mode];
    return (
      <div className="ms-6 rounded-md bg-accent-soft px-2.5 py-1.5 text-[12.5px] text-fg" data-testid="assistant-user-turn">
        {label ? <div className="mb-0.5 text-[10.5px] font-medium text-accent">{label}</div> : null}
        {/* Written in any language: each message reads in its own direction. */}
        <div className="whitespace-pre-wrap break-words" dir="auto">
          {turn.text}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-2" data-testid="assistant-reply">
      <Markdown text={turn.text} />
      {turn.proposal ? <ProposalCard turnId={turn.id} proposal={turn.proposal} /> : null}
      {turn.model ? <div className="text-[10px] text-fg-subtle">{turn.model}</div> : null}
    </div>
  );
}

function ProposalCard({ turnId, proposal }: { turnId: string; proposal: Proposal }) {
  const { t, f } = useI18n();
  if (proposal.state === 'discarded') {
    return (
      <div className="rounded-md border border-dashed border-border px-2.5 py-1.5 text-[11px] text-fg-subtle" data-testid="proposal-discarded">
        {f(t.assistant.proposal.discarded, { count: proposal.operations.length })}
      </div>
    );
  }
  if (proposal.state === 'applied') return <AppliedCard proposal={proposal} />;
  return <ProposedCard turnId={turnId} proposal={proposal} />;
}

function ProposedCard({ turnId, proposal }: { turnId: string; proposal: Proposal }) {
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const [applyError, setApplyError] = useState<string | null>(null);
  const i18n = useI18n();
  const { f, p } = i18n;
  const t = i18n.t.assistant.proposal;
  const preview = useMemo(() => previewProposal(doc, proposal), [doc, proposal]);
  // Part types by reference (in the document, or added by this proposal), to name parameters.
  const typeOf = useMemo<TypeOf>(() => {
    const types = new Map<string, string>();
    for (const sheet of doc.schematic.sheets) for (const c of sheet.components) types.set(c.reference.toLowerCase(), c.type);
    proposal.operations.forEach((op, i) => {
      if (op.type === 'add_component' && op.component) {
        const actual = /^Add (\S+) /.exec(preview.results[i]?.summary ?? '')?.[1] ?? op.reference;
        if (actual) types.set(actual.toLowerCase(), op.component);
        if (op.reference) types.set(op.reference.toLowerCase(), op.component);
      }
    });
    return (reference) => types.get(reference.toLowerCase());
  }, [doc, proposal, preview]);
  const erc = useMemo(() => {
    const before = new Set(ercFor(doc).map((d) => `${d.code}|${d.message}`));
    const after = ercFor(preview.result.doc);
    return { errors: after.filter((d) => d.severity === 'error'), warnings: after.filter((d) => d.severity === 'warning').length, introduced: after.filter((d) => d.severity === 'error' && !before.has(`${d.code}|${d.message}`)) };
  }, [doc, preview]);
  const included = proposal.included.filter(Boolean).length;
  const invalid = preview.results.filter((r, i) => proposal.included[i] && !r.ok).length;
  const svg = useMemo(() => {
    if (preview.result.doc === doc) return null;
    const markup = renderSheetSvg(activeSheet(preview.result.doc), library, { theme: 'thumbnail', padding: 20, maxWidth: 520, maxHeight: 360 });
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  }, [preview, doc]);

  return (
    <div className="space-y-2 rounded-md border border-border bg-panel-2 p-2.5" data-testid="proposal">
      <div className="flex items-center gap-1.5 text-xs font-medium text-fg">
        <Wand2 className="size-3.5 text-accent" />
        {t.title}
        <span className="font-normal text-fg-muted">{f(t.selected, { included, total: proposal.operations.length })}</span>
      </div>
      <ol className="space-y-1">
        {proposal.operations.map((op, i) => (
          <OperationRow key={i} turnId={turnId} index={i} op={op} included={proposal.included[i] ?? false} result={preview.results[i]} typeOf={typeOf} />
        ))}
      </ol>
      {included > 0 && invalid === 0 ? (
        <div className="space-y-1 text-[11px]" data-testid="proposal-checks">
          {preview.result.verification.ok ? (
            <p className="flex items-center gap-1 text-success">
              <Check className="size-3.5" /> {t.connectionsMatch}
            </p>
          ) : (
            <div className="text-warning" data-testid="proposal-verification">
              {preview.result.verification.problems.slice(0, 4).map((problem, n) => (
                <p key={n} className="flex items-start gap-1">
                  <AlertTriangle className="mt-px size-3.5 shrink-0" /> {verificationText(i18n, problem)}
                </p>
              ))}
            </div>
          )}
          {erc.errors.length === 0 ? (
            <p className="text-fg-muted" data-testid="proposal-erc">
              {erc.warnings ? p(t.ercCleanWarnings, erc.warnings) : t.ercClean}
            </p>
          ) : (
            <div className="text-danger" data-testid="proposal-erc">
              <p>{erc.introduced.length < erc.errors.length ? f(t.ercErrorsNew, { errors: p(t.ercErrors, erc.errors.length), count: erc.introduced.length }) : p(t.ercErrors, erc.errors.length)}</p>
              {erc.introduced.slice(0, 3).map((d, n) => (
                <p key={n} className="ps-2 text-[10.5px]">
                  {diagnosticText(i18n, d)}
                </p>
              ))}
            </div>
          )}
        </div>
      ) : null}
      {svg && invalid === 0 ? (
        <details className="text-[11px] text-fg-muted" open>
          <summary className="cursor-pointer select-none">{t.previewSummary}</summary>
          {/* eslint-disable-next-line @next/next/no-img-element -- a data URL of the locally rendered SVG */}
          <img src={svg} alt={t.previewAlt} className="mt-1 w-full rounded border border-border bg-white" data-testid="proposal-preview" />
        </details>
      ) : null}
      {applyError ? <p className="text-[11px] text-danger">{applyError}</p> : null}
      <div className="flex items-center gap-1.5">
        <Button
          size="sm"
          variant="primary"
          disabled={readOnly || !preview.canApply}
          title={readOnly ? t.readOnly : invalid ? t.fixErrors : included === 0 ? t.nothingSelected : t.applyTitle}
          onClick={() => setApplyError(applyProposal(turnId))}
          data-testid="proposal-apply"
        >
          <Check /> {included < proposal.operations.length ? f(t.applySome, { count: included }) : t.apply}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => discardProposal(turnId)} data-testid="proposal-discard">
          {t.discard}
        </Button>
      </div>
    </div>
  );
}

function OperationRow({ turnId, index, op, included, result, typeOf }: { turnId: string; index: number; op: AiOperation; included: boolean; result?: { ok: boolean; summary: string; error: string | null }; typeOf: TypeOf }) {
  const [editing, setEditing] = useState(false);
  const i18n = useI18n();
  const t = i18n.t.assistant.proposal;
  const fields = editableFields(op, t.fields);
  const text = operationText(i18n, op, result, typeOf);
  return (
    <li className={cn('rounded border px-2 py-1', result && !result.ok ? 'border-danger/50 bg-danger-soft/40' : 'border-border')} data-testid="proposal-op">
      <div className="flex items-start gap-1.5 text-[11.5px]">
        <input type="checkbox" checked={included} onChange={(e) => setIncluded(turnId, index, e.target.checked)} className="mt-0.5 accent-[var(--accent)]" aria-label={i18n.f(t.include, { operation: operationText(i18n, op, undefined, typeOf) })} data-testid="proposal-op-include" />
        <div className={cn('min-w-0 flex-1 break-words', !included && 'text-fg-subtle line-through')}>{text}</div>
        {fields.length > 0 ? (
          <button type="button" className="shrink-0 text-[10.5px] text-accent hover:underline" onClick={() => setEditing(!editing)} data-testid="proposal-op-edit">
            {editing ? t.done : t.edit}
          </button>
        ) : null}
      </div>
      {result && !result.ok && result.error ? (
        <p className="mt-0.5 ps-5 text-[10.5px] text-danger" data-testid="proposal-op-error">
          {operationError(i18n, op, result.error)}
        </p>
      ) : null}
      {editing ? (
        <div className="mt-1 space-y-1 ps-5">
          {fields.map((f) => (
            <OpField key={f.key} label={f.label} value={f.value} multiline={f.multiline} onCommit={(v) => editOperation(turnId, index, f.patch(v))} />
          ))}
        </div>
      ) : null}
    </li>
  );
}

interface EditableField {
  key: string;
  label: string;
  value: string;
  multiline?: boolean;
  patch: (v: string) => Partial<AiOperation>;
}

/** The fields of an operation a user may correct before applying it. */
function editableFields(op: AiOperation, labels: I18n['t']['assistant']['proposal']['fields']): EditableField[] {
  const fields: EditableField[] = [];
  const text = (key: 'reference' | 'name' | 'value' | 'from' | 'to' | 'component', label: string, multiline = false) => {
    const value = op[key];
    if (value !== null) fields.push({ key, label, value, multiline, patch: (v) => ({ [key]: v }) });
  };
  switch (op.type) {
    case 'add_component':
      text('reference', labels.reference);
      break;
    case 'set_parameter':
      text('reference', labels.part);
      text('value', labels.value);
      break;
    case 'connect':
      text('from', labels.from);
      text('to', labels.to);
      break;
    case 'set_firmware':
      text('value', labels.source, true);
      break;
    default:
      break;
  }
  (op.parameters ?? []).forEach((p, n) =>
    fields.push({
      key: `param-${n}`,
      label: p.name,
      value: p.value,
      patch: (v) => ({ parameters: (op.parameters ?? []).map((q, m) => (m === n ? { ...q, value: v } : q)) }),
    }),
  );
  return fields;
}

function OpField({ label, value, multiline, onCommit }: { label: string; value: string; multiline?: boolean; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  const cls = 'w-full rounded border border-border bg-panel px-1.5 py-0.5 font-mono text-[11px] text-fg outline-none focus:border-accent';
  return (
    <label className="flex items-start gap-1.5 text-[10.5px] text-fg-muted">
      <span className="w-16 shrink-0 truncate pt-0.5" title={label}>
        {label}
      </span>
      {multiline ? (
        <textarea value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} rows={8} className={cn(cls, 'scroll-thin resize-y')} spellCheck={false} dir="ltr" />
      ) : (
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') setDraft(value);
          }}
          className={cls}
          spellCheck={false}
          dir="ltr"
          data-testid="proposal-op-field"
        />
      )}
    </label>
  );
}

function AppliedCard({ proposal }: { proposal: Proposal }) {
  // Re-render on the inputs of the check: the document, simulations and logic runs.
  useEditor((s) => s.doc);
  useEditor((s) => s.sim.payload);
  useEditor((s) => s.sim.phase + String(s.sim.stale));
  useEditor((s) => s.logic.phase + String(s.logic.stale));
  useAssistant((s) => s.lastSimulationAt);
  const analysis = useEditor((s) => s.doc.simulation.activeAnalysis);
  const busy = useEditor((s) => s.sim.phase === 'submitting' || s.sim.phase === 'queued' || s.sim.phase === 'running' || s.logic.phase === 'running');
  const access = useEditor((s) => s.access);
  const { t: messages, p } = useI18n();
  const t = messages.assistant.applied;
  const checks = checksSince(proposal.appliedAt ?? 0);
  const count = proposal.included.filter(Boolean).length;
  const run = () => void (analysis === 'digital' ? runLogic() : runSimulation());

  let badge;
  if (checks.erc === 'errors') {
    badge = (
      <Badge tone="danger" data-testid="proposal-check">
        {p(t.untestedErc, checks.ercErrors)}
      </Badge>
    );
  } else if (!checks.simulated) {
    badge = (
      <Badge tone="warning" data-testid="proposal-check">
        {t.untestedNotSimulated}
      </Badge>
    );
  } else {
    badge = (
      <Badge tone="success" data-testid="proposal-check">
        <Check className="size-3" /> {t.checked}
      </Badge>
    );
  }
  return (
    <div className="space-y-1.5 rounded-md border border-border bg-panel-2 p-2.5 text-[11.5px]" data-testid="proposal-applied">
      <p className="flex items-start gap-1.5 font-medium text-fg">
        <Check className="mt-0.5 size-3.5 shrink-0 text-success" />
        <span>
          {p(t.title, count)} <span className="font-normal text-fg-muted">{t.undoHint}</span>
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {badge}
        {checks.erc === 'clean' && !checks.simulated ? (
          <Button size="sm" variant="secondary" className="h-6 px-1.5 text-[11px]" onClick={run} disabled={busy || access === 'public'} data-testid="proposal-run">
            <Play className="size-3" /> {t.run[analysis]}
          </Button>
        ) : null}
      </div>
      {checks.simulated ? <p className="text-[10.5px] text-fg-muted">{t.caveat}</p> : null}
    </div>
  );
}

/** "Ask the assistant" on a failed simulation (Problems panel); hidden when the server has no assistant. */
export function AskAboutProblem() {
  const configured = useAssistant((s) => s.status?.configured);
  const pending = useAssistant((s) => !!s.pending);
  const { t } = useI18n();
  useEffect(() => {
    void loadAssistantStatus();
  }, []);
  if (configured === false) return null;
  return (
    <Button size="sm" variant="ghost" className="-ms-1.5 mt-1 h-6 px-1.5 text-[11px] text-accent [&_svg]:size-3.5" disabled={pending} onClick={() => quickAsk('diagnose')} data-testid="ask-assistant-problem">
      <Stethoscope /> {t.assistant.askAboutProblem}
    </Button>
  );
}
