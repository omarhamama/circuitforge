'use client';
import { create } from 'zustand';
import type { AiApplyResult, AiOperation } from '@circuitforge/schematic-engine';

/**
 * Assistant panel state, kept apart from the editor store: conversations are
 * per project and not saved (they live for the editing session).
 */

export type AssistantMode = 'chat' | 'explain' | 'review' | 'edit' | 'diagnose' | 'drc';

export interface AssistantStatus {
  configured: boolean;
  /** Why it isn't configured: the server's English text, and a code (with values) to show it in other languages. */
  reason?: string;
  reasonCode?: string;
  reasonParams?: Record<string, string>;
  provider?: 'anthropic' | 'openai-compatible';
  model?: string;
  local?: boolean;
}

export interface Proposal {
  operations: AiOperation[];
  /** Which operations the user keeps (all by default). */
  included: boolean[];
  /** Server dry run when the reply arrived (the panel re-validates live against the current document). */
  serverValidation: Pick<AiApplyResult, 'results' | 'references' | 'verification'> | null;
  state: 'proposed' | 'applied' | 'discarded';
  /** When it was applied: later checks (ERC, simulations) count only if they come after. */
  appliedAt: number | null;
}

export interface AssistantTurn {
  id: string;
  role: 'user' | 'assistant';
  mode: AssistantMode;
  text: string;
  at: number;
  model?: string;
  proposal?: Proposal;
}

/** Why the last request ended without a reply (worded in the interface language when shown). */
export type AssistantError = { kind: 'cancelled' } | { kind: 'not-configured' } | { kind: 'failed'; error: Error };

export interface AssistantState {
  projectId: string | null;
  open: boolean;
  status: AssistantStatus | null;
  statusError: Error | null;
  turns: AssistantTurn[];
  pending: { mode: AssistantMode; startedAt: number } | null;
  error: AssistantError | null;
  /** Last successful simulation / logic run (ms), to tell whether an applied change has been exercised. */
  lastSimulationAt: number | null;
}

export const useAssistant = create<AssistantState>(() => ({
  projectId: null,
  open: false,
  status: null,
  statusError: null,
  turns: [],
  pending: null,
  error: null,
  lastSimulationAt: null,
}));
