'use client';
import { AlertCircle, AlertTriangle, CircuitBoard, Cpu, FilePlus2, FileCode2, Hammer, Info, Pause, Play, Pencil, RotateCcw, Send, Square, Star, Trash2 } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatPs, toChar } from '@circuitforge/digital-simulator';
import type { FirmwareLanguage } from '@circuitforge/core-model';
import { Badge, Spinner } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Tooltip } from '@/components/ui/tooltip';
import { useI18n, type I18n } from '@/i18n/client';
import { componentName } from '@/i18n/domain';
import { cn } from '@/lib/utils';
import { isLive, pauseLive, resetLive, sendSerial, startLive, stopLive } from '../editor/logic';
import { editor, useEditor, type FirmwareBuildState } from '../editor/store';
import { addFile, buildErrorText, buildFirmware, clearSerial, createFirmware, currentBuild, deleteFile, loadToolchains, renameFile, setLanguage, setMainFile } from './commands';
import { firmwareOf, LINE_ENDINGS, mcuParts, sourcesKey } from './model';

const CodeEditor = dynamic(() => import('./CodeEditor'), {
  ssr: false,
  loading: () => (
    <div className="grid h-full place-items-center text-fg-muted">
      <Spinner />
    </div>
  ),
});

/** The part whose firmware is open (falls back to the first microcontroller). */
function useActivePart() {
  const doc = useEditor((s) => s.doc);
  const selected = useEditor((s) => s.firmware.componentId);
  return useMemo(() => {
    const parts = mcuParts(doc);
    const part = parts.find((p) => p.component.id === selected) ?? parts[0] ?? null;
    return { parts, part, firmware: part ? firmwareOf(doc, part.component.id) : undefined };
  }, [doc, selected]);
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">{children}</h3>;
}

/** Technical values (frequencies, sizes, times, registers) keep their left-to-right order inside right-to-left text. */
function Ltr({ children }: { children: React.ReactNode }) {
  return <span dir="ltr">{children}</span>;
}

/** A build's state in words (status bar, properties panel). */
function buildStatusText(i18n: I18n, build: FirmwareBuildState): string {
  const t = i18n.t.firmware.build;
  return build.status === 'building' ? t.building : build.status === 'succeeded' ? t.succeeded : build.status === 'timed_out' ? t.timedOut : build.status === 'error' ? t.serviceError : t.failed;
}

// ---------------------------------------------------------------------------
// Left sidebar: board, language, files

