/**
 * Firmware build contract between the web app and the simulation service
 * (services/simulation/app/firmware.py). Builds run real toolchains in a
 * sandbox; results are never synthesized.
 */

export type FirmwareLanguage = 'arduino' | 'avr-c';

export interface FirmwareBuildRequest {
  target: 'atmega328p';
  language: FirmwareLanguage;
  files: { name: string; content: string }[];
  mainFile?: string;
}

export interface FirmwareDiagnostic {
  severity: 'error' | 'warning' | 'note';
  message: string;
  /** One of the request's files, or null (core headers, the linker). */
  file: string | null;
  line: number | null;
  column: number | null;
}

export interface FirmwareBuildResult {
  status: 'succeeded' | 'failed' | 'timed_out';
  language: FirmwareLanguage;
  /** Intel HEX image (validated by the service), only on success. */
  hex: string | null;
  size: { flash: number; flashMax: number; ram: number; ramMax: number } | null;
  diagnostics: FirmwareDiagnostic[];
  log: string;
  toolchain: string | null;
  durationMs: number;
  error: { code: string; message: string; detail?: string } | null;
}

export interface FirmwareToolchains {
  sandbox: 'sandbox-exec' | 'container' | null;
  target: 'atmega328p';
  languages: Record<FirmwareLanguage, { available: boolean; version: string | null; reason: string | null }>;
}
