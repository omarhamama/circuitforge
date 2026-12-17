'use client';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Component, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { emptyPcbSelection, type Body3D, type Model3D, type Scene3D } from '@circuitforge/pcb-engine';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n/client';
import { litLeds } from '../editor/canvas/led-glow';
import { editor, useEditor, type View3dPreset } from '../editor/store';
import { liveViewer, setLiveViewer } from './live';
import { barrelGeometry, boardGeometry, bodyGeometry, copperGeometry, surfaceGeometry } from './meshes';
import { haloPlacement } from './halo';
import { loadModel, useModels3d, type ModelTemplate } from './models';
import { BACKGROUND, COPPER_COLOR, EDGE_COLOR, FINISHES, SUBSTRATE_COLOR, sceneOf } from './scene';
import { paintSurface } from './surface';

/** Camera pose remembered across workspace switches (per project). */
let savedPose: { projectId: string; position: THREE.Vector3; target: THREE.Vector3 } | null = null;

export default function Viewer3D() {
  const { t } = useI18n();
  const doc = useEditor((s) => s.doc);
  const scene = useMemo(() => sceneOf(doc), [doc]);
  const [webgl] = useState(hasWebGL);
  const [lost, setLost] = useState(false);
  const [generation, setGeneration] = useState(0);
  const dark = useDarkMode();
  const tip = useRef<HTMLDivElement>(null);
  const down = useRef<{ x: number; y: number } | null>(null);
  const hover = useEditor((s) => s.view3d.hover);
  const hovered = useMemo(() => (hover ? doc.pcb?.footprints.find((f) => f.id === hover) : undefined), [hover, doc]);
  const litReferences = useEditor((s) => litLeds(s).map((l) => l.footprint.reference).sort().join(' '));

  useEffect(() => () => editor.setView3d({ hover: null }), []);
  useViewerKeys();

  if (!scene) return null;
  if (!webgl) return <ViewerMessage title={t.viewer3d.unavailable} body={t.viewer3d.unavailableBody} />;

  const restart = () => {
    setLost(false);
    setGeneration((g) => g + 1);
  };

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      data-testid="viewer3d"
      data-lit-leds={litReferences}
      onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
      onPointerLeave={() => editor.setView3d({ hover: null })}
    >
      <ViewerErrorBoundary key={generation} onReset={restart} title={t.viewer3d.failed} restartLabel={t.viewer3d.restart}>
        <Canvas
          flat
          frameloop="demand"
          dpr={[1, 2]}
          gl={{ antialias: true, preserveDrawingBuffer: true }}
          camera={{ fov: 35, near: 0.1, far: 10_000, position: [0, 100, 100] }}
          onCreated={({ gl }) => {
            gl.domElement.addEventListener('webglcontextlost', (e) => {
              e.preventDefault();
              setLost(true);
            });
          }}
          onPointerMissed={(e) => {
            const d = down.current;
            if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
            editor.setPcb({ selection: emptyPcbSelection() });
          }}
          aria-label={t.viewer3d.canvasLabel}
        >
          <color attach="background" args={[dark ? BACKGROUND.dark : BACKGROUND.light]} />
          <Lighting />
          <hemisphereLight args={['#ffffff', '#30343b', 0.6]} />
          <directionalLight position={[0.6, 2, 1.2]} intensity={1.4} />
          <directionalLight position={[-0.8, -2, -0.6]} intensity={0.6} />
          <Board scene={scene} />
          <Bodies scene={scene} onTip={(x, y) => moveTip(tip.current, x, y)} downAt={down} />
          <LedHalos scene={scene} />
          <CameraRig scene={scene} />
          <Registry />
        </Canvas>
      </ViewerErrorBoundary>
      <div
        ref={tip}
        className={`pointer-events-none absolute left-0 top-0 z-10 rounded border border-border bg-panel/95 px-2 py-1 text-[11px] text-fg shadow-sm ${hovered ? '' : 'hidden'}`}
        data-testid="viewer3d-tip"
        dir="ltr"
      >
        <span className="font-semibold">{hovered?.reference}</span> <span className="text-fg-muted">{hovered?.footprint}</span>
      </div>
      {lost ? (
        <div className="absolute inset-0 grid place-items-center bg-bg/80">
          <div className="text-center">
            <p className="text-[13px]">{t.viewer3d.lost}</p>
            <Button size="sm" className="mt-2" onClick={restart}>
              <RotateCcw /> {t.viewer3d.restart}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const PRESET_KEYS: Record<string, View3dPreset> = { t: 'top', b: 'bottom', p: 'perspective', f: 'fit' };

/** T / B / P / F camera presets, Esc clears the selection, Ctrl+Z / Ctrl+Y undo and redo. */
function useViewerKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.defaultPrevented || document.querySelector('[role="dialog"][data-state="open"], [role="menu"][data-state="open"]')) return;
      const k = e.key.toLowerCase();
      if (e.metaKey || e.ctrlKey) {
        if (k === 'z') {
          if (e.shiftKey) editor.redo();
          else editor.undo();
          e.preventDefault();
        } else if (k === 'y') {
          editor.redo();
          e.preventDefault();
        }
        return;
      }
      if (e.altKey) return;
      if (PRESET_KEYS[k]) {
        editor.requestView3d(PRESET_KEYS[k]);
        e.preventDefault();
      } else if (e.key === 'Escape') {
        editor.setPcb({ selection: emptyPcbSelection() });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function moveTip(el: HTMLDivElement | null, x: number, y: number) {
  if (el) el.style.transform = `translate(${x + 14}px, ${y + 14}px)`;
}

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGLRenderingContext | null;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

function useDarkMode(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const obs = new MutationObserver(() => setDark(document.documentElement.classList.contains('dark')));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

/** Image-based lighting from a procedural room (generated locally) so metal finishes read as metal. */
function Lighting() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const env = pmrem.fromScene(room, 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = 0.55;
    invalidate();
    return () => {
      scene.environment = null;
      env.dispose();
      room.dispose();
      pmrem.dispose();
    };
  }, [gl, scene, invalidate]);
  return null;
}

// ---------------------------------------------------------------------------
// Board: laminate, copper, mask and silkscreen

function Board({ scene }: { scene: Scene3D }) {
  const visible = useEditor((s) => s.view3d.visible);
  const finish = useEditor((s) => s.view3d.finish);
  const invalidate = useThree((s) => s.invalidate);

  const geo = useMemo(
    () => ({
      board: boardGeometry(scene),
      padsTop: copperGeometry(scene, 'top', (c) => c.exposed),
      padsBottom: copperGeometry(scene, 'bottom', (c) => c.exposed),
      tentedTop: copperGeometry(scene, 'top', (c) => !c.exposed),
      tentedBottom: copperGeometry(scene, 'bottom', (c) => !c.exposed),
      barrels: barrelGeometry(scene),
      surfaceTop: surfaceGeometry(scene, 'top'),
      surfaceBottom: surfaceGeometry(scene, 'bottom'),
    }),
    [scene],
  );
  useEffect(() => () => Object.values(geo).forEach((g) => g?.dispose()), [geo]);

  const showSurface = visible.mask || visible.silk;
  const textures = useMemo(() => {
    if (!showSurface) return null;
    const make = (side: 'top' | 'bottom') => {
      const t = new THREE.CanvasTexture(paintSurface(scene, side, { mask: visible.mask, silk: visible.silk }));
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      return t;
    };
    return { top: make('top'), bottom: make('bottom') };
  }, [scene, visible.mask, visible.silk, showSurface]);
  useEffect(
    () => () => {
      textures?.top.dispose();
      textures?.bottom.dispose();
    },
    [textures],
  );

  const mats = useMemo(
    () => ({
      face: new THREE.MeshStandardMaterial({ color: SUBSTRATE_COLOR, roughness: 0.85 }),
      edge: new THREE.MeshStandardMaterial({ color: EDGE_COLOR, roughness: 0.9 }),
      copper: new THREE.MeshStandardMaterial({ color: COPPER_COLOR, roughness: 0.4, metalness: 0.5 }),
      finish: new THREE.MeshStandardMaterial({ color: FINISHES[finish].color, roughness: 0.3, metalness: 0.65, side: THREE.DoubleSide }),
    }),
    [finish],
  );
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  useEffect(() => invalidate(), [geo, textures, mats, visible, invalidate]);

  return (
    <group>
      <mesh geometry={geo.board} material={[mats.face, mats.edge]} userData={{ kind: 'board' }} />
      {visible.copper ? (
        <>
          {geo.padsTop ? <mesh geometry={geo.padsTop} material={mats.finish} userData={{ kind: 'copper' }} /> : null}
          {geo.padsBottom ? <mesh geometry={geo.padsBottom} material={mats.finish} userData={{ kind: 'copper' }} /> : null}
          {geo.tentedTop ? <mesh geometry={geo.tentedTop} material={mats.copper} userData={{ kind: 'copper' }} /> : null}
          {geo.tentedBottom ? <mesh geometry={geo.tentedBottom} material={mats.copper} userData={{ kind: 'copper' }} /> : null}
          {geo.barrels ? <mesh geometry={geo.barrels} material={mats.finish} userData={{ kind: 'copper' }} /> : null}
        </>
      ) : null}
      {textures ? (
        <>
          <mesh geometry={geo.surfaceTop} renderOrder={1} userData={{ kind: 'surface' }}>
            <meshStandardMaterial map={textures.top} transparent depthWrite={false} alphaTest={0.02} roughness={0.5} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} side={THREE.FrontSide} />
          </mesh>
          <mesh geometry={geo.surfaceBottom} renderOrder={1} userData={{ kind: 'surface' }}>
            <meshStandardMaterial map={textures.bottom} transparent depthWrite={false} alphaTest={0.02} roughness={0.5} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} side={THREE.BackSide} />
          </mesh>
        </>
      ) : null}
    </group>
  );
}

