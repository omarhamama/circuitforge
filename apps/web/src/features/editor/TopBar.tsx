'use client';
import {
  AlertCircle,
  Box,
  ChevronDown,
  CircuitBoard,
  CloudOff,
  Download,
  History,
  Keyboard,
  Moon,
  Play,
  RotateCcw,
  Share2,
  Square,
  Sun,
  Undo2,
  Redo2,
  Check,
  Loader2,
  PenLine,
  Workflow,
  Radio,
  RefreshCcw,
  ShieldCheck,
  Cpu,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { produce } from 'immer';
import { LogoMark } from '@/components/brand/logo';
import { Badge, Spinner } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select } from '@/components/ui/input';
import { Tooltip } from '@/components/ui/tooltip';
import { UserMenu, type CurrentUser } from '@/features/common/UserMenu';
import { useI18n } from '@/i18n/client';
import { intlLocale } from '@/i18n/config';
import type { Messages } from '@/i18n/messages/en';
import { LanguageMenuItems } from '@/i18n/LanguagePicker';
import { api } from '@/lib/api';
import { setTheme, useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { saveNow } from './autosave';
import * as exporters from './exporters';
import { resetLogic, runLogic, setLiveSpeed, startLive, stopLive } from './logic';
import { AutorouteButton } from '../pcb/AutorouteControls';
import { runDesignRules, updateFromSchematic } from '../pcb/commands';
import { Viewer3DControls } from '../viewer3d/Viewer3DPanels';
import { openFirmware } from '../firmware/commands';
import { FirmwareControls } from '../firmware/FirmwarePanels';
import { cancelSimulation, resetSimulation, runSimulation } from './simulation';
import { editor, useEditor } from './store';

/**
 * French and Arabic labels are longer than the English ones: below 2xl those
 * languages show some top-bar buttons as icons (named by their tooltip and
 * aria-label) so the bar keeps its settings and account menus on screen.
 */
const COMPACT_LABEL = 'hidden 2xl:inline';

export function TopBar({ user }: { user: CurrentUser | null }) {
  const { t } = useI18n();
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-panel px-2">
      <Link href="/dashboard" className="rounded p-1 hover:bg-panel-3" aria-label={t.common.backToProjects}>
        <LogoMark className="size-6" />
      </Link>
      <ProjectName />
      <SaveIndicator />
      <div className="mx-1 h-5 w-px bg-border" />
      <UndoRedo />
      <div className="mx-1 h-5 w-px bg-border" />
      <WorkspaceTabs />
      <div className="ms-auto flex shrink-0 items-center gap-1.5">
        <WorkspaceControls />
        <div className="mx-1 h-5 w-px bg-border" />
        <ExportMenu />
        <Tooltip content={t.editor.topBar.revisions}>
          <Button variant="ghost" size="icon-sm" aria-label={t.editor.topBar.revisions} onClick={() => useEditor.setState({ versionsOpen: true })}>
            <History />
          </Button>
        </Tooltip>
        <ShareButton />
        <SettingsMenu />
        {user ? <UserMenu user={user} /> : null}
      </div>
    </header>
  );
}

function ProjectName() {
  const { t } = useI18n();
  const name = useEditor((s) => s.projectName);
  const projectId = useEditor((s) => s.projectId);
  const readOnly = useEditor((s) => s.readOnly);
  const [editing, setEditing] = useState(false);
  const commit = async (value: string) => {
    setEditing(false);
    const next = value.trim().slice(0, 120);
    if (!next || next === name) return;
    useEditor.setState((s) => ({ projectName: next, doc: produce(s.doc, (d) => void (d.meta.name = next)) }));
    await api(`/projects/${projectId}`, { method: 'PATCH', body: { name: next } }).catch(() => undefined);
  };
  if (editing) {
    return (
      <input
        autoFocus
        defaultValue={name}
        maxLength={120}
        dir="auto"
        className="h-7 w-56 rounded border border-accent bg-panel-2 px-2 text-[13px] font-medium text-fg outline-none"
        onBlur={(e) => void commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void commit((e.target as HTMLInputElement).value);
          if (e.key === 'Escape') setEditing(false);
        }}
        aria-label={t.editor.topBar.projectName}
      />
    );
  }
  return (
    <button
      type="button"
      className="group flex min-w-0 max-w-64 items-center gap-1.5 rounded px-1.5 py-1 text-[13px] font-medium hover:bg-panel-3 disabled:hover:bg-transparent"
      onClick={() => !readOnly && setEditing(true)}
      disabled={readOnly}
      title={readOnly ? name : t.editor.topBar.renameProject}
    >
      <span className="truncate" dir="auto">
        {name}
      </span>
      {readOnly ? <Badge>{t.editor.topBar.readOnly}</Badge> : <PenLine className="size-3 text-fg-subtle opacity-0 group-hover:opacity-100" />}
    </button>
  );
}

