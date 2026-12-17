import type { Point } from '@circuitforge/core-model';

export type Severity = 'error' | 'warning' | 'info';

/**
 * Values the English message interpolates, so the interface can show the
 * diagnostic in another language: `variant` picks the phrasing when one code
 * has several, `count` the plural form.
 */
export type DiagnosticParams = Record<string, string | number>;

export interface Diagnostic {
  /** Stable key for list rendering and de-duplication. */
  id: string;
  severity: Severity;
  code: string;
  /** English text (also what the API and the assistant see). */
  message: string;
  params?: DiagnosticParams;
  sheetId?: string;
  componentIds?: string[];
  wireIds?: string[];
  netId?: string;
  position?: Point;
}

export function diagnostic(
  severity: Severity,
  code: string,
  message: string,
  refs: Omit<Diagnostic, 'id' | 'severity' | 'code' | 'message'> = {},
): Diagnostic {
  const clean = Object.fromEntries(Object.entries(refs).filter(([, v]) => v !== undefined)) as typeof refs;
  return { id: `${code}:${message}`, severity, code, message, ...clean };
}

export function hasErrors(diagnostics: Diagnostic[]): boolean {
  return diagnostics.some((d) => d.severity === 'error');
}
