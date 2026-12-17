'use client';
import { useEffect } from 'react';
import { i18n } from '@/i18n/client';
import { errorText } from '@/i18n/domain';
import { api, ClientApiError } from '@/lib/api';
import { useEditor } from './store';

const DEBOUNCE_MS = 1200;
let inFlight: Promise<void> | null = null;

/** Saves the current document now; resolves when saved (or failed). */
export async function saveNow(): Promise<void> {
  if (inFlight) await inFlight;
  const state = useEditor.getState();
  if (state.readOnly || state.gestureBase || (state.save.status !== 'dirty' && state.save.status !== 'error')) return;
  const doc = state.doc;
  useEditor.setState({ save: { ...state.save, status: 'saving', error: null } });
  inFlight = (async () => {
    try {
      const { revision } = await api<{ revision: number }>(`/projects/${state.projectId}/document`, {
        method: 'PUT',
        body: { baseRevision: state.revision, document: doc },
        keepalive: JSON.stringify(doc).length < 60_000,
      });
      const now = useEditor.getState();
      useEditor.setState({ revision, save: { status: now.doc === doc ? 'saved' : 'dirty', error: null, lastSavedAt: Date.now() } });
    } catch (err) {
      const conflict = err instanceof ClientApiError && err.status === 409;
      // English shows the error's own message (as before); other languages the translated API error.
      const message = i18n().locale === 'en' ? (err as Error).message : errorText(i18n(), err);
      useEditor.setState({ save: { ...useEditor.getState().save, status: conflict ? 'conflict' : 'error', error: message } });
    } finally {
      inFlight = null;
    }
  })();
  await inFlight;
}

export function useAutosave() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void saveNow().then(() => {
          const s = useEditor.getState().save.status;
          if (s === 'dirty') schedule();
          if (s === 'error') {
            clearTimeout(retry);
            retry = setTimeout(schedule, 5000);
          }
        });
      }, DEBOUNCE_MS);
    };
    const unsub = useEditor.subscribe(
      (s) => [s.doc, s.gestureBase] as const,
      ([, gesture]) => {
        if (!gesture && useEditor.getState().save.status === 'dirty') schedule();
      },
      { equalityFn: (a, b) => a[0] === b[0] && a[1] === b[1] },
    );
    const flush = () => {
      if (document.visibilityState === 'hidden') void saveNow();
    };
    const beforeUnload = (e: BeforeUnloadEvent) => {
      const status = useEditor.getState().save.status;
      if (status === 'dirty' || status === 'saving' || status === 'error') {
        void saveNow();
        e.preventDefault();
      }
    };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      unsub();
      clearTimeout(timer);
      clearTimeout(retry);
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, []);
}