// ---------------------------------------------------------------------------
// Component bodies

/** Metal finishes used by the footprint library's body colours (tin, gold, brass, aluminium can). */
const METALLIC = new Set(['#c8c8c8', '#d4af37', '#d9c27a', '#a8a8a8']);
type BodyState = 'normal' | 'hover' | 'selected';
/** An LED the simulation lights: its colour and brightness (0.35–1, see led-glow). */
interface Lit {
  color: string;
  intensity: number;
}
const materialCache = new Map<string, THREE.MeshStandardMaterial>();

/** A lit LED's plastic glows in its colour; metal (leads, tabs) doesn't, and keeps showing hover and selection. */
function glowInto(m: THREE.MeshStandardMaterial, lit: Lit) {
  m.emissive = new THREE.Color(lit.color);
  m.emissiveIntensity = 0.5 + 0.9 * lit.intensity;
}

function bodyMaterial(color: string, state: BodyState, lit?: Lit): THREE.MeshStandardMaterial {
  const metal = METALLIC.has(color.toLowerCase());
  const glow = lit && !metal ? lit : undefined;
  const key = `${color}|${state}|${glow ? `${glow.color}:${glow.intensity}` : ''}`;
  let m = materialCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: metal ? 0.35 : 0.6, metalness: metal ? 0.7 : 0.05 });
    if (glow) glowInto(m, glow);
    else if (state === 'selected') {
      m.emissive = new THREE.Color('#f59e0b');
      m.emissiveIntensity = 0.45;
    } else if (state === 'hover') {
      m.emissive = new THREE.Color('#60a5fa');
      m.emissiveIntensity = 0.3;
    }
    materialCache.set(key, m);
  }
  return m;
}

