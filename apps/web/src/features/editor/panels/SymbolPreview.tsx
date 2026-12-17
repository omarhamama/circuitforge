'use client';
import { useMemo } from 'react';
import { defaultProperties, displayValue, type ComponentDefinition } from '@circuitforge/component-library';
import { computePinPositions, symbolLocalBounds, expandRect } from '@circuitforge/schematic-engine';
import { symbolShapes } from '../render/shapes';

/** Inline SVG of a symbol, drawn with the same shapes as the canvas. */
export function SymbolPreview({ def, size = 36 }: { def: ComponentDefinition; size?: number }) {
  const { shapes, box } = useMemo(() => {
    const base = { id: 'preview', reference: def.referencePrefix, type: def.id, position: { x: 0, y: 0 }, rotation: 0 as const, mirror: false, properties: defaultProperties(def) };
    const inst = { ...base, value: displayValue(def, base.properties), pins: computePinPositions(def, base) };
    return { shapes: symbolShapes(def, inst), box: expandRect(symbolLocalBounds(def), 3) };
  }, [def]);
  return (
    <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} width={size} height={size} className="shrink-0 text-fg-muted" aria-hidden>
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        {shapes.map((s, i) => {
          switch (s.type) {
            case 'polyline': {
              const pts = s.points.map((p) => `${p.x},${p.y}`).join(' ');
              const fill = s.fill === 'stroke' ? 'currentColor' : 'none';
              return s.closed ? <polygon key={i} points={pts} fill={fill} strokeWidth={s.width * 1.2} /> : <polyline key={i} points={pts} fill={fill} strokeWidth={s.width * 1.2} />;
            }
            case 'circle':
              return <circle key={i} cx={s.cx} cy={s.cy} r={s.r} strokeWidth={1.8} />;
            case 'arc': {
              const rad = (d: number) => (d * Math.PI) / 180;
              const x0 = s.cx + s.r * Math.cos(rad(s.start));
              const y0 = s.cy + s.r * Math.sin(rad(s.start));
              const x1 = s.cx + s.r * Math.cos(rad(s.end));
              const y1 = s.cy + s.r * Math.sin(rad(s.end));
              const large = (((s.end - s.start) % 360) + 360) % 360 > 180 ? 1 : 0;
              return <path key={i} d={`M${x0} ${y0} A${s.r} ${s.r} 0 ${large} 1 ${x1} ${y1}`} strokeWidth={1.8} />;
            }
            case 'text':
              return (
                <text key={i} x={s.x} y={s.y} fontSize={s.size} textAnchor="middle" dominantBaseline="central" fill="currentColor" stroke="none">
                  {s.text}
                </text>
              );
          }
        })}
      </g>
    </svg>
  );
}
