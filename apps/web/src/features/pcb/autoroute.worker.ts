import type { CopperLayer, PcbDocument } from '@circuitforge/core-model';
import { autoroutePcb, getFootprint, registerFootprints, type AutorouteReport, type FootprintDef } from '@circuitforge/pcb-engine';

/** Runs the autorouter off the main thread; progress is posted at most ~10 times a second. */

export type AutorouteRequest = {
  type: 'route';
  id: number;
  pcb: PcbDocument;
  /** "componentId|pad" → net, from the schematic netlist. */
  padNets: [string, string][];
  /** Footprints the board uses that the worker can't know: loaded from the KiCad library. */
  footprints: FootprintDef[];
  options: { nets?: string[]; layers?: CopperLayer[]; allowVias?: boolean; passes?: number };
};

export type AutorouteMessage =
  | { type: 'progress'; id: number; pass: number; passes: number; done: number; total: number }
  | { type: 'done'; id: number; pcb: PcbDocument; report: AutorouteReport }
  | { type: 'error'; id: number; message: string };

const scope = self as unknown as { postMessage(m: AutorouteMessage): void; onmessage: ((e: MessageEvent<AutorouteRequest>) => void) | null };

scope.onmessage = (e) => {
  const msg = e.data;
  if (msg.type !== 'route') return;
  try {
    registerFootprints(msg.footprints);
    const nets = new Map(msg.padNets);
    let last = 0;
    const { pcb, report } = autoroutePcb(msg.pcb, getFootprint, (componentId, pad) => nets.get(`${componentId}|${pad}`) ?? '', {
      ...msg.options,
      onProgress: (p) => {
        const now = performance.now();
        if (now - last < 100 && p.done < p.total) return;
        last = now;
        scope.postMessage({ type: 'progress', id: msg.id, ...p });
      },
    });
    scope.postMessage({ type: 'done', id: msg.id, pcb, report });
  } catch (err) {
    scope.postMessage({ type: 'error', id: msg.id, message: (err as Error).message });
  }
};