function SaveIndicator() {
  const { t, f, locale } = useI18n();
  const save = useEditor((s) => s.save);
  const text = t.editor.topBar.save;
  const map = {
    saved: { icon: <Check className="size-3.5 text-success" />, text: text.saved },
    dirty: { icon: <span className="size-1.5 rounded-full bg-warning" />, text: text.dirty },
    saving: { icon: <Loader2 className="size-3.5 animate-spin" />, text: text.saving },
    error: { icon: <CloudOff className="size-3.5 text-danger" />, text: text.error },
    conflict: { icon: <AlertCircle className="size-3.5 text-danger" />, text: text.conflict },
    readonly: { icon: null, text: text.readonly },
  } as const;
  const m = map[save.status];
  // English keeps the browser's own time format.
  const time = (at: number) => new Date(at).toLocaleTimeString(locale === 'en' ? undefined : intlLocale(locale));
  return (
    <Tooltip content={save.error ?? (save.lastSavedAt ? f(text.lastSaved, { time: time(save.lastSavedAt) }) : m.text)}>
      <span className={cn('flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs', save.status === 'conflict' || save.status === 'error' ? 'text-danger' : 'text-fg-subtle')} data-testid="save-status" data-status={save.status}>
        {m.icon}
        {m.text}
      </span>
    </Tooltip>
  );
}

function UndoRedo() {
  const { t } = useI18n();
  const canUndo = useEditor((s) => s.past.length > 0 && !s.readOnly);
  const canRedo = useEditor((s) => s.future.length > 0 && !s.readOnly);
  return (
    <div className="flex items-center">
      <Tooltip content={t.editor.topBar.undo} shortcut="Ctrl Z">
        <Button variant="ghost" size="icon-sm" disabled={!canUndo} onClick={editor.undo} aria-label={t.editor.topBar.undo}>
          <Undo2 className="rtl:-scale-x-100" />
        </Button>
      </Tooltip>
      <Tooltip content={t.editor.topBar.redo} shortcut="Ctrl ⇧ Z">
        <Button variant="ghost" size="icon-sm" disabled={!canRedo} onClick={editor.redo} aria-label={t.editor.topBar.redo}>
          <Redo2 className="rtl:-scale-x-100" />
        </Button>
      </Tooltip>
    </div>
  );
}

function WorkspaceTabs() {
  const { t: m, locale } = useI18n();
  const workspace = useEditor((s) => s.workspace);
  const label = m.editor.topBar.workspace;
  const tabs = [
    { id: 'schematic' as const, label: label.schematic, icon: <Workflow />, enabled: true, note: '' },
    { id: 'pcb' as const, label: label.pcb, icon: <CircuitBoard />, enabled: true, note: '' },
    { id: '3d' as const, label: label['3d'], icon: <Box />, enabled: true, note: '' },
    { id: 'firmware' as const, label: label.firmware, icon: <Cpu />, enabled: true, note: '' },
  ];
  return (
    <nav className="flex items-center gap-0.5 rounded-md bg-panel-2 p-0.5" aria-label={m.editor.topBar.workspaces}>
      {tabs.map((t) => (
        <Tooltip key={t.id} content={t.enabled ? t.label : t.note}>
          <span>
            <button
              type="button"
              disabled={!t.enabled}
              data-testid={`workspace-${t.id}`}
              aria-current={workspace === t.id ? 'page' : undefined}
              onClick={() => (t.id === 'firmware' ? openFirmware() : useEditor.setState({ workspace: t.id, bottomTab: t.id === 'schematic' ? 'problems' : 'drc' }))}
              className={cn(
                'flex h-6 items-center gap-1.5 rounded px-2 text-xs font-medium [&_svg]:size-3.5',
                !t.enabled ? 'cursor-not-allowed text-fg-subtle opacity-60' : workspace === t.id ? 'bg-panel-3 text-fg' : 'text-fg-muted hover:text-fg',
              )}
            >
              {t.icon}
              {/* Inactive tabs show only their icon until there is room (the tooltip names them). */}
              <span className={workspace === t.id && locale === 'en' ? '' : COMPACT_LABEL}>{t.label}</span>
            </button>
          </span>
        </Tooltip>
      ))}
    </nav>
  );
}

