'use client';
import { library, type ComponentDefinition } from '@circuitforge/component-library';
import type { ComponentInstance, FirmwareProject, ProjectDocument } from '@circuitforge/core-model';

/** Microcontroller parts in the schematic, in sheet order. */
export function mcuParts(doc: ProjectDocument): { component: ComponentInstance; def: ComponentDefinition }[] {
  const out: { component: ComponentInstance; def: ComponentDefinition }[] = [];
  for (const sheet of doc.schematic.sheets) {
    for (const component of sheet.components) {
      const def = library.get(component.type);
      if (def?.mcu) out.push({ component, def });
    }
  }
  return out;
}

export function firmwareOf(doc: ProjectDocument, componentId: string | null): FirmwareProject | undefined {
  return componentId ? doc.firmware.find((f) => f.componentId === componentId) : undefined;
}

/** Identity of a firmware's sources: a build is current when its key matches. */
export function sourcesKey(fw: FirmwareProject): string {
  return JSON.stringify([fw.target, fw.language, fw.mainFile, fw.files.map((f) => [f.name, f.content])]);
}

/** Monaco language id for a source file. */
export function editorLanguage(name: string, language: FirmwareProject['language']): string {
  const ext = name.slice(name.lastIndexOf('.') + 1);
  if (ext === 'c') return 'c';
  if (ext === 'h') return language === 'avr-c' ? 'c' : 'cpp';
  if (ext === 'S') return 'plaintext';
  return 'cpp';
}

export const SERIAL_LIMIT = 64 * 1024;

/** Line ending appended to text sent from the serial monitor. */
export const LINE_ENDINGS = { none: '', nl: '\n', cr: '\r', crnl: '\r\n' } as const;

export const NEW_FILE_TEMPLATES: Record<string, (name: string) => string> = {
  h: (name) => {
    const guard = name.replace(/[^A-Za-z0-9]/g, '_').toUpperCase();
    return `#ifndef ${guard}\n#define ${guard}\n\n#endif\n`;
  },
  c: () => '#include <avr/io.h>\n',
  cpp: () => '#include <Arduino.h>\n',
  ino: () => '',
};
