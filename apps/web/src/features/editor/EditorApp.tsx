'use client';
import { AlertCircle, Bot, Library, ListTree, RefreshCw, SlidersHorizontal } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { migrateDocument, type ProjectDocument } from '@circuitforge/core-model';
import { Spinner } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { CurrentUser } from '@/features/common/UserMenu';
import { useI18n, type I18n } from '@/i18n/client';
import { errorText } from '@/i18n/domain';
import { api } from '@/lib/api';
import { useAutosave } from './autosave';
import { SchematicCanvas } from './canvas/SchematicCanvas';
import { EditorDialogs } from './Dialogs';
import { BottomPanel } from './panels/BottomPanel';
import { DesignTree } from './panels/DesignTree';
import { LibraryPanel } from './panels/LibraryPanel';
import { PropertiesPanel } from './panels/PropertiesPanel';
import { restoreLastResult } from './simulation';
import { editor, useEditor, type Access } from './store';
import { StatusBar, ToolRail } from './ToolRail';
import { watchKicadFootprints } from '../pcb/kicad';
import { EmptyBoard, PcbCanvas, PcbStatusBar, PcbToolRail } from '../pcb/PcbCanvas';
import { PcbProperties, PcbSidebar } from '../pcb/PcbPanels';
import { boardOf } from '../pcb/state';
import { Viewer3DSidebar, Viewer3DStatusBar } from '../viewer3d/Viewer3DPanels';
import { FirmwareProperties, FirmwareSidebar, FirmwareWorkspace } from '../firmware/FirmwarePanels';
import { TopBar } from './TopBar';
import { AssistantPanel } from '../assistant/AssistantPanel';
import { openAssistant } from '../assistant/commands';
import { useAssistant } from '../assistant/store';

// Three.js loads only when the 3D workspace opens.
const Viewer3D = dynamic(() => import('../viewer3d/Viewer3D'), {
  ssr: false,
  loading: () => (
    <div className="grid h-full place-items-center text-fg-muted">
      <Spinner />
    </div>
  ),
});

interface DocumentResponse {
  document: ProjectDocument;
  revision: number;
  access: Access;
}

/** English shows the error's own message (as before); other languages the translated API error. */
const loadErrorText = (i: I18n, err: unknown) => (i.locale === 'en' ? (err as Error).message : errorText(i, err));

