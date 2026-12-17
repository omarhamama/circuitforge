import { readFile } from 'node:fs/promises';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { clickWorld, editorState, register, testCredentials } from './helpers';

async function createFromTemplate(page: Page, template: RegExp) {
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByRole('button', { name: template }).click();
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/projects\//);
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();
}

interface Hook3d {
  camera(): { position: number[]; target: number[] | null };
  meshes(): Record<string, number>;
  models(): Record<string, string[]>;
  parts(): Record<string, { body: number; model: number }>;
  project(reference: string): { x: number; y: number } | null;
  glows(): string[];
}
const hook = <T>(page: Page, fn: string) => page.evaluate((src) => new Function('h', `return (${src})`)((window as unknown as { __CF_3D__?: Hook3d }).__CF_3D__) as T, fn);
const meshes = (page: Page) => hook<Record<string, number> | null>(page, 'h ? h.meshes() : null');
/** KiCad model files drawn, by reference (null until the viewer is up). */
const models = (page: Page) => hook<Record<string, string[]> | null>(page, 'h ? h.models() : null');
/** Component meshes drawn: box bodies and leads, or KiCad models. */
const parts = async (page: Page) => {
  const m = (await meshes(page)) ?? {};
  return (m.body ?? 0) + (m.model ?? 0);
};
const modelsInstalled = async (request: APIRequestContext) => (await request.get('/kicad-models3d/10.0.7/index.json')).status() === 200;
/** KiCad models Example E's built-in footprints use (their KiCad twins'). */
const EXAMPLE_E_MODELS = {
  J1: ['Connector_PinHeader_2.54mm.3dshapes/PinHeader_1x02_P2.54mm_Vertical'],
  R1: ['Resistor_SMD.3dshapes/R_0805_2012Metric'],
  D1: ['LED_SMD.3dshapes/LED_0805_2012Metric'],
};

/** Camera offset from its target in spherical terms: polar angle from +y, and radius. */
async function cameraAngles(page: Page) {
  const c = await hook<{ position: number[]; target: number[] | null }>(page, 'h.camera()');
  const o = c.position.map((p, i) => p - c.target![i]!);
  const r = Math.hypot(...o);
  return { phi: Math.acos(o[1]! / r), horizontal: Math.hypot(o[0]!, o[2]!) / r, target: c.target! };
}

/** Fraction of rendered pixels whose dominant channel is `channel` by a clear margin. */
async function dominantShare(page: Page, channel: 'r' | 'g' | 'b') {
  return page.evaluate(async (ch) => {
    const src = document.querySelector<HTMLCanvasElement>('[data-testid="viewer3d"] canvas')!;
    const img = new Image();
    img.src = src.toDataURL('image/png');
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let hits = 0;
    for (let i = 0; i < d.length; i += 4) {
      const px = { r: d[i]!, g: d[i + 1]!, b: d[i + 2]! };
      const others = (['r', 'g', 'b'] as const).filter((k) => k !== ch).map((k) => px[k]);
      if (px[ch] > Math.max(...others) + 25) hits++;
    }
    return hits / (d.length / 4);
  }, channel);
}

