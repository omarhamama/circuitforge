'use client';
import { formatEngineering, newId, type ProjectDocument } from '@circuitforge/core-model';
import { library } from '@circuitforge/component-library';
import { toChar, type Logic } from '@circuitforge/digital-simulator';
import { applyAiOperations, emptySelection, type AiApplyResult, type AiOperation, type Diagnostic } from '@circuitforge/schematic-engine';
import { i18n } from '@/i18n/client';
import { api, ClientApiError } from '@/lib/api';
import { bindingPins } from '../editor/bindings';
import { resultView } from '../editor/canvas/renderer';
import { ercFor, editor, useEditor } from '../editor/store';
import { useAssistant, type AssistantMode, type AssistantStatus, type AssistantTurn, type Proposal } from './store';

/**
 * Talking to the assistant (POST /api/v1/ai/assist) and acting on its
 * proposals. Proposals are re-validated against the current document every
 * time they're shown or edited, and applied only when the user says so — as
 * one undo step.
 */

let controller: AbortController | null = null;
let statusRequest: Promise<void> | null = null;

const set = useAssistant.setState;
const get = useAssistant.getState;

// Conversations belong to one project; results count as checks only when they come after a change.
useEditor.subscribe(
  (s) => s.projectId,
  (projectId) => {
    controller?.abort();
    set({ projectId, turns: [], pending: null, error: null, lastSimulationAt: null });
  },
);
useEditor.subscribe(
  // The analog result counts when its payload arrives (the job reports "succeeded" just before).
  (s) => [s.sim.payload, s.logic.phase, s.logic.error] as const,
  ([payload, logic, logicError], [prevPayload, prevLogic]) => {
    const simDone = !!payload && payload !== prevPayload && !useEditor.getState().sim.restored;
    const logicDone = (logic === 'done' || logic === 'live') && logic !== prevLogic && !logicError;
    if (simDone || logicDone) set({ lastSimulationAt: Date.now() });
  },
  { equalityFn: (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] },
);

export function loadAssistantStatus(force = false): Promise<void> {
  if (!force && (get().status || statusRequest)) return statusRequest ?? Promise.resolve();
  statusRequest = api<AssistantStatus>('/ai/status')
    .then((status) => set({ status, statusError: null }))
    .catch((err: unknown) => set({ statusError: err instanceof Error ? err : new Error(String(err)) }))
    .finally(() => {
      statusRequest = null;
    });
  return statusRequest;
}

export function openAssistant(open = true) {
  set({ open });
  if (open) void loadAssistantStatus();
}

/** Quick actions ask a fixed question, in the interface language (it is shown in the conversation). */
export function quickAsk(mode: Exclude<AssistantMode, 'chat' | 'edit'>) {
  openAssistant();
  void askAssistant(mode, i18n().t.assistant.prompts[mode]);
}

/** The latest results, errors and logic levels, summarized for the assistant (it never sees raw vectors). */
export function resultsSummary(): string | undefined {
  const { sim, logic, doc } = useEditor.getState();
  const lines: string[] = [];
  if (sim.error) {
    lines.push(`Analog simulation ${sim.phase}: ${sim.error.code} — ${sim.error.message}`);
    if (sim.error.detail) lines.push(sim.error.detail.slice(0, 1200));
  } else if (sim.payload && sim.bindings) {
    const view = resultView(sim);
    const at = sim.payload.analysis === 'op' ? '' : ' (last point)';
    lines.push(`Analog result: ${sim.payload.analysis}${at}${sim.stale ? ' — stale: the circuit changed since this run' : ''}`);
    if (view) {
      for (const [netId, node] of Object.entries(sim.bindings.netNodes).slice(0, 30)) {
        if (node === '0') continue;
        const v = view.netVoltage(netId);
        if (v?.length) lines.push(`V(${sim.bindings.nodeNets[node]?.name ?? node}) = ${formatEngineering(v[v.length - 1]!, 'V')}`);
      }
      for (const c of Object.values(sim.bindings.components).slice(0, 30)) {
        const pin = bindingPins({ componentId: c.componentId, pinNodes: c.pinCurrents }, doc).find((p) => p in c.pinCurrents);
        const i = pin ? view.pinCurrent(c.componentId, pin) : null;
        if (i?.length) lines.push(`I(${c.reference}, into pin ${pin}) = ${formatEngineering(i[i.length - 1]!, 'A')}`);
      }
    }
  }
  if (logic.error) lines.push(`Logic simulation failed: ${logic.error}`);
  else if (logic.values && logic.build && (logic.phase === 'done' || logic.phase === 'live')) {
    lines.push(`Logic levels${logic.phase === 'live' ? ' (live, now)' : ' (end of run)'}${logic.stale ? ' — stale' : ''}:`);
    logic.build.nets.slice(0, 40).forEach((n, i) => lines.push(`${n.name} = ${toChar(logic.values![i] as Logic)}`));
  }
  const text = lines.join('\n');
  return text ? text.slice(0, 3900) : undefined;
}

function contextExtras(mode: AssistantMode) {
  const { sim, logic, pcb, doc } = useEditor.getState();
  const diagnostics: Diagnostic[] = [...sim.diagnostics, ...logic.diagnostics].slice(0, 40);
  const drc = mode === 'drc' && pcb.drc && pcb.drc.doc === doc ? pcb.drc.violations.slice(0, 40).map((v) => `${v.severity} ${v.code}: ${v.message}`.slice(0, 300)) : undefined;
  return { results: resultsSummary(), diagnostics: diagnostics.map((d) => ({ ...d, message: d.message.slice(0, 1000) })), ...(drc ? { drc } : {}) };
}

interface AssistResponse {
  reply: { message: string; operations: AiOperation[] };
  validation: Proposal['serverValidation'];
  model: string;
  provider: string;
}

