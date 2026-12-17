'use client';
import { produce } from 'immer';
import { defaultFirmware, FIRMWARE_FILE_NAME, type FirmwareLanguage, type FirmwareProject } from '@circuitforge/core-model';
import type { McuBinding } from '@circuitforge/mcu-emulator';
import type { DigitalBuild } from '@circuitforge/schematic-engine';
import type { FirmwareBuildResult, FirmwareToolchains } from '@circuitforge/shared-types';
import { i18n, type I18n } from '@/i18n/client';
import { errorText } from '@/i18n/domain';
import { api } from '@/lib/api';
import { editor, useEditor, type FirmwareBuildState } from '../editor/store';
import { firmwareOf, mcuParts, NEW_FILE_TEMPLATES, SERIAL_LIMIT, sourcesKey } from './model';

const doc = () => useEditor.getState().doc;
const ui = () => useEditor.getState().firmware;
/** Messages for problems these commands report (called from event handlers, in the interface language). */
const problems = () => i18n().t.firmware.problems;

function updateFirmware(componentId: string, recipe: (fw: FirmwareProject) => void, undoable = true) {
  const next = produce(doc(), (d) => {
    const fw = d.firmware.find((f) => f.componentId === componentId);
    if (fw) recipe(fw);
  });
  if (undoable) editor.commit(next);
  else editor.editFirmware(next);
}

/** Opens the firmware workspace on a microcontroller part (the first one by default). */
export function openFirmware(componentId?: string) {
  const parts = mcuParts(doc());
  const id = componentId ?? ui().componentId ?? parts[0]?.component.id ?? null;
  const fw = firmwareOf(doc(), id);
  editor.setFirmware({ componentId: id, file: fw ? (fw.files.some((f) => f.name === ui().file) ? ui().file : fw.mainFile) : null });
  useEditor.setState({ workspace: 'firmware', bottomTab: 'build' });
  void loadToolchains();
}

/** Starts firmware for a part that has none (pasted boards, older projects). */
export function createFirmware(componentId: string) {
  if (firmwareOf(doc(), componentId)) return;
  const fw = defaultFirmware(componentId);
  editor.commit({ ...doc(), firmware: [...doc().firmware, fw] });
  editor.setFirmware({ componentId, file: fw.mainFile });
}

export function editFile(componentId: string, name: string, content: string) {
  const fw = firmwareOf(doc(), componentId);
  if (!fw || fw.files.find((f) => f.name === name)?.content === content) return;
  updateFirmware(
    componentId,
    (f) => {
      const file = f.files.find((x) => x.name === name);
      if (file) file.content = content;
    },
    false,
  );
}

export function fileNameProblem(fw: FirmwareProject, name: string, except?: string): string | null {
  if (!FIRMWARE_FILE_NAME.test(name)) return problems().badFileName;
  if (fw.files.some((f) => f.name !== except && f.name.toLowerCase() === name.toLowerCase())) return problems().fileExists;
  const ext = name.slice(name.lastIndexOf('.') + 1);
  if (fw.language === 'avr-c' && ext === 'ino') return problems().inoNeedsArduino;
  return null;
}

export function addFile(componentId: string, name: string): string | null {
  const fw = firmwareOf(doc(), componentId);
  if (!fw) return problems().noFirmware;
  const problem = fileNameProblem(fw, name);
  if (problem) return problem;
  const ext = name.slice(name.lastIndexOf('.') + 1);
  updateFirmware(componentId, (f) => {
    f.files.push({ name, content: (NEW_FILE_TEMPLATES[ext] ?? (() => ''))(name) });
  });
  editor.setFirmware({ file: name });
  return null;
}

export function renameFile(componentId: string, from: string, to: string): string | null {
  const fw = firmwareOf(doc(), componentId);
  if (!fw) return problems().noFirmware;
  if (from === to) return null;
  const problem = fileNameProblem(fw, to, from);
  if (problem) return problem;
  if (fw.language === 'arduino' && from === fw.mainFile && !to.endsWith('.ino')) return problems().mainMustBeIno;
  updateFirmware(componentId, (f) => {
    const file = f.files.find((x) => x.name === from);
    if (file) file.name = to;
    if (f.mainFile === from) f.mainFile = to;
  });
  if (ui().file === from) editor.setFirmware({ file: to });
  return null;
}

export function deleteFile(componentId: string, name: string) {
  const fw = firmwareOf(doc(), componentId);
  if (!fw || fw.files.length <= 1 || name === fw.mainFile) return;
  updateFirmware(componentId, (f) => {
    f.files = f.files.filter((x) => x.name !== name);
  });
  if (ui().file === name) editor.setFirmware({ file: fw.mainFile });
}

export function setMainFile(componentId: string, name: string) {
  updateFirmware(componentId, (f) => {
    if (f.files.some((x) => x.name === name)) f.mainFile = name;
  });
}

/** Switching language keeps the files; it fails (with a reason) when they don't fit the new language. */
export function setLanguage(componentId: string, language: FirmwareLanguage): string | null {
  const fw = firmwareOf(doc(), componentId);
  if (!fw || fw.language === language) return null;
  const sketches = fw.files.filter((f) => f.name.endsWith('.ino'));
  if (language === 'avr-c' && sketches.length > 0) return problems().avrCNoIno;
  if (language === 'arduino' && sketches.length === 0) return problems().arduinoNeedsIno;
  updateFirmware(componentId, (f) => {
    f.language = language;
    if (language === 'arduino' && !f.mainFile.endsWith('.ino')) f.mainFile = sketches[0]!.name;
  });
  return null;
}

