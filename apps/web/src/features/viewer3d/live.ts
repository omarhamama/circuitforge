import type * as THREE from 'three';
import { i18n } from '@/i18n/client';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/** The mounted 3D view, for the screenshot command and the dev-only test hook. */
export interface LiveViewer {
  gl: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls | null;
  invalidate: () => void;
}

let live: LiveViewer | null = null;

export const setLiveViewer = (v: LiveViewer | null) => {
  live = v;
};
export const liveViewer = () => live;

/** Render the current view and encode it as PNG (the canvas keeps its drawing buffer for this). */
export async function capture3d(): Promise<Blob> {
  const v = live;
  if (!v) throw new Error(i18n().t.viewer3d.notOpen);
  v.gl.render(v.scene, v.camera);
  return new Promise((resolve, reject) => v.gl.domElement.toBlob((b) => (b ? resolve(b) : reject(new Error(i18n().t.viewer3d.encodeFailed))), 'image/png'));
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
