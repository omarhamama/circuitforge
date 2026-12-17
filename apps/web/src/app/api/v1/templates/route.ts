import { EXAMPLES } from '@circuitforge/schematic-engine';
import { PCB_EXAMPLES } from '@circuitforge/pcb-engine';
import { json, route } from '@/server/http';

export const GET = route(async () =>
  json({
    templates: [
      { id: 'blank', name: 'Blank project', description: 'An empty schematic sheet.', expected: '' },
      ...[...EXAMPLES, ...PCB_EXAMPLES].map((e) => ({ id: e.id, name: e.name, description: e.description, expected: e.expected })),
    ],
  }),
);
