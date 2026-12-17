'use client';
import { library } from '@circuitforge/component-library';
import { bomToCsv, buildBom, renderSpice } from '@circuitforge/schematic-engine';
import { i18n } from '@/i18n/client';
import { diagnosticText } from '@/i18n/domain';
import { downloadBlob, safeFileName } from '@/lib/utils';
import { renderSheetSvg } from './render/svg';
import { preflight } from './simulation';
import { activeSheet, derived, useEditor } from './store';

const name = () => safeFileName(useEditor.getState().doc.meta.name);

export function exportJson() {
  const { doc } = useEditor.getState();
  downloadBlob(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }), `${name()}.circuitforge.json`);
}

export function exportSpice(): string | null {
  const build = preflight();
  if (!build.ir) {
    const error = build.diagnostics.find((d) => d.severity === 'error');
    return error ? diagnosticText(i18n(), error) : i18n().t.editor.export.cannotNetlist;
  }
  downloadBlob(new Blob([renderSpice(build.ir)], { type: 'text/plain' }), `${name()}.cir`);
  return null;
}

export function exportBom() {
  downloadBlob(new Blob([bomToCsv(buildBom(useEditor.getState().doc, library))], { type: 'text/csv' }), `${name()}_bom.csv`);
}

function sheetSvg(): string {
  const { doc } = useEditor.getState();
  const sheet = activeSheet(doc);
  return renderSheetSvg(sheet, library, { theme: 'print', junctionDots: derived(doc).connectivity.junctionDots.get(sheet.id) });
}

export function exportSvg() {
  downloadBlob(new Blob([sheetSvg()], { type: 'image/svg+xml' }), `${name()}.svg`);
}

export async function exportPng(scale = 3) {
  const svg = sheetSvg();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(i18n().t.editor.export.rasterizeFailed));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(img.width * scale);
    canvas.height = Math.ceil(img.height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error(i18n().t.editor.export.pngFailed);
    downloadBlob(blob, `${name()}.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}