export async function askAssistant(mode: AssistantMode, prompt: string): Promise<void> {
  const text = prompt.trim();
  if (!text || get().pending) return;
  const { projectId, doc } = useEditor.getState();
  const history = get()
    .turns.slice(-10)
    .map((t) => ({ role: t.role, content: t.text.slice(0, 8000) }));
  const userTurn: AssistantTurn = { id: newId('ai'), role: 'user', mode, text, at: Date.now() };
  set({ turns: [...get().turns, userTurn], pending: { mode, startedAt: Date.now() }, error: null });
  controller = new AbortController();
  try {
    // The locale asks the model to answer in the interface language.
    const res = await api<AssistResponse>('/ai/assist', { body: { projectId, document: doc, mode, prompt: text, history, extras: contextExtras(mode), locale: i18n().locale }, signal: controller.signal });
    if (useEditor.getState().projectId !== projectId) return;
    const ops = res.reply.operations;
    const turn: AssistantTurn = {
      id: newId('ai'),
      role: 'assistant',
      mode,
      text: res.reply.message,
      at: Date.now(),
      model: res.model,
      ...(ops.length > 0 ? { proposal: { operations: ops, included: ops.map(() => true), serverValidation: res.validation, state: 'proposed' as const, appliedAt: null } } : {}),
    };
    set({ turns: [...get().turns, turn], pending: null });
  } catch (err) {
    // A reply for a project that is no longer open is dropped (its conversation was cleared).
    if (useEditor.getState().projectId !== projectId) return;
    if ((err as Error).name === 'AbortError') {
      set({ pending: null, error: { kind: 'cancelled' } });
      return;
    }
    const code = err instanceof ClientApiError ? err.code : 'NETWORK';
    set({ pending: null, error: code === 'AI_NOT_CONFIGURED' ? { kind: 'not-configured' } : { kind: 'failed', error: err instanceof Error ? err : new Error(String(err)) } });
    if (code === 'AI_NOT_CONFIGURED') void loadAssistantStatus(true);
  } finally {
    controller = null;
  }
}

export function cancelAssistant() {
  controller?.abort();
}

function updateProposal(turnId: string, recipe: (p: Proposal) => Proposal) {
  set({ turns: get().turns.map((t) => (t.id === turnId && t.proposal ? { ...t, proposal: recipe(t.proposal) } : t)) });
}

export function setIncluded(turnId: string, index: number, included: boolean) {
  updateProposal(turnId, (p) => ({ ...p, included: p.included.map((v, i) => (i === index ? included : v)) }));
}

export function editOperation(turnId: string, index: number, patch: Partial<AiOperation>) {
  updateProposal(turnId, (p) => ({ ...p, operations: p.operations.map((op, i) => (i === index ? { ...op, ...patch } : op)) }));
}

export interface ProposalPreview {
  /** Validation of every operation (excluded ones are validated in place too, so their errors show). */
  results: AiApplyResult['results'];
  /** The document after the included operations. */
  result: AiApplyResult;
  canApply: boolean;
}

const previewCache = new WeakMap<ProjectDocument, WeakMap<Proposal, ProposalPreview>>();

/** Live validation of a proposal against a document: what applying the included operations would do. */
export function previewProposal(doc: ProjectDocument, proposal: Proposal): ProposalPreview {
  let byDoc = previewCache.get(doc);
  if (!byDoc) previewCache.set(doc, (byDoc = new WeakMap()));
  const cached = byDoc.get(proposal);
  if (cached) return cached;
  const all = applyAiOperations(doc, library, proposal.operations);
  const included = proposal.operations.filter((_, i) => proposal.included[i]);
  const result = applyAiOperations(doc, library, included);
  const canApply = included.length > 0 && result.results.every((r) => r.ok);
  const preview = { results: all.results, result, canApply };
  byDoc.set(proposal, preview);
  return preview;
}

/** Applies the included operations to the current document as one undo step. */
export function applyProposal(turnId: string): string | null {
  const state = useEditor.getState();
  if (state.readOnly) return i18n().t.assistant.proposal.readOnly;
  const turn = get().turns.find((t) => t.id === turnId);
  if (!turn?.proposal || turn.proposal.state !== 'proposed') return null;
  const preview = previewProposal(state.doc, turn.proposal);
  if (!preview.canApply) return i18n().t.assistant.proposal.fixErrorsFirst;
  editor.commit(preview.result.doc, { ...emptySelection(), components: preview.result.addedComponentIds.filter((id) => preview.result.doc.schematic.sheets.some((s) => s.id === preview.result.doc.schematic.activeSheetId && s.components.some((c) => c.id === id))) });
  updateProposal(turnId, (p) => ({ ...p, state: 'applied', appliedAt: Date.now() }));
  if (preview.result.addedComponentIds.length > 0) editor.requestFit();
  return null;
}

export function discardProposal(turnId: string) {
  updateProposal(turnId, (p) => ({ ...p, state: 'discarded' }));
}

export type CheckState = { erc: 'errors' | 'clean'; ercErrors: number; simulated: boolean };

/** What has been checked since a proposal was applied: ERC on the current document, and a fresh simulation after it. */
export function checksSince(appliedAt: number): CheckState {
  const { doc, sim, logic } = useEditor.getState();
  const errors = ercFor(doc).filter((d) => d.severity === 'error').length;
  const fresh = (sim.phase === 'succeeded' && !!sim.payload && !sim.stale) || ((logic.phase === 'done' || logic.phase === 'live') && !logic.stale && !logic.error);
  const last = get().lastSimulationAt;
  return { erc: errors > 0 ? 'errors' : 'clean', ercErrors: errors, simulated: fresh && last !== null && last > appliedAt };
}