test('Example E in 3D: real board geometry, preset views, picking, mask colour persists, PNG screenshot', async ({ page, request }) => {
  await register(page, testCredentials('3d'));
  await createFromTemplate(page, /Example E — LED PCB/);
  await page.getByTestId('workspace-3d').click();
  await expect(page.getByTestId('viewer3d')).toBeVisible();
  await expect(page.getByTestId('viewer3d-error')).toHaveCount(0);

  // Board, copper (pads both sides, tracks, plated barrels), mask/silk planes and component bodies —
  // KiCad's models when the KiCad 3D library is installed, else box bodies and leads.
  await expect.poll(() => meshes(page)).toMatchObject({ board: 1, surface: 2, copper: 4 });
  if (await modelsInstalled(request)) await expect.poll(() => models(page)).toEqual(EXAMPLE_E_MODELS);
  else expect((await meshes(page))!.body).toBeGreaterThan(6);
  await expect(page.getByTestId('view3d-size')).toHaveText('30 × 20 mm');

  // Green solder mask dominates the render.
  await page.getByTestId('view3d-top').click();
  await expect.poll(async () => (await cameraAngles(page)).phi, { timeout: 5000 }).toBeLessThan(0.01);
  expect((await cameraAngles(page)).target.map((v) => Math.round(v))).toEqual([15, 0, 10]);
  await expect.poll(() => dominantShare(page, 'g')).toBeGreaterThan(0.25);

  // Bottom view looks straight up at the solder side.
  await page.getByTestId('view3d-bottom').click();
  await expect.poll(async () => (await cameraAngles(page)).phi, { timeout: 5000 }).toBeGreaterThan(Math.PI - 0.01);
  // Leaving the tab and coming back keeps the camera where it was.
  await page.getByTestId('workspace-pcb').click();
  await expect.poll(() => meshes(page)).toBeNull();
  await page.getByTestId('workspace-3d').click();
  await expect.poll(() => meshes(page)).toMatchObject({ board: 1 });
  expect((await cameraAngles(page)).phi).toBeGreaterThan(Math.PI - 0.01);
  await page.keyboard.press('p');
  await expect.poll(async () => (await cameraAngles(page)).horizontal, { timeout: 5000 }).toBeGreaterThan(0.5);

  // Click R1's body in the top view: it becomes the PCB selection (properties show it).
  await page.getByTestId('view3d-top').click();
  await expect.poll(async () => (await cameraAngles(page)).phi, { timeout: 5000 }).toBeLessThan(0.01);
  const r1 = await hook<{ x: number; y: number } | null>(page, `h.project('R1')`);
  expect(r1).not.toBeNull();
  await page.mouse.click(r1!.x, r1!.y);
  await expect(page.getByTestId('view3d-selection')).toHaveText('Selected: R1');
  const selected = await editorState<string[]>(page, `s.pcb.selection.footprints.map((id) => s.doc.pcb.footprints.find((f) => f.id === id).reference)`);
  expect(selected).toEqual(['R1']);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('view3d-selection')).toHaveText('3 components');

  // Hiding components removes the bodies; showing them restores them.
  const drawn = await parts(page);
  await page.getByTestId('view3d-show-components').click();
  await expect.poll(() => parts(page)).toBe(0);
  await page.getByTestId('view3d-show-components').click();
  await expect.poll(() => parts(page)).toBe(drawn);

  // Blue mask: saved with the board, rendered blue after a reload.
  await page.getByTestId('mask-blue').click();
  expect(await editorState<string>(page, 's.doc.pcb.board.maskColor')).toBe('blue');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByTestId('workspace-3d').click();
  await expect(page.getByTestId('mask-blue')).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => meshes(page)).toMatchObject({ board: 1 });
  await page.getByTestId('view3d-top').click();
  await expect.poll(async () => (await cameraAngles(page)).phi, { timeout: 5000 }).toBeLessThan(0.01);
  await expect.poll(() => dominantShare(page, 'b')).toBeGreaterThan(0.25);
  expect(await dominantShare(page, 'g')).toBeLessThan(0.05);

  // Screenshot export: a real PNG of the view.
  const download = page.waitForEvent('download');
  await page.getByTestId('view3d-screenshot').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('example-e-led-pcb-3d.png');
  const png = await readFile((await file.path())!);
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(png.length).toBeGreaterThan(10_000);
});

test('3D tab on a project without a board offers to create one from the schematic; without the KiCad 3D library parts are boxes', async ({ page }) => {
  await register(page, testCredentials('3d-empty'));
  // As if `pnpm models3d:kicad` had never run, whether or not it has here.
  const requested: string[] = [];
  await page.route('**/kicad-models3d/**', (route) => {
    requested.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 404, body: 'not found' });
  });
  await createFromTemplate(page, /LED with current-limiting resistor/);
  await page.getByTestId('workspace-3d').click();
  await page.getByTestId('pcb-create').click();
  await expect(page.getByTestId('viewer3d')).toBeVisible();
  await expect.poll(() => meshes(page)).toMatchObject({ board: 1, surface: 2 });
  // Only the physical parts get footprints (and bodies): D1 and R1.
  for (const ref of ['D1', 'R1']) expect(await hook(page, `h.project('${ref}')`)).not.toBeNull();
  expect(await hook(page, `h.project('V1')`)).toBeNull();
  await expect(page.getByTestId('view3d-models')).toHaveText('Not installed: parts are drawn as boxes');
  expect(await models(page)).toEqual({});
  // Nothing but the index was asked for.
  expect([...new Set(requested)]).toEqual(['/kicad-models3d/10.0.7/index.json']);
});