/**
 * KiCad 3D models are coloured as their STEP files are; light, unsaturated
 * greys (tin-plated leads and tabs) are drawn as metal. A viewing choice, like
 * the surface finish.
 */
const modelMaterialCache = new Map<string, THREE.MeshStandardMaterial>();

function isMetalColor(color: string): boolean {
  const hsl = new THREE.Color(color).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  return hsl.s < 0.15 && hsl.l > 0.45 && hsl.l < 0.85;
}

function modelMaterial(color: string, state: BodyState, opacity: number, lit?: Lit): THREE.MeshStandardMaterial {
  const metal = isMetalColor(color);
  const glow = lit && !metal ? lit : undefined;
  const key = `${color}|${state}|${opacity}|${glow ? `${glow.color}:${glow.intensity}` : ''}`;
  let m = modelMaterialCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: metal ? 0.35 : 0.55, metalness: metal ? 0.7 : 0.05, transparent: opacity < 1, opacity });
    if (glow) glowInto(m, glow);
    else if (state === 'selected') {
      m.emissive = new THREE.Color('#f59e0b');
      m.emissiveIntensity = 0.45;
    } else if (state === 'hover') {
      m.emissive = new THREE.Color('#60a5fa');
      m.emissiveIntensity = 0.3;
    }
    modelMaterialCache.set(key, m);
  }
  return m;
}