export function EditorApp({ projectId, user }: { projectId: string; user: CurrentUser | null }) {
  const i18n = useI18n();
  const { t, dir } = i18n;
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<unknown>(null);
  const [leftTab, setLeftTab] = useState('library');
  const workspace = useEditor((s) => s.workspace);
  const hasBoard = useEditor((s) => s.doc?.pcb != null);
  const assistantOpen = useAssistant((s) => s.open);
  useAutosave();
  // KiCad footprints the project uses are fetched on demand.
  useEffect(() => watchKicadFootprints(), []);

  useEffect(() => {
    // Read-only test hook for end-to-end tests (world <-> screen mapping); never in production builds.
    if (process.env.NODE_ENV !== 'production') {
      const w = window as unknown as { __CF_EDITOR__?: unknown; __CF_PCB__?: unknown };
      w.__CF_EDITOR__ = { getState: useEditor.getState };
      w.__CF_PCB__ = {
        padCenter: (doc: ProjectDocument, ref: string, pad: string) => boardOf(doc)?.model.pads.find((p) => p.reference === ref && p.number === pad)?.center ?? null,
      };
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api<DocumentResponse>(`/projects/${projectId}/document`);
        if (cancelled) return;
        const doc = migrateDocument(res.document);
        editor.load({ projectId, projectName: doc.meta.name, access: res.access, doc, revision: res.revision });
        setStatus('ready');
        if (user) void restoreLastResult(projectId, res.revision);
      } catch (err) {
        if (cancelled) return;
        setError(err);
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, user]);

  if (status === 'loading') {
    return (
      <div className="grid h-screen place-items-center text-fg-muted">
        <Spinner />
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div className="grid h-screen place-items-center">
        <div className="text-center">
          <AlertCircle className="mx-auto size-6 text-danger" />
          <p className="mt-2 text-[13px]">{loadErrorText(i18n, error)}</p>
          <Link href="/dashboard" className="mt-3 inline-block text-[13px] text-accent hover:underline">
            {t.common.backToProjects}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <TopBar user={user} />
      <ConflictBanner projectId={projectId} />
      {/*
        react-resizable-panels measures drags in physical pixels and has no
        right-to-left mode, so the group itself always runs left-to-right. In
        Arabic the panels are placed in mirrored order instead (library on the
        right, properties on the left) and each panel sets the document
        direction again for its content. Keyed by direction so the group
        re-measures when the language switches to or from Arabic.
      */}
      <Group key={dir} orientation="horizontal" className="min-h-0 flex-1" dir="ltr">
        {mirrorInRtl(dir, [
          <Panel key="left" dir={dir} defaultSize={248} minSize={180} maxSize={420} className="bg-panel">
            {workspace !== 'schematic' ? (
              <div className="flex h-full flex-col">
                <div className="flex h-8 items-center border-b border-border px-3 text-xs font-medium text-fg-muted">
                  {workspace === '3d' ? t.editor.app.sidebar3d : workspace === 'firmware' ? t.editor.app.sidebarFirmware : t.editor.app.sidebarBoard}
                </div>
                <div className="min-h-0 flex-1">{workspace === '3d' ? <Viewer3DSidebar /> : workspace === 'firmware' ? <FirmwareSidebar /> : <PcbSidebar />}</div>
              </div>
            ) : (
              <Tabs value={leftTab} onValueChange={setLeftTab} className="flex h-full flex-col">
                <div className="flex h-8 items-center border-b border-border px-2">
                  <TabsList>
                    <TabsTrigger value="library">
                      <Library />
                      {t.editor.app.libraryTab}
                    </TabsTrigger>
                    <TabsTrigger value="design">
                      <ListTree />
                      {t.editor.app.designTab}
                    </TabsTrigger>
                  </TabsList>
                </div>
                <TabsContent value="library" className="min-h-0 flex-1">
                  <LibraryPanel />
                </TabsContent>
                <TabsContent value="design" className="min-h-0 flex-1">
                  <DesignTree />
                </TabsContent>
              </Tabs>
            )}
          </Panel>,
          <Separator key="left-separator" className="w-px" />,
          <Panel key="center" dir={dir} minSize={300}>
            <Group orientation="vertical" className="h-full">
              <Panel minSize={160}>
                {workspace === 'firmware' ? (
                  <FirmwareWorkspace />
                ) : workspace === '3d' ? (
                  <div className="flex h-full flex-col">
                    <div className="min-h-0 flex-1">{hasBoard ? <Viewer3D /> : <EmptyBoard />}</div>
                    {hasBoard ? <Viewer3DStatusBar /> : null}
                  </div>
                ) : workspace === 'pcb' ? (
                  <div className="flex h-full">
                    {hasBoard ? <PcbToolRail /> : null}
                    <div className="flex min-w-0 flex-1 flex-col">
                      <div className="min-h-0 flex-1">{hasBoard ? <PcbCanvas /> : <EmptyBoard />}</div>
                      {hasBoard ? <PcbStatusBar /> : null}
                    </div>
                  </div>
                ) : (
                  <div className="flex h-full">
                    <ToolRail />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <div className="min-h-0 flex-1">
                        <SchematicCanvas />
                      </div>
                      <StatusBar />
                    </div>
                  </div>
                )}
              </Panel>
              <Separator className="h-px" />
              <Panel defaultSize={240} minSize={90} collapsible collapsedSize={32}>
                <BottomPanel />
              </Panel>
            </Group>
          </Panel>,
          <Separator key="right-separator" className="w-px" />,
          <Panel key="right" dir={dir} defaultSize={292} minSize={220} maxSize={460} className="border-s border-border bg-panel">
            <Tabs value={assistantOpen ? 'assistant' : 'properties'} onValueChange={(v) => openAssistant(v === 'assistant')} className="flex h-full flex-col">
              <div className="flex h-8 items-center border-b border-border px-2">
                <TabsList>
                  <TabsTrigger value="properties">
                    <SlidersHorizontal />
                    {t.editor.app.propertiesTab}
                  </TabsTrigger>
                  <TabsTrigger value="assistant" data-testid="assistant-tab">
                    <Bot />
                    {t.editor.app.assistantTab}
                  </TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="properties" className="min-h-0 flex-1">
                {workspace === 'schematic' ? <PropertiesPanel /> : workspace === 'firmware' ? <FirmwareProperties /> : <PcbProperties />}
              </TabsContent>
              {/* Kept mounted so a half-written message survives switching tabs. */}
              <TabsContent value="assistant" forceMount className="min-h-0 flex-1 data-[state=inactive]:hidden">
                <AssistantPanel />
              </TabsContent>
            </Tabs>
          </Panel>,
        ])}
      </Group>
      <EditorDialogs />
    </div>
  );
}

/** Children of a left-to-right panel group, in reverse order for right-to-left layouts. */
function mirrorInRtl(dir: 'ltr' | 'rtl', children: ReactNode[]): ReactNode[] {
  return dir === 'rtl' ? [...children].reverse() : children;
}

function ConflictBanner({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const status = useEditor((s) => s.save.status);
  if (status !== 'conflict') return null;
  return (
    <div className="flex items-center gap-3 border-b border-border bg-danger-soft px-4 py-1.5 text-xs text-danger">
      <AlertCircle className="size-4" />
      {t.editor.app.conflict}
      <Button
        size="sm"
        variant="danger"
        className="ms-auto"
        onClick={async () => {
          const res = await api<DocumentResponse>(`/projects/${projectId}/document`);
          editor.replace(migrateDocument(res.document), res.revision);
        }}
      >
        <RefreshCw /> {t.editor.app.loadLatest}
      </Button>
    </div>
  );
}
