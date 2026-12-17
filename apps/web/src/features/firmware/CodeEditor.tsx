'use client';
import { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/languages/definitions/cpp/register.js';
import type { FirmwareProject } from '@circuitforge/core-model';
import { useI18n } from '@/i18n/client';
import { editor, useEditor } from '../editor/store';
import { editFile, registerEditorFlush } from './commands';
import { editorLanguage } from './model';

/**
 * Monaco editor over the firmware's files: one model per file, kept in sync
 * with the document both ways. Build diagnostics become editor markers.
 * Loaded on demand (next/dynamic) so Monaco stays out of the other workspaces.
 */

declare global {
  interface Window {
    MonacoEnvironment?: { getWorker(id: string, label: string): Worker };
  }
}

if (typeof window !== 'undefined' && !window.MonacoEnvironment) {
  window.MonacoEnvironment = { getWorker: () => new Worker(new URL('./monaco.worker.ts', import.meta.url), { type: 'module' }) };
}

const SEVERITY = { error: monaco.MarkerSeverity.Error, warning: monaco.MarkerSeverity.Warning, note: monaco.MarkerSeverity.Info } as const;
const EDIT_DEBOUNCE_MS = 250;

const uriFor = (componentId: string, file: string) => monaco.Uri.parse(`file:///${encodeURIComponent(componentId)}/${encodeURIComponent(file)}`);

export interface CodeEditorActions {
  build(): void;
  run(): void;
}

export default function CodeEditor({ firmware, file, actions }: { firmware: FirmwareProject; file: string; actions: CodeEditorActions }) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const readOnly = useEditor((s) => s.readOnly);
  const build = useEditor((s) => s.firmware.builds[firmware.componentId]);
  const reveal = useEditor((s) => s.firmware.reveal);
  const t = useI18n().t.firmware.editor;
  const labels = useRef(t);
  labels.current = t;

  // Create the editor once.
  useEffect(() => {
    if (!host.current) return;
    const dark = () => document.documentElement.classList.contains('dark');
    const ed = monaco.editor.create(host.current, {
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 13,
      tabSize: 2,
      insertSpaces: true,
      scrollBeyondLastLine: false,
      renderWhitespace: 'selection',
      theme: dark() ? 'vs-dark' : 'vs',
      ariaLabel: labels.current.ariaLabel,
    });
    instance.current = ed;
    ed.addAction({ id: 'cf.build', label: labels.current.buildAction, keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyB], run: () => actionsRef.current.build() });
    ed.addAction({ id: 'cf.run', label: labels.current.runAction, keybindings: [monaco.KeyCode.F5], run: () => actionsRef.current.run() });
    const cursor = ed.onDidChangeCursorPosition((e) => editor.setFirmware({ cursor: { line: e.position.lineNumber, column: e.position.column } }));
    const theme = new MutationObserver(() => monaco.editor.setTheme(dark() ? 'vs-dark' : 'vs'));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      cursor.dispose();
      theme.disconnect();
      ed.dispose();
      instance.current = null;
    };
  }, []);

  // One model per file; document → model when the text changed elsewhere (undo, reload).
  useEffect(() => {
    const live = new Set<string>();
    for (const f of firmware.files) {
      const uri = uriFor(firmware.componentId, f.name);
      live.add(uri.toString());
      const lang = editorLanguage(f.name, firmware.language);
      const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(f.content, lang, uri);
      if (model.getLanguageId() !== lang) monaco.editor.setModelLanguage(model, lang);
      if (model.getValue() !== f.content && !pending.has(uri.toString())) model.setValue(f.content);
    }
    for (const model of monaco.editor.getModels()) {
      if (model.uri.path.startsWith(`/${encodeURIComponent(firmware.componentId)}/`) && !live.has(model.uri.toString())) model.dispose();
    }
  }, [firmware]);

  // Show the open file; model edits flow back to the document (debounced, no undo step per keystroke).
  useEffect(() => {
    const ed = instance.current;
    const model = monaco.editor.getModel(uriFor(firmware.componentId, file));
    if (!ed || !model) return;
    if (ed.getModel() !== model) ed.setModel(model);
    const key = model.uri.toString();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      pending.delete(key);
      editFile(firmware.componentId, file, model.getValue());
    };
    const sub = model.onDidChangeContent(() => {
      pending.add(key);
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, EDIT_DEBOUNCE_MS);
    });
    const unregister = registerEditorFlush(() => timer && flush());
    return () => {
      sub.dispose();
      unregister();
      if (timer) flush();
    };
  }, [firmware.componentId, file]);

  useEffect(() => {
    instance.current?.updateOptions({ readOnly, domReadOnly: readOnly });
  }, [readOnly]);

  useEffect(() => {
    instance.current?.updateOptions({ ariaLabel: t.ariaLabel });
  }, [t.ariaLabel]);

  // Build diagnostics → markers on every file of this firmware.
  useEffect(() => {
    for (const f of firmware.files) {
      const model = monaco.editor.getModel(uriFor(firmware.componentId, f.name));
      if (!model) continue;
      const markers = (build?.result?.diagnostics ?? [])
        .filter((d) => d.file === f.name && d.line !== null)
        .map((d) => {
          const line = Math.min(d.line!, model.getLineCount());
          const col = d.column ?? 1;
          return { severity: SEVERITY[d.severity], message: d.message, startLineNumber: line, startColumn: col, endLineNumber: line, endColumn: Math.max(col + 1, model.getLineMaxColumn(line)) };
        });
      monaco.editor.setModelMarkers(model, 'circuitforge-build', markers);
    }
  }, [build, firmware]);

  // Jump to a diagnostic.
  useEffect(() => {
    const ed = instance.current;
    if (!ed || !reveal || reveal.file !== file) return;
    ed.revealLineInCenter(reveal.line);
    ed.setPosition({ lineNumber: reveal.line, column: reveal.column });
    ed.focus();
  }, [reveal, file]);

  // The source itself always reads left to right.
  return <div ref={host} className="h-full w-full" dir="ltr" data-testid="firmware-editor" />;
}

/** Models with keystrokes not yet written to the document. */
const pending = new Set<string>();