function Bodies({ scene, onTip, downAt }: { scene: Scene3D; onTip: (x: number, y: number) => void; downAt: RefObject<{ x: number; y: number } | null> }) {
  const show = useEditor((s) => s.view3d.visible.components);
  const selected = useEditor((s) => s.pcb.selection.footprints);
  const hover = useEditor((s) => s.view3d.hover);
  const templates = useModels3d((s) => s.models);
  const invalidate = useThree((s) => s.invalidate);
  const lit = useLitFootprints();
  /** Per footprint: its box bodies (the fallback) and its KiCad models with their world matrices. */
  const groups = useMemo(() => {
    const by = new Map<string, { bodies: Body3D[]; models: { model: Model3D; matrix: THREE.Matrix4 }[] }>();
    const entry = (id: string) => {
      let e = by.get(id);
      if (!e) by.set(id, (e = { bodies: [], models: [] }));
      return e;
    };
    for (const b of scene.bodies) entry(b.footprintId).bodies.push(b);
    for (const m of scene.models) entry(m.footprintId).models.push({ model: m, matrix: new THREE.Matrix4().fromArray(m.matrix) });
    return [...by.entries()];
  }, [scene]);
  // Models load in the background; until one arrives (or if it never does) the box stays.
  useEffect(() => {
    for (const m of scene.models) void loadModel(m.file);
  }, [scene]);
  useEffect(() => invalidate(), [selected, hover, show, groups, templates, lit, invalidate]);
  if (!show) return null;

  return (
    <group>
      {groups.map(([id, { bodies, models }]) => {
        const state: BodyState = selected.includes(id) ? 'selected' : hover === id ? 'hover' : 'normal';
        const glow = lit.get(id);
        const ready = models.filter((m) => templates[m.model.file]);
        return (
          <group
            key={id}
            onClick={(e: ThreeEvent<MouseEvent>) => {
              e.stopPropagation();
              const d = downAt.current;
              if (d && Math.hypot(e.nativeEvent.clientX - d.x, e.nativeEvent.clientY - d.y) > 4) return;
              const current = useEditor.getState().pcb.selection.footprints;
              const footprints = e.nativeEvent.shiftKey ? (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]) : [id];
              editor.setPcb({ selection: { ...emptyPcbSelection(), footprints } });
            }}
            onPointerOver={(e: ThreeEvent<PointerEvent>) => {
              e.stopPropagation();
              editor.setView3d({ hover: id });
              onTip(e.nativeEvent.offsetX, e.nativeEvent.offsetY);
            }}
            onPointerMove={(e: ThreeEvent<PointerEvent>) => onTip(e.nativeEvent.offsetX, e.nativeEvent.offsetY)}
            onPointerOut={() => {
              if (useEditor.getState().view3d.hover === id) editor.setView3d({ hover: null });
            }}
          >
            {ready.length > 0
              ? ready.map(({ model, matrix }, i) => <ModelInstance key={`m${i}`} model={model} matrix={matrix} template={templates[model.file]!} state={state} lit={glow} />)
              : bodies.map((b, i) => (
                  <mesh
                    key={i}
                    geometry={bodyGeometry(b)}
                    material={bodyMaterial(b.color, state, b.role === 'body' ? glow : undefined)}
                    position={[b.center.x, b.center.y, b.center.z]}
                    rotation={[0, b.yaw, 0]}
                    userData={{ kind: 'body', role: b.role, footprintId: id, reference: b.reference }}
                  />
                ))}
          </group>
        );
      })}
    </group>
  );
}