export function FirmwareSidebar() {
  const { parts, part, firmware } = useActivePart();
  const readOnly = useEditor((s) => s.readOnly);
  const file = useEditor((s) => s.firmware.file);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const i18n = useI18n();
  const { f } = i18n;
  const t = i18n.t.firmware.sidebar;
  if (!part) return <p className="p-3 text-xs text-fg-subtle">{t.noMcu}</p>;
  const id = part.component.id;

  return (
    <div className="scroll-thin h-full overflow-y-auto pb-4 text-xs" data-testid="firmware-sidebar">
      <section className="px-2 pt-3">
        <Heading>{t.board}</Heading>
        {parts.map((p) => (
          <button
            key={p.component.id}
            type="button"
            onClick={() => editor.setFirmware({ componentId: p.component.id, file: firmwareOf(useEditor.getState().doc, p.component.id)?.mainFile ?? null })}
            className={cn('flex w-full items-center gap-2 rounded px-1.5 py-1 text-start', p.component.id === id ? 'bg-accent-soft text-accent' : 'text-fg-muted hover:bg-panel-2')}
          >
            <CircuitBoard className="size-3.5 shrink-0" />
            <span className="font-mono text-fg">{p.component.reference}</span>
            <span className="truncate">{componentName(i18n, p.def.id, p.def.name)}</span>
          </button>
        ))}
      </section>
      {firmware ? (
        <>
          <section className="px-3 pt-3">
            <Heading>{t.language}</Heading>
            <Select
              aria-label={t.languageLabel}
              className="h-7 w-full text-xs"
              value={firmware.language}
              disabled={readOnly}
              onChange={(e) => setProblem(setLanguage(id, e.target.value as FirmwareLanguage))}
              data-testid="firmware-language"
            >
              <option value="arduino">{t.arduino}</option>
              <option value="avr-c">{t.avrC}</option>
            </Select>
          </section>
          <section className="px-2 pt-3">
            <div className="flex items-center justify-between pe-1">
              <Heading>{t.files}</Heading>
              {!readOnly ? (
                <Tooltip content={t.addFile}>
                  <Button variant="ghost" size="icon-sm" aria-label={t.addFile} onClick={() => setAdding(true)} data-testid="firmware-add-file">
                    <FilePlus2 />
                  </Button>
                </Tooltip>
              ) : null}
            </div>
            {firmware.files.map((source) =>
              renaming === source.name ? (
                <NameInput
                  key={source.name}
                  initial={source.name}
                  onCancel={() => setRenaming(null)}
                  onSubmit={(name) => {
                    const err = renameFile(id, source.name, name);
                    setProblem(err);
                    if (!err) setRenaming(null);
                  }}
                />
              ) : (
                <div key={source.name} className={cn('group flex items-center gap-1.5 rounded px-1.5 py-1', file === source.name ? 'bg-panel-3 text-fg' : 'text-fg-muted hover:bg-panel-2')}>
                  <FileCode2 className="size-3.5 shrink-0" />
                  <button type="button" className="min-w-0 flex-1 truncate text-start font-mono" onClick={() => editor.setFirmware({ file: source.name })} data-testid={`firmware-file-${source.name}`}>
                    {source.name}
                  </button>
                  {source.name === firmware.mainFile ? (
                    <Tooltip content={t.mainFile}>
                      <Star className="size-3 shrink-0 fill-current text-warning" />
                    </Tooltip>
                  ) : null}
                  {!readOnly ? (
                    <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                      {source.name !== firmware.mainFile && (firmware.language === 'avr-c' || source.name.endsWith('.ino')) ? (
                        <button type="button" aria-label={f(t.makeMain, { name: source.name })} onClick={() => setMainFile(id, source.name)} className="text-fg-subtle hover:text-fg">
                          <Star className="size-3" />
                        </button>
                      ) : null}
                      <button type="button" aria-label={f(t.rename, { name: source.name })} onClick={() => setRenaming(source.name)} className="text-fg-subtle hover:text-fg">
                        <Pencil className="size-3" />
                      </button>
                      {source.name !== firmware.mainFile ? (
                        <button type="button" aria-label={f(t.delete, { name: source.name })} onClick={() => deleteFile(id, source.name)} className="text-fg-subtle hover:text-danger">
                          <Trash2 className="size-3" />
                        </button>
                      ) : null}
                    </span>
                  ) : null}
                </div>
              ),
            )}
            {adding ? (
              <NameInput
                initial={firmware.language === 'arduino' ? 'helpers.h' : 'module.c'}
                onCancel={() => setAdding(false)}
                onSubmit={(name) => {
                  const err = addFile(id, name);
                  setProblem(err);
                  if (!err) setAdding(false);
                }}
              />
            ) : null}
            {problem ? (
              <p className="mx-1 mt-1 text-[11px] text-danger" role="alert">
                {problem}
              </p>
            ) : null}
          </section>
        </>
      ) : null}
      <ToolchainStatus />
    </div>
  );
}

function NameInput({ initial, onSubmit, onCancel }: { initial: string; onSubmit: (name: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(initial);
  const { t } = useI18n();
  return (
    <form
      className="px-1 py-0.5"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(value.trim());
      }}
    >
      <Input
        autoFocus
        aria-label={t.firmware.sidebar.fileName}
        dir="ltr"
        className="h-6 font-mono text-xs"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        onBlur={onCancel}
        onFocus={(e) => e.currentTarget.setSelectionRange(0, value.lastIndexOf('.') > 0 ? value.lastIndexOf('.') : value.length)}
        data-testid="firmware-file-name"
      />
    </form>
  );
}