test('KiCad 3D models: the parts of Example E and a KiCad SOIC-8 show their real models; one that fails keeps its box', async ({ page, request }) => {
  test.skip(!(await modelsInstalled(request)), 'KiCad 3D models not installed (pnpm models3d:kicad)');
  test.skip((await request.get('/kicad-footprints/10.0.7/index.json')).status() !== 200, 'KiCad footprints not installed (pnpm footprints:kicad)');
  await register(page, testCredentials('3d-models'));
  // The LED's model fails to download: D1 keeps its box, the others show their models.
  await page.route('**/kicad-models3d/10.0.7/LED_SMD.3dshapes/**', (route) => route.fulfill({ status: 500, body: 'unavailable' }));
  await createFromTemplate(page, /Example E — LED PCB/);
  await page.getByTestId('workspace-3d').click();
  await expect.poll(() => models(page)).toEqual({ J1: EXAMPLE_E_MODELS.J1, R1: EXAMPLE_E_MODELS.R1 });
  await expect(page.getByTestId('view3d-models')).toHaveText('2 of 3 parts');
  await expect(page.getByText('Models from the KiCad 3D library (CC-BY-SA 4.0)')).toBeVisible();
  // Only D1 keeps its box; J1's model includes its pins, so its box leads are gone too.
  const drawn = await hook<Record<string, { body: number; model: number }>>(page, 'h.parts()');
  expect(drawn.J1!.body).toBe(0);
  expect(drawn.R1!.body).toBe(0);
  expect(drawn.J1!.model).toBeGreaterThan(0);
  expect(drawn.R1!.model).toBeGreaterThan(0);
  expect(drawn.D1).toMatchObject({ model: 0 });
  expect(drawn.D1!.body).toBeGreaterThan(0);
  // A model picks like a box: click R1's.
  await page.getByTestId('view3d-top').click();
  await expect.poll(async () => (await cameraAngles(page)).phi, { timeout: 5000 }).toBeLessThan(0.01);
  const r1 = (await hook<{ x: number; y: number } | null>(page, `h.project('R1')`))!;
  await page.mouse.click(r1.x, r1.y);
  await expect(page.getByTestId('view3d-selection')).toHaveText('Selected: R1');
  await page.unroute('**/kicad-models3d/10.0.7/LED_SMD.3dshapes/**');

  // A KiCad SOIC-8 on an op-amp.
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();
  await page.locator('#library-search').fill('opamp');
  await page.getByTestId('library-item-opamp').click();
  const box = (await page.getByTestId('schematic-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press('Escape');
  await expect.poll(() => editorState<string[]>(page, 's.doc.schematic.sheets[0].components.map(c => c.reference)')).toEqual(['U1']);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.getByTestId('browse-footprints').click();
  await page.getByTestId('kicad-search').fill('SOIC-8_3.9x4.9mm_P1.27mm');
  await page.getByTestId('kicad-result').filter({ hasText: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm' }).first().click();
  await page.getByTestId('kicad-use').click();
  await expect.poll(() => editorState<string>(page, 's.doc.schematic.sheets[0].components[0].properties.footprint')).toBe('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm');
  await page.getByTestId('workspace-3d').click();
  await page.getByTestId('pcb-create').click();
  await expect.poll(() => models(page)).toEqual({ U1: ['Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm'] });
  await expect(page.getByTestId('view3d-models')).toHaveText('1 of 1 part');
  expect(await hook(page, 'h.parts()')).toMatchObject({ U1: { body: 0 } });
});

test('LEDs light up in 3D from the simulation, and go dark when the circuit changes', async ({ page }) => {
  await register(page, testCredentials('3d-led'));
  await createFromTemplate(page, /LED with current-limiting resistor/);
  await page.getByTestId('sim-run').click();
  await expect(page.getByTestId('sim-status')).toHaveAttribute('data-phase', 'succeeded');
  await page.getByTestId('workspace-pcb').click();
  await page.getByTestId('pcb-create').click();
  await page.getByTestId('workspace-3d').click();

  // Lit from the same result as the schematic and the board: a halo over D1, its current in the sidebar.
  const viewer = page.getByTestId('viewer3d');
  await expect(viewer).toHaveAttribute('data-lit-leds', 'D1');
  await expect.poll(() => hook<string[] | null>(page, 'h ? h.glows() : null')).toEqual(['D1']);
  await expect(page.getByTestId('view3d-lit')).toHaveText(/^D1 \d+(\.\d+)? mA$/);

  // A circuit change makes the result stale: dark until the next run.
  await page.getByTestId('workspace-schematic').click();
  const r1 = await editorState<{ x: number; y: number }>(page, 's.doc.schematic.sheets[0].components.find(c => c.reference === "R1").position');
  await clickWorld(page, r1.x, r1.y);
  await page.getByLabel('Resistance').fill('1k');
  await page.getByLabel('Resistance').press('Enter');
  await expect.poll(() => editorState<boolean>(page, 's.sim.stale')).toBe(true);
  await page.getByTestId('workspace-3d').click();
  await expect(viewer).toHaveAttribute('data-lit-leds', '');
  await expect.poll(() => hook<string[] | null>(page, 'h ? h.glows() : null')).toEqual([]);
  await expect(page.getByTestId('view3d-lit')).toBeHidden();
});