/** One KiCad model on the board: its parts under the model's world matrix (KiCad's transform, see pcb-engine/models3d). */
function ModelInstance({ model, matrix, template, state, lit }: { model: Model3D; matrix: THREE.Matrix4; template: ModelTemplate; state: BodyState; lit?: Lit }) {
  return (
    <group matrix={matrix} matrixAutoUpdate={false} userData={{ kind: 'model-root', file: model.file, reference: model.reference }}>
      {template.map((part, i) => (
        <mesh
          key={i}
          geometry={part.geometry}
          matrix={part.matrix}
          matrixAutoUpdate={false}
          material={modelMaterial(part.color, state, model.opacity, lit)}
          userData={{ kind: 'model', footprintId: model.footprintId, reference: model.reference }}
        />
      ))}
    </group>
  );
}

// ---------------------------------------------------------------------------
// LEDs lit by the simulation

/** Footprints the current simulation result lights, by id. Brightness is rounded so tiny changes don't redraw. */
function useLitFootprints(): Map<string, Lit> {
  const key = useEditor((s) =>
    litLeds(s)
      .map((l) => `${l.footprint.id}|${l.glow.color}|${l.glow.intensity.toFixed(2)}`)
      .sort()
      .join(';'),
  );
  return useMemo(
    () =>
      new Map(
        key
          ? key.split(';').map((entry) => {
              const [id, color, intensity] = entry.split('|');
              return [id!, { color: color!, intensity: Number(intensity) }] as const;
            })
          : [],
      ),
    [key],
  );
}

let haloTexture: THREE.Texture | null = null;
/** Soft round light, white at the centre: tinted by each halo's colour. */
function haloMap(): THREE.Texture {
  if (!haloTexture) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    haloTexture = new THREE.CanvasTexture(c);
    haloTexture.colorSpace = THREE.SRGBColorSpace;
  }
  return haloTexture;
}

const haloMaterials = new Map<string, THREE.SpriteMaterial>();
function haloMaterial(lit: Lit): THREE.SpriteMaterial {
  const key = `${lit.color}|${lit.intensity}`;
  let m = haloMaterials.get(key);
  if (!m) {
    m = new THREE.SpriteMaterial({ map: haloMap(), color: lit.color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.45 + 0.55 * lit.intensity });
    haloMaterials.set(key, m);
  }
  return m;
}

/** A soft light over each lit LED. It ignores the pointer, so it never hides the parts around it from picking. */
function LedHalos({ scene }: { scene: Scene3D }) {
  const show = useEditor((s) => s.view3d.visible.components);
  const lit = useLitFootprints();
  const invalidate = useThree((s) => s.invalidate);
  const placements = useMemo(() => {
    const by = new Map<string, Body3D[]>();
    for (const b of scene.bodies) (by.get(b.footprintId) ?? by.set(b.footprintId, []).get(b.footprintId)!).push(b);
    return by;
  }, [scene]);
  useEffect(() => invalidate(), [lit, show, placements, invalidate]);
  if (!show || lit.size === 0) return null;
  return (
    <group>
      {[...lit.entries()].map(([id, glow]) => {
        const bodies = placements.get(id) ?? [];
        const at = haloPlacement(bodies);
        if (!at) return null;
        const size = at.size * (0.6 + 0.4 * glow.intensity);
        return (
          <sprite
            key={id}
            position={at.position}
            scale={[size, size, 1]}
            material={haloMaterial(glow)}
            renderOrder={2}
            raycast={() => null}
            userData={{ kind: 'led-glow', reference: bodies[0]?.reference }}
          />
        );
      })}
    </group>
  );
}

// ---------------------------------------------------------------------------
// Camera: orbit controls, preset views, clipping

const DURATION_MS = 420;

function boardCenter(scene: Scene3D): THREE.Vector3 {
  const b = scene.bounds;
  return new THREE.Vector3((b.min.x + b.max.x) / 2, 0, (b.min.z + b.max.z) / 2);
}