function ToolchainStatus() {
  const toolchains = useEditor((s) => s.firmware.toolchains);
  const error = useEditor((s) => s.firmware.toolchainError);
  const { t: messages, f } = useI18n();
  const t = messages.firmware.toolchain;
  useEffect(() => {
    void loadToolchains();
  }, []);
  return (
    <section className="px-3 pt-4" data-testid="firmware-toolchains">
      <Heading>{t.heading}</Heading>
      {error ? (
        <p className="flex gap-1.5 text-danger">
          <AlertCircle className="mt-px size-3.5 shrink-0" /> {f(t.unavailable, { error })}
        </p>
      ) : !toolchains ? (
        <p className="text-fg-subtle">{t.checking}</p>
      ) : (
        <ul className="space-y-1">
          {(['arduino', 'avr-c'] as const).map((lang) => {
            const chain = toolchains.languages[lang];
            return (
              <li key={lang} className="flex gap-1.5">
                <span className={cn('mt-1 size-1.5 shrink-0 rounded-full', chain.available ? 'bg-success' : 'bg-danger')} />
                <span className={chain.available ? 'text-fg-muted' : 'text-danger'}>
                  {chain.available ? <Ltr>{chain.version}</Ltr> : f(t.languageProblem, { language: lang === 'arduino' ? 'Arduino' : 'AVR C', reason: chain.reason ?? '' })}
                </span>
              </li>
            );
          })}
          <li className="text-fg-subtle">{f(t.sandboxed, { sandbox: toolchains.sandbox ?? t.noSandbox })}</li>
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Center: editor

export function FirmwareWorkspace() {
  const { part, firmware } = useActivePart();
  const file = useEditor((s) => s.firmware.file);
  const readOnly = useEditor((s) => s.readOnly);
  const { t: messages, f } = useI18n();
  const t = messages.firmware.workspace;
  if (!part) {
    return (
      <div className="grid h-full place-items-center p-6" data-testid="firmware-empty">
        <div className="max-w-sm text-center">
          <Cpu className="mx-auto size-6 text-fg-subtle" />
          <p className="mt-2 text-[13px] font-medium">{t.emptyTitle}</p>
          <p className="mt-1 text-xs text-fg-muted">{t.emptyBody}</p>
          <Button size="sm" className="mt-3" onClick={() => useEditor.setState({ workspace: 'schematic', bottomTab: 'problems' })}>
            {t.goToSchematic}
          </Button>
        </div>
      </div>
    );
  }
  if (!firmware) {
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="max-w-sm text-center">
          <p className="text-[13px] font-medium">{f(t.noFirmware, { ref: part.component.reference })}</p>
          <Button size="sm" className="mt-3" disabled={readOnly} onClick={() => createFirmware(part.component.id)} data-testid="firmware-create">
            {t.startBlink}
          </Button>
        </div>
      </div>
    );
  }
  const open = firmware.files.some((x) => x.name === file) ? file! : firmware.mainFile;
  return (
    <div className="flex h-full flex-col">
      {/* Code reads left to right in every interface language. */}
      <div className="min-h-0 flex-1" dir="ltr">
        <CodeEditor firmware={firmware} file={open} actions={{ build: () => void buildFirmware(firmware.componentId), run: () => void runFirmware() }} />
      </div>
      <FirmwareStatusBar file={open} />
    </div>
  );
}

function FirmwareStatusBar({ file }: { file: string }) {
  const { firmware } = useActivePart();
  const cursor = useEditor((s) => s.firmware.cursor);
  const build = useEditor((s) => (firmware ? s.firmware.builds[firmware.componentId] : undefined));
  const fresh = firmware && build ? build.key === sourcesKey(firmware) : false;
  const i18n = useI18n();
  const t = i18n.t.firmware.statusBar;
  return (
    <div className="flex h-6 items-center gap-4 border-t border-border bg-panel px-3 text-[11px] text-fg-muted">
      <span className="font-mono">{file}</span>
      {cursor ? <span>{i18n.f(t.cursor, { line: cursor.line, column: cursor.column })}</span> : null}
      <span className="ms-auto" data-testid="firmware-build-state">
        {!build ? t.notBuilt : build.status === 'succeeded' ? (fresh ? t.built : t.builtStale) : build.status === 'error' ? i18n.t.firmware.build.failed : buildStatusText(i18n, build)}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Top bar controls

/** Builds out-of-date firmware, then starts the live co-simulation with the serial monitor open. */
export async function runFirmware() {
  if (isLive()) return;
  await startLive('serial');
}

export function FirmwareControls() {
  const { firmware } = useActivePart();
  const phase = useEditor((s) => s.logic.phase);
  const paused = useEditor((s) => s.logic.paused);
  const stale = useEditor((s) => s.logic.stale);
  const realtime = useEditor((s) => s.logic.realtime);
  const build = useEditor((s) => (firmware ? s.firmware.builds[firmware.componentId] : undefined));
  const { t: messages, f } = useI18n();
  const t = messages.firmware.controls;
  const building = build?.status === 'building';
  const live = phase === 'live';
  if (!firmware) return null;
  return (
    <div className="flex items-center gap-1.5" data-testid="firmware-controls">
      <Tooltip content={t.buildTip} shortcut="⌘B">
        <Button size="sm" variant="secondary" onClick={() => void buildFirmware(firmware.componentId)} disabled={building} data-testid="firmware-build">
          {building ? <Spinner /> : <Hammer />} {t.build}
        </Button>
      </Tooltip>
      {!live ? (
        <Tooltip content={t.runTip} shortcut="F5">
          <Button size="sm" variant="primary" onClick={() => void runFirmware()} disabled={building || phase === 'running'} data-testid="firmware-run">
            {phase === 'running' ? <Spinner /> : <Play />} {t.run}
          </Button>
        </Tooltip>
      ) : (
        <>
          <Button size="sm" variant="secondary" onClick={() => pauseLive(!paused)} data-testid="firmware-pause">
            {paused ? <Play /> : <Pause />} {paused ? t.resume : t.pause}
          </Button>
          <Tooltip content={stale ? t.restartTip : t.resetTip}>
            <Button size="sm" variant={stale ? 'primary' : 'secondary'} onClick={() => void resetLive()} data-testid="firmware-reset">
              <RotateCcw /> {stale ? t.restart : t.reset}
            </Button>
          </Tooltip>
          <Button size="sm" variant="secondary" onClick={stopLive} data-testid="firmware-stop">
            <Square /> {t.stop}
          </Button>
          {realtime !== null && !paused ? (
            <Badge className="whitespace-nowrap" tone={realtime < 0.9 * useEditor.getState().logic.speed ? 'warning' : 'neutral'} data-testid="firmware-realtime">
              {f(t.realtime, { percent: Math.round(realtime * 100) })}
            </Badge>
          ) : null}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Right panel: board facts, build summary, run state

export function FirmwareProperties() {
  const { part, firmware } = useActivePart();
  const build = useEditor((s) => (firmware ? s.firmware.builds[firmware.componentId] : undefined));
  const logic = useEditor((s) => s.logic);
  const i18n = useI18n();
  const { f, n } = i18n;
  const t = i18n.t.firmware.properties;
  if (!part || !firmware) return null;
  const report = logic.mcus?.find((m) => m.device === part.component.reference);
  const size = build?.result?.size;
  return (
    <div className="scroll-thin h-full space-y-4 overflow-y-auto p-3 text-xs" data-testid="firmware-properties">
      <section>
        <Heading>{f(t.boardHeading, { ref: part.component.reference })}</Heading>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-fg-muted">
          <dt>{t.mcu}</dt>
          <dd className="text-fg">
            <Ltr>{t.mcuValue}</Ltr>
          </dd>
          <dt>{t.memory}</dt>
          <dd className="text-fg">
            <Ltr>{t.memoryValue}</Ltr>
          </dd>
          <dt>{t.io}</dt>
          <dd className="text-fg">{t.ioValue}</dd>
        </dl>
      </section>
      <section>
        <Heading>{t.buildHeading}</Heading>
        {!build ? (
          <p className="text-fg-subtle">{firmware.language === 'arduino' ? t.notBuiltArduino : t.notBuiltAvrC}</p>
        ) : (
          <div className="space-y-1.5">
            <p className={cn(build.status === 'succeeded' ? 'text-success' : build.status === 'building' ? 'text-fg-muted' : 'text-danger')} data-testid="firmware-build-status">
              {build.result && build.status !== 'building' ? f(i18n.t.firmware.build.took, { status: buildStatusText(i18n, build), seconds: (build.result.durationMs / 1000).toFixed(1) }) : buildStatusText(i18n, build)}
            </p>
            {size ? (
              <>
                <Usage label={t.flash} used={size.flash} max={size.flashMax} />
                <Usage label={t.ram} used={size.ram} max={size.ramMax} />
              </>
            ) : null}
            {build.result?.toolchain ? (
              <p className="text-fg-subtle">
                <Ltr>{build.result.toolchain}</Ltr>
              </p>
            ) : null}
            {currentBuild(firmware.componentId) === null && build.status === 'succeeded' ? <p className="text-warning">{t.sourcesChanged}</p> : null}
          </div>
        )}
      </section>
      <section>
        <Heading>{t.runHeading}</Heading>
        {logic.phase === 'live' && report ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-fg-muted" data-testid="firmware-run-state">
            <dt>{t.state}</dt>
            <dd className="text-fg">{logic.paused ? t.paused : t.running}</dd>
            <dt>{t.time}</dt>
            <dd className="font-mono text-fg">
              <Ltr>{formatPs(report.cpu.timePs)}</Ltr>
            </dd>
            <dt>{t.cycles}</dt>
            <dd className="font-mono text-fg">
              <Ltr>{n(report.cpu.cycles)}</Ltr>
            </dd>
            <dt>{t.serial}</dt>
            <dd className="text-fg">{report.baud ? <Ltr>{f(t.baud, { baud: report.baud })}</Ltr> : t.serialNotStarted}</dd>
          </dl>
        ) : (
          <p className="text-fg-subtle">{t.runHint}</p>
        )}
      </section>
      <section>
        <Heading>{t.emulationHeading}</Heading>
        <ul className="space-y-1 text-fg-muted">
          <li>
            <b className="text-fg">{t.emulated}</b> {t.emulatedBody}
          </li>
          <li>
            <b className="text-fg">{t.approximate}</b> {t.approximateBody}
          </li>
          <li>
            <b className="text-fg">{t.notConnected}</b> {t.notConnectedBody}
          </li>
        </ul>
      </section>
    </div>
  );
}

function Usage({ label, used, max }: { label: string; used: number; max: number }) {
  const { t, f, n } = useI18n();
  const pct = Math.min(100, (used / max) * 100);
  return (
    <div>
      <div className="flex justify-between text-fg-muted">
        <span>{label}</span>
        <span className="font-mono text-fg" dir="ltr">
          {f(t.firmware.properties.usage, { used: n(used), max: n(max), percent: pct.toFixed(0) })}
        </span>
      </div>
      <div className="mt-0.5 h-1.5 rounded-full bg-panel-3">
        <div className={cn('h-full rounded-full', pct > 90 ? 'bg-danger' : pct > 75 ? 'bg-warning' : 'bg-accent')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bottom tabs

export function BuildOutput() {
  const { part, firmware } = useActivePart();
  const build = useEditor((s) => (firmware ? s.firmware.builds[firmware.componentId] : undefined));
  const i18n = useI18n();
  const t = i18n.t.firmware.output;
  if (!part) return <p className="px-3 py-3 text-xs text-fg-muted">{t.noMcu}</p>;
  if (!build) return <p className="px-3 py-3 text-xs text-fg-muted">{t.empty}</p>;
  const diags = build.result?.diagnostics ?? [];
  const error = buildErrorText(i18n, build);
  const log = build.status === 'building' ? null : build.result?.log || null;
  return (
    <div className="flex h-full min-h-0 flex-col text-xs" data-testid="firmware-build-output">
      {error ? (
        <p className="flex gap-1.5 border-b border-border px-3 py-2 text-danger">
          <AlertCircle className="mt-px size-3.5 shrink-0" /> {error}
        </p>
      ) : null}
      {diags.length > 0 ? (
        // Compiler diagnostics are tool output: left to right and untranslated.
        <ul className="max-h-[45%] shrink-0 overflow-auto border-b border-border" dir="ltr" data-testid="firmware-diagnostics">
          {diags.map((d, i) => (
            <li key={i}>
              <button
                type="button"
                disabled={!d.file}
                className="flex w-full items-start gap-2 px-3 py-1 text-start hover:bg-panel-2 disabled:cursor-default"
                onClick={() => d.file && d.line && editor.setFirmware({ file: d.file, reveal: { file: d.file, line: d.line, column: d.column ?? 1, n: Date.now() } })}
              >
                {d.severity === 'error' ? <AlertCircle className="mt-px size-3.5 shrink-0 text-danger" /> : d.severity === 'warning' ? <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning" /> : <Info className="mt-px size-3.5 shrink-0 text-fg-subtle" />}
                <span className="shrink-0 font-mono text-fg-muted">{d.file ? `${d.file}:${d.line}${d.column ? `:${d.column}` : ''}` : t.buildLocation}</span>
                <span className="text-fg">{d.message}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <pre className="scroll-thin min-h-0 flex-1 overflow-auto whitespace-pre-wrap px-3 py-2 font-mono text-[11px] leading-relaxed text-fg-muted" dir={log ? 'ltr' : undefined} data-testid="firmware-build-log">
        {build.status === 'building' ? i18n.t.firmware.build.building : (log ?? t.noOutput)}
      </pre>
    </div>
  );
}

export function SerialMonitor() {
  const { part } = useActivePart();
  const device = part?.component.reference ?? '';
  const text = useEditor((s) => s.firmware.serial[device] ?? '');
  const lineEnding = useEditor((s) => s.firmware.lineEnding);
  const live = useEditor((s) => s.logic.phase === 'live' && !s.logic.stale);
  const baud = useEditor((s) => s.logic.mcus?.find((m) => m.device === device)?.baud ?? null);
  const [input, setInput] = useState('');
  const [follow, setFollow] = useState(true);
  const out = useRef<HTMLPreElement>(null);
  const { t: messages, f } = useI18n();
  const t = messages.firmware.serial;
  useLayoutEffect(() => {
    if (follow && out.current) out.current.scrollTop = out.current.scrollHeight;
  }, [text, follow]);
  if (!part) return <p className="px-3 py-3 text-xs text-fg-muted">{t.noMcu}</p>;
  return (
    <div className="flex h-full min-h-0 flex-col text-xs" data-testid="serial-monitor">
      <pre
        ref={out}
        onScroll={(e) => {
          const el = e.currentTarget;
          setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 8);
        }}
        className="scroll-thin min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-all px-3 py-2 font-mono text-[12px] leading-snug text-fg"
        // What the firmware prints reads left to right; the empty-state hint follows the interface.
        dir={text ? 'ltr' : undefined}
        data-testid="serial-output"
      >
        {text || <span className="text-fg-subtle">{live ? t.waiting : t.idle}</span>}
      </pre>
      <form
        className="flex items-center gap-1.5 border-t border-border px-2 py-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (sendSerial(device, input + LINE_ENDINGS[lineEnding])) setInput('');
        }}
      >
        {/* What is sent reads left to right; the empty field's hint follows the interface. */}
        <Input aria-label={t.inputLabel} dir={input ? 'ltr' : undefined} className="h-7 flex-1 font-mono text-xs" placeholder={live ? t.inputLive : t.inputIdle} disabled={!live} value={input} onChange={(e) => setInput(e.target.value)} data-testid="serial-input" />
        <Select aria-label={t.lineEnding} className="h-7 w-auto min-w-28 text-xs" value={lineEnding} onChange={(e) => editor.setFirmware({ lineEnding: e.target.value as keyof typeof LINE_ENDINGS })}>
          <option value="none">{t.endings.none}</option>
          <option value="nl">{t.endings.nl}</option>
          <option value="cr">{t.endings.cr}</option>
          <option value="crnl">{t.endings.crnl}</option>
        </Select>
        <Button size="sm" variant="secondary" type="submit" disabled={!live || !input} data-testid="serial-send">
          <Send className="rtl:-scale-x-100" /> {t.send}
        </Button>
        <span className="w-24 text-end text-fg-subtle">{baud ? <Ltr>{f(t.baud, { baud })}</Ltr> : '—'}</span>
        <Button size="sm" variant="ghost" type="button" onClick={() => clearSerial(device)}>
          {t.clear}
        </Button>
      </form>
    </div>
  );
}

const SREG_FLAGS = ['C', 'Z', 'N', 'V', 'S', 'H', 'T', 'I'];

export function McuInspector() {
  const { part } = useActivePart();
  const device = part?.component.reference ?? '';
  const report = useEditor((s) => s.logic.mcus?.find((m) => m.device === device));
  const phase = useEditor((s) => s.logic.phase);
  const { t: messages, f, n } = useI18n();
  const t = messages.firmware.inspector;
  if (!part) return <p className="px-3 py-3 text-xs text-fg-muted">{t.noMcu}</p>;
  if (!report) return <p className="px-3 py-3 text-xs text-fg-muted">{t.idle}</p>;
  const cpu = report.cpu;
  const hex = (v: number, digits = 2) => `0x${v.toString(16).toUpperCase().padStart(digits, '0')}`;
  return (
    <div className="scroll-thin grid h-full grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 overflow-auto p-3 text-xs" data-testid="mcu-inspector">
      <table className="w-full">
        <thead className="text-start text-fg-subtle">
          <tr>
            <th className="font-medium">{t.pin}</th>
            <th className="font-medium">{t.mode}</th>
            <th className="font-medium">{t.netLevel}</th>
          </tr>
        </thead>
        <tbody>
          {report.pins.map((p) => (
            <tr key={p.name} data-testid={`mcu-pin-${p.name}`}>
              <td className="font-mono text-fg">{p.name}</td>
              <td className="text-fg-muted">{t.drive[p.drive]}</td>
              <td className={cn('font-mono', toChar(p.level) === '1' ? 'text-success' : toChar(p.level) === '0' ? 'text-fg' : 'text-fg-subtle')}>{toChar(p.level)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="space-y-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-fg-subtle">{phase === 'live' ? t.now : t.atEnd}</dt>
          <dd className="font-mono">
            <Ltr>{formatPs(cpu.timePs)}</Ltr>
          </dd>
          <dt className="text-fg-subtle">PC</dt>
          <dd className="font-mono" data-testid="mcu-pc">
            {hex(cpu.pc, 4)}
          </dd>
          <dt className="text-fg-subtle">SP</dt>
          <dd className="font-mono">{hex(cpu.sp, 4)}</dd>
          <dt className="text-fg-subtle">SREG</dt>
          <dd className="font-mono">
            {/* Bit 7 (I) on the left, as in the datasheet, in every language. */}
            <Ltr>
              {SREG_FLAGS.map((flag, i) => (
                <span key={flag} className={(cpu.sreg >> i) & 1 ? 'text-fg' : 'text-fg-subtle opacity-50'}>
                  {flag}
                </span>
              )).reverse()}
            </Ltr>
          </dd>
          <dt className="text-fg-subtle">{t.cycles}</dt>
          <dd className="font-mono">
            <Ltr>{n(cpu.cycles)}</Ltr>
          </dd>
          {(['B', 'C', 'D'] as const).map((p) => (
            <div key={p} className="contents">
              <dt className="text-fg-subtle">{f(t.port, { port: p })}</dt>
              <dd className="font-mono">
                <Ltr>
                  DDR {hex(cpu.ports[p].ddr)} · PORT {hex(cpu.ports[p].port)} · PIN {hex(cpu.ports[p].pin)}
                </Ltr>
              </dd>
            </div>
          ))}
        </dl>
        <div className="grid grid-cols-8 gap-x-2 gap-y-0.5 font-mono text-[11px]" dir="ltr">
          {cpu.registers.map((r, i) => (
            <span key={i}>
              <span className="text-fg-subtle">r{i}</span> {hex(r)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