// ---------------------------------------------------------------------------
// Builds

/** Open code editors register here so a build never misses keystrokes still being debounced. */
const editorFlushes = new Set<() => void>();

export function registerEditorFlush(flush: () => void): () => void {
  editorFlushes.add(flush);
  return () => editorFlushes.delete(flush);
}

function flushEditors() {
  for (const flush of editorFlushes) flush();
}

let toolchainRequest: Promise<void> | null = null;

export function loadToolchains(force = false): Promise<void> {
  if (!force && (ui().toolchains || toolchainRequest)) return toolchainRequest ?? Promise.resolve();
  toolchainRequest = api<FirmwareToolchains>('/firmware/toolchains')
    .then((toolchains) => editor.setFirmware({ toolchains, toolchainError: null }))
    .catch((err: unknown) => editor.setFirmware({ toolchainError: errorText(i18n(), err) }))
    .finally(() => {
      toolchainRequest = null;
    });
  return toolchainRequest;
}

function setBuild(componentId: string, state: FirmwareBuildState) {
  editor.setFirmware({ builds: { ...ui().builds, [componentId]: state } });
}

/** Builds one microcontroller's firmware with the real toolchain (via the build service). */
export async function buildFirmware(componentId: string): Promise<FirmwareBuildState | null> {
  flushEditors();
  const fw = firmwareOf(doc(), componentId);
  if (!fw) return null;
  const key = sourcesKey(fw);
  const previous = ui().builds[componentId];
  if (previous?.status === 'building') return previous;
  setBuild(componentId, { status: 'building', result: previous?.result ?? null, key, error: null, at: Date.now() });
  let state: FirmwareBuildState;
  try {
    const result = await api<FirmwareBuildResult>('/firmware/builds', { body: { target: fw.target, language: fw.language, files: fw.files, mainFile: fw.mainFile } });
    state = { status: result.status, result, key, error: result.error && result.status !== 'failed' ? result.error.message : null, at: Date.now() };
    if (result.status === 'failed' && result.error && result.diagnostics.length === 0) state.error = result.error.message;
  } catch (err) {
    state = { status: 'error', result: null, key, error: errorText(i18n(), err), at: Date.now() };
  }
  setBuild(componentId, state);
  if (state.status !== 'succeeded') useEditor.setState({ bottomTab: 'build' });
  return state;
}

/**
 * A build's error message. The build service writes English; other languages
 * get its known messages translated and anything else (raw toolchain output,
 * API errors already translated) as it is.
 */
export function buildErrorText(i18n: I18n, build: FirmwareBuildState): string | null {
  const message = build.error;
  if (!message || i18n.locale === 'en' || build.result?.error?.message !== message) return message;
  const t = i18n.t.firmware.serviceErrors;
  const unavailable = /^Firmware builds are unavailable: ([\s\S]*)$/.exec(message);
  if (unavailable) return i18n.f(t.unavailable, { reason: unavailable[1]! });
  const timeout = /^The build exceeded the ([\d.]+) s time limit$/.exec(message);
  if (timeout) return i18n.f(t.timeout, { seconds: timeout[1]! });
  const known: Record<string, string> = {
    'The toolchain did not produce a valid firmware image': t.outputInvalid,
    'The sketch did not compile': t.sketchFailed,
    'The program did not compile': t.programFailed,
    'The toolchain reported an error': t.toolchainError,
  };
  return known[message] ?? message;
}

/** Whether a part's last successful build matches its current sources. */
export function currentBuild(componentId: string): FirmwareBuildState | null {
  const fw = firmwareOf(doc(), componentId);
  const b = ui().builds[componentId];
  return fw && b?.status === 'succeeded' && b.key === sourcesKey(fw) ? b : null;
}

export class FirmwareNotReady extends Error {}

/** Firmware images for every microcontroller in a logic build, building whatever is out of date. */
export async function firmwareImages(build: DigitalBuild): Promise<McuBinding[]> {
  flushEditors();
  const out: McuBinding[] = [];
  const lang = i18n();
  const { t, f } = lang;
  for (const mcu of build.mcus) {
    if (!firmwareOf(doc(), mcu.componentId)) throw new FirmwareNotReady(f(t.firmware.notReady.noFirmware, { ref: mcu.reference }));
    const state = currentBuild(mcu.componentId) ?? (await buildFirmware(mcu.componentId));
    if (!state || state.status !== 'succeeded' || !state.result?.hex) {
      const error = state ? buildErrorText(lang, state) : null;
      throw new FirmwareNotReady(error ? f(t.firmware.notReady.notBuiltBecause, { ref: mcu.reference, error }) : f(t.firmware.notReady.notBuilt, { ref: mcu.reference }));
    }
    out.push({ device: mcu.device, board: mcu.board, hex: state.result.hex });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Serial monitor

export function appendSerial(device: string, text: string) {
  if (!text) return;
  const current = ui().serial[device] ?? '';
  let next = current + text;
  if (next.length > SERIAL_LIMIT) next = next.slice(next.length - SERIAL_LIMIT);
  editor.setFirmware({ serial: { ...ui().serial, [device]: next } });
}

export function clearSerial(device?: string) {
  editor.setFirmware({ serial: device ? { ...ui().serial, [device]: '' } : {} });
}