/** Camera offset from the target for a preset, in spherical coordinates around +y. */
function presetPose(scene: Scene3D, view: View3dPreset, camera: THREE.PerspectiveCamera, current: THREE.Spherical) {
  const b = scene.bounds;
  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
  const spanX = b.max.x - b.min.x;
  const spanZ = b.max.z - b.min.z;
  const tall = Math.max(Math.abs(b.max.y), Math.abs(b.min.y));
  const planDistance = Math.max(spanZ / 2 / Math.tan(vFov / 2), spanX / 2 / Math.tan(hFov / 2)) * 1.12 + tall;
  const sphere = new THREE.Vector3(spanX, b.max.y - b.min.y, spanZ).length() / 2;
  const sphereDistance = (sphere / Math.sin(Math.min(vFov, hFov) / 2)) * 1.02;
  // Straight down/up views keep a hair of polar angle so "up" on screen is −z (the board's top edge);
  // the bottom view turns half-way round so the board flips left-to-right, like turning it over.
  switch (view) {
    case 'top':
      return new THREE.Spherical(planDistance, 1e-4, 0);
    case 'bottom':
      return new THREE.Spherical(planDistance, Math.PI - 1e-4, Math.PI);
    case 'perspective':
      return new THREE.Spherical(sphereDistance, 0.95, 0.5);
    case 'fit':
      return new THREE.Spherical(sphereDistance, current.phi, current.theta);
  }
}

function CameraRig({ scene }: { scene: Scene3D }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const setThree = useThree((s) => s.set);
  const request = useEditor((s) => s.view3d.request);
  const projectId = useEditor((s) => s.projectId);
  const controls = useMemo(() => new OrbitControls(camera, gl.domElement), [camera, gl]);
  const tween = useRef<{ from: THREE.Spherical; to: THREE.Spherical; fromTarget: THREE.Vector3; toTarget: THREE.Vector3; start: number } | null>(null);
  const placed = useRef(false);
  // Requests made before this mount (e.g. on an earlier visit to the tab) are not replayed.
  const seenRequest = useRef(request.n);

  useEffect(() => {
    controls.enableDamping = true;
    controls.dampingFactor = 0.14;
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    const onChange = () => {
      const d = camera.position.distanceTo(controls.target);
      camera.near = Math.max(0.01, d * 0.01);
      camera.far = d * 20 + 1000;
      camera.updateProjectionMatrix();
      invalidate();
    };
    controls.addEventListener('change', onChange);
    setThree({ controls });
    return () => {
      controls.removeEventListener('change', onChange);
      savedPose = { projectId: useEditor.getState().projectId, position: camera.position.clone(), target: controls.target.clone() };
      controls.dispose();
    };
  }, [controls, camera, invalidate, setThree]);

  useEffect(() => {
    const b = scene.bounds;
    const size = Math.max(b.max.x - b.min.x, b.max.z - b.min.z, 1);
    controls.minDistance = Math.max(1, size * 0.05);
    controls.maxDistance = size * 25;
  }, [scene, controls]);

  const apply = (s: THREE.Spherical, target: THREE.Vector3) => {
    controls.target.copy(target);
    camera.position.copy(new THREE.Vector3().setFromSpherical(s).add(target));
    controls.update();
  };

  // First placement: the remembered pose for this project, else the perspective preset.
  useEffect(() => {
    if (placed.current) return;
    placed.current = true;
    if (savedPose && savedPose.projectId === projectId) {
      controls.target.copy(savedPose.target);
      camera.position.copy(savedPose.position);
      controls.update();
    } else {
      apply(presetPose(scene, 'perspective', camera, new THREE.Spherical()), boardCenter(scene));
    }
    invalidate();
  }, []);

  useEffect(() => {
    if (request.n === seenRequest.current) return;
    seenRequest.current = request.n;
    const current = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    const to = presetPose(scene, request.view, camera, current);
    // Shortest way round in azimuth.
    let dTheta = to.theta - current.theta;
    dTheta = Math.atan2(Math.sin(dTheta), Math.cos(dTheta));
    tween.current = { from: current, to: new THREE.Spherical(to.radius, to.phi, current.theta + dTheta), fromTarget: controls.target.clone(), toTarget: boardCenter(scene), start: performance.now() };
    invalidate();
  }, [request.n]);

  useFrame(() => {
    const tw = tween.current;
    if (tw) {
      const k = Math.min(1, (performance.now() - tw.start) / DURATION_MS);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      const s = new THREE.Spherical(
        THREE.MathUtils.lerp(tw.from.radius, tw.to.radius, e),
        THREE.MathUtils.lerp(tw.from.phi, tw.to.phi, e),
        THREE.MathUtils.lerp(tw.from.theta, tw.to.theta, e),
      );
      apply(s, new THREE.Vector3().lerpVectors(tw.fromTarget, tw.toTarget, e));
      if (k >= 1) tween.current = null;
      invalidate();
      return;
    }
    controls.update();
  });
  return null;
}