const TRACK_WIDTHS = [0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.8, 1.0];

function PcbControls() {
  const { t, p, locale } = useI18n();
  const compact = locale !== 'en';
  const m = t.editor.pcbControls;
  const hasBoard = useEditor((s) => s.doc.pcb !== null);
  const readOnly = useEditor((s) => s.readOnly);
  const width = useEditor((s) => s.pcb.trackWidth);
  const errors = useEditor((s) => (s.pcb.drc && s.pcb.drc.doc === s.doc ? s.pcb.drc.violations.filter((v) => v.severity === 'error').length : null));
  return (
    <div className="flex items-center gap-1.5" data-testid="pcb-controls">
      <Tooltip content={m.updateTooltip}>
        <Button size="sm" variant="secondary" disabled={readOnly} onClick={() => updateFromSchematic()} aria-label={compact ? (hasBoard ? m.updateFromSchematic : m.createBoard) : undefined}>
          <RefreshCcw /> {compact ? <span className={COMPACT_LABEL}>{hasBoard ? m.updateFromSchematic : m.createBoard}</span> : hasBoard ? m.updateFromSchematic : m.createBoard}
        </Button>
      </Tooltip>
      {hasBoard ? (
        <>
          <Select aria-label={m.trackWidth} className="h-7 w-auto min-w-[6.5rem] text-xs" dir="ltr" value={width / 1e6} onChange={(e) => editor.setPcb({ trackWidth: Math.round(Number(e.target.value) * 1e6) })}>
            {TRACK_WIDTHS.map((w) => (
              <option key={w} value={w}>
                {w} mm
              </option>
            ))}
          </Select>
          <AutorouteButton />
          <Button size="sm" variant="primary" onClick={runDesignRules} data-testid="pcb-drc">
            <ShieldCheck /> {m.drc}
          </Button>
          {errors !== null ? (
            <Badge tone={errors === 0 ? 'success' : 'danger'} className="whitespace-nowrap" data-testid="drc-status">
              {errors === 0 ? m.drcClean : p(m.drcErrors, errors)}
            </Badge>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

type Tone = 'neutral' | 'success' | 'danger' | 'warning' | 'accent';

function AnalysisSelect({ disabled }: { disabled: boolean }) {
  const { t, locale } = useI18n();
  const m = t.editor.analysis;
  const analysis = useEditor((s) => s.doc.simulation.activeAnalysis);
  return (
    <Select
      aria-label={m.label}
      // The French and Arabic analysis names are longer than the English ones.
      className={cn('h-7 text-xs', locale === 'en' ? 'w-32' : 'w-44')}
      value={analysis}
      disabled={disabled}
      onChange={(e) =>
        editor.commit(
          produce(useEditor.getState().doc, (d) => {
            d.simulation.activeAnalysis = e.target.value as 'op' | 'dc' | 'tran' | 'digital';
          }),
        )
      }
    >
      <option value="op">{m.op}</option>
      <option value="dc">{m.dc}</option>
      <option value="tran">{m.tran}</option>
      <option value="digital">{m.digital}</option>
    </Select>
  );
}

function WorkspaceControls() {
  const workspace = useEditor((s) => s.workspace);
  if (workspace === 'pcb') return <PcbControls />;
  if (workspace === '3d') return <Viewer3DControls />;
  if (workspace === 'firmware') return <FirmwareControls />;
  return <SimulationControls />;
}

function SimulationControls() {
  const analysis = useEditor((s) => s.doc.simulation.activeAnalysis);
  return analysis === 'digital' ? <LogicControls /> : <AnalogControls />;
}

function AnalogControls() {
  const { t } = useI18n();
  const m = t.editor.simControls;
  const phase = useEditor((s) => s.sim.phase);
  const readOnly = useEditor((s) => s.readOnly);
  const hasResult = useEditor((s) => s.sim.payload !== null || s.sim.error !== null);
  const access = useEditor((s) => s.access);
  const busy = phase === 'submitting' || phase === 'queued' || phase === 'running';
  const status: Record<string, { text: string; tone: Tone }> = {
    idle: { text: m.status.idle, tone: 'neutral' },
    submitting: { text: m.status.submitting, tone: 'accent' },
    queued: { text: m.status.queued, tone: 'accent' },
    running: { text: m.status.running, tone: 'accent' },
    succeeded: { text: m.status.succeeded, tone: 'success' },
    failed: { text: m.status.failed, tone: 'danger' },
    cancelled: { text: m.status.cancelled, tone: 'warning' },
    timed_out: { text: m.status.timed_out, tone: 'danger' },
  };
  const s = status[phase]!;
  return (
    <div className="flex items-center gap-1.5" data-testid="sim-controls">
      <AnalysisSelect disabled={readOnly || busy} />
      {busy ? (
        <Button size="sm" variant="secondary" onClick={() => void cancelSimulation()} disabled={phase === 'submitting'} data-testid="sim-stop">
          <Square /> {m.stop}
        </Button>
      ) : (
        <Tooltip content={m.runTooltip} shortcut="F5">
          <Button size="sm" variant="primary" onClick={() => void runSimulation()} disabled={access === 'public'} data-testid="sim-run">
            <Play /> {m.run}
          </Button>
        </Tooltip>
      )}
      <Tooltip content={m.clearTooltip}>
        <Button size="icon-sm" variant="ghost" disabled={busy || !hasResult} onClick={resetSimulation} aria-label={m.clearLabel}>
          <RotateCcw />
        </Button>
      </Tooltip>
      <Badge tone={s.tone} data-testid="sim-status" data-phase={phase}>
        {busy ? <Spinner className="size-2.5 border" /> : null}
        {s.text}
      </Badge>
    </div>
  );
}

const SPEEDS: { value: number; label: string | ((m: Messages['editor']['logicControls']) => string) }[] = [
  { value: 1, label: (m) => m.speedRealTime },
  { value: 0.1, label: (m) => m.speedSlow },
  { value: 0.01, label: '0.01×' },
  { value: 0.001, label: '1 ms/s' },
  { value: 1e-6, label: '1 µs/s' },
];

function LogicControls() {
  const { t, locale } = useI18n();
  const m = t.editor.logicControls;
  const phase = useEditor((s) => s.logic.phase);
  const stale = useEditor((s) => s.logic.stale);
  const speed = useEditor((s) => s.logic.speed);
  const readOnly = useEditor((s) => s.readOnly);
  const hasResult = useEditor((s) => s.logic.traces !== null || s.logic.error !== null);
  const live = phase === 'live';
  const status: Record<string, { text: string; tone: Tone }> = {
    idle: { text: m.status.idle, tone: 'neutral' },
    running: { text: m.status.running, tone: 'accent' },
    done: { text: stale ? m.status.stale : m.status.done, tone: stale ? 'warning' : 'success' },
    live: { text: stale ? m.status.changed : m.status.live, tone: stale ? 'warning' : 'accent' },
    failed: { text: m.status.failed, tone: 'danger' },
  };
  const s = status[phase]!;
  return (
    <div className="flex items-center gap-1.5" data-testid="sim-controls">
      <AnalysisSelect disabled={readOnly || live || phase === 'running'} />
      <Tooltip content={m.runTooltip} shortcut="F5">
        <Button size="sm" variant={live ? 'secondary' : 'primary'} onClick={() => void runLogic()} disabled={phase === 'running' || live} data-testid="logic-run">
          <Play /> {m.run}
        </Button>
      </Tooltip>
      {live ? (
        <>
          <Button size="sm" variant="secondary" onClick={() => (stale ? void startLive() : stopLive())} data-testid="logic-live-stop">
            {stale ? <RotateCcw /> : <Square />} {stale ? m.restart : m.stopLive}
          </Button>
          <Select aria-label={m.liveSpeed} className={cn('h-7 text-xs', locale === 'en' ? 'w-28' : 'w-36')} dir="ltr" value={speed} onChange={(e) => setLiveSpeed(Number(e.target.value))}>
            {SPEEDS.map((o) => (
              <option key={o.value} value={o.value}>
                {typeof o.label === 'string' ? o.label : o.label(m)}
              </option>
            ))}
          </Select>
        </>
      ) : (
        <Tooltip content={m.liveTooltip}>
          <Button size="sm" variant="secondary" onClick={() => void startLive()} disabled={phase === 'running'} data-testid="logic-live">
            <Radio /> {m.live}
          </Button>
        </Tooltip>
      )}
      <Tooltip content={m.clear}>
        <Button size="icon-sm" variant="ghost" disabled={live || !hasResult} onClick={resetLogic} aria-label={m.clear}>
          <RotateCcw />
        </Button>
      </Tooltip>
      <Badge tone={s.tone} data-testid="logic-status" data-phase={phase}>
        {phase === 'running' ? <Spinner className="size-2.5 border" /> : null}
        {s.text}
      </Badge>
    </div>
  );
}

function ExportMenu() {
  const { t, locale } = useI18n();
  const compact = locale !== 'en';
  const m = t.editor.export;
  const [error, setError] = useState<string | null>(null);
  return (
    <DropdownMenu onOpenChange={() => setError(null)}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={compact ? m.button : undefined}>
          <Download /> {compact ? <span className={COMPACT_LABEL}>{m.button}</span> : m.button} <ChevronDown className="size-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>{m.project}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={exporters.exportJson}>{m.json}</DropdownMenuItem>
        <DropdownMenuLabel>{m.schematic}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={exporters.exportSvg}>{m.svg}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void exporters.exportPng().catch((e: Error) => setError(e.message))}>{m.png}</DropdownMenuItem>
        <DropdownMenuItem onSelect={exporters.exportBom}>{m.bom}</DropdownMenuItem>
        <DropdownMenuItem
          onSelect={(e) => {
            const err = exporters.exportSpice();
            if (err) {
              e.preventDefault();
              setError(err);
            }
          }}
        >
          {m.spice}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled>{m.gerber}</DropdownMenuItem>
        {error ? <p className="px-2 py-1.5 text-xs text-danger">{error}</p> : null}
        <p className="px-2 py-1 text-[11px] text-fg-subtle">{m.simulationData}</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ShareButton() {
  const { t } = useI18n();
  const access = useEditor((s) => s.access);
  return (
    <Tooltip content={access === 'owner' ? t.editor.topBar.share : t.editor.topBar.shareOwnerOnly}>
      <Button variant="ghost" size="icon-sm" aria-label={t.editor.topBar.share} disabled={access !== 'owner'} onClick={() => useEditor.setState({ shareOpen: true })}>
        <Share2 />
      </Button>
    </Tooltip>
  );
}

function SettingsMenu() {
  const { t } = useI18n();
  const theme = useTheme();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t.editor.topBar.settings}>
          {theme === 'dark' ? <Moon /> : <Sun />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
          {theme === 'dark' ? <Sun /> : <Moon />}
          {theme === 'dark' ? t.common.lightTheme : t.common.darkTheme}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <LanguageMenuItems />
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => useEditor.setState({ shortcutsOpen: true })} shortcut="?">
          <Keyboard />
          {t.editor.topBar.keyboardShortcuts}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void saveNow()}>
          <Check />
          {t.editor.topBar.saveNow}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