// ---------------------------------------------------------------------------
// Registry and dev-only test hook

function Registry() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const invalidate = useThree((s) => s.invalidate);
  const controls = useThree((s) => s.controls) as OrbitControls | null;
  useEffect(() => {
    setLiveViewer({ gl, scene, camera, controls, invalidate });
    const w = window as unknown as { __CF_3D__?: unknown };
    const api = process.env.NODE_ENV === 'production' ? null : testHook(gl, scene, camera);
    if (api) w.__CF_3D__ = api;
    return () => {
      if (liveViewer()?.gl === gl) setLiveViewer(null);
      if (api && w.__CF_3D__ === api) delete w.__CF_3D__;
    };
  }, [gl, scene, camera, controls, invalidate]);
  return null;
}

/** Read-only hook for end-to-end tests (never in production builds). */
function testHook(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  return {
    camera: () => ({ position: camera.position.toArray(), target: liveViewer()?.controls?.target.toArray() ?? null }),
    meshes: () => {
      const out: Record<string, number> = {};
      scene.traverse((o) => {
        const kind = (o as THREE.Mesh).isMesh ? ((o.userData.kind as string) ?? 'other') : null;
        if (kind) out[kind] = (out[kind] ?? 0) + 1;
      });
      return out;
    },
    /** Box-body (and lead) meshes and KiCad model meshes drawn, by reference. */
    parts: () => {
      const out: Record<string, { body: number; model: number }> = {};
      scene.traverse((o) => {
        const kind = o.userData.kind as string;
        if ((o as THREE.Mesh).isMesh && (kind === 'body' || kind === 'model')) (out[o.userData.reference as string] ??= { body: 0, model: 0 })[kind]++;
      });
      return out;
    },
    /** References of the LEDs drawn lit (a halo over each). */
    glows: () => {
      const out: string[] = [];
      scene.traverse((o) => {
        if (o.userData.kind === 'led-glow') out.push(o.userData.reference as string);
      });
      return out.sort();
    },
    /** KiCad model files drawn, by reference. */
    models: () => {
      const out: Record<string, string[]> = {};
      scene.traverse((o) => {
        if (o.userData.kind === 'model-root') (out[o.userData.reference as string] ??= []).push(o.userData.file as string);
      });
      return out;
    },
    /** Page coordinates of a footprint's bodies or model (bounding-box centre), or null when none are drawn. */
    project: (reference: string) => {
      const box = new THREE.Box3();
      scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && ((o.userData.kind === 'body' && o.userData.role === 'body') || o.userData.kind === 'model') && o.userData.reference === reference) box.expandByObject(o);
      });
      if (box.isEmpty()) return null;
      const p = box.getCenter(new THREE.Vector3()).project(camera);
      const rect = gl.domElement.getBoundingClientRect();
      return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
    },
  };
}

// ---------------------------------------------------------------------------
// Errors

class ViewerErrorBoundary extends Component<{ children: ReactNode; onReset: () => void; title: string; restartLabel: string }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (this.state.error) {
      return <ViewerMessage title={this.props.title} body={this.state.error.message} action={{ label: this.props.restartLabel, run: this.props.onReset }} />;
    }
    return this.props.children;
  }
}

function ViewerMessage({ title, body, action }: { title: string; body: string; action?: { label: string; run: () => void } }) {
  return (
    <div className="grid h-full place-items-center p-6" data-testid="viewer3d-error">
      <div className="max-w-sm text-center">
        <AlertTriangle className="mx-auto size-6 text-warning" />
        <p className="mt-2 text-[13px] font-medium">{title}</p>
        <p className="mt-1 text-xs text-fg-muted">{body}</p>
        {action ? (
          <Button size="sm" className="mt-3" onClick={action.run}>
            <RotateCcw /> {action.label}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
