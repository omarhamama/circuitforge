import { expect, test, type Page } from '@playwright/test';
import { clickBoard, clickWorld, editorState, register, testCredentials } from './helpers';

async function createFromTemplate(page: Page, template: RegExp) {
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByRole('button', { name: template }).click();
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/projects\//);
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();
}

const unrouted = (page: Page) => editorState<number>(page, `(() => { const t = document.querySelector('[data-testid="pcb-unrouted"]'); return t ? parseInt(t.textContent) : -1; })()`);

/** Pad centre (nm) from the board model the editor renders. */
async function padCenter(page: Page, ref: string, pad: string) {
  return page.evaluate(
    ([r, n]) => {
      const canvas = document.querySelector('canvas[aria-label="PCB canvas"]');
      void canvas;
      const s = (window as unknown as { __CF_EDITOR__: { getState(): { doc: unknown } }; __CF_PCB__: { padCenter(doc: unknown, r: string, n: string): { x: number; y: number } } });
      return s.__CF_PCB__.padCenter(s.__CF_EDITOR__.getState().doc, r!, n!);
    },
    [ref, pad],
  );
}

test('Example E: the routed LED board passes DRC', async ({ page }) => {
  await register(page, testCredentials('pcb'));
  await createFromTemplate(page, /Example E — LED PCB/);
  await page.getByTestId('workspace-pcb').click();
  await expect(page.getByTestId('pcb-canvas')).toBeVisible();
  await expect.poll(() => unrouted(page)).toBe(0);
  await page.getByTestId('pcb-drc').click();
  await expect(page.getByTestId('drc-clean')).toBeVisible();
  await expect(page.getByTestId('drc-status')).toHaveText('DRC clean');
});

test('route a connection by clicking pads, and it survives a reload', async ({ page }) => {
  await register(page, testCredentials('route'));
  await createFromTemplate(page, /Example E — LED PCB/);
  await page.getByTestId('workspace-pcb').click();
  await expect(page.getByTestId('pcb-canvas')).toBeVisible();

  // Delete the R1 → D1 route (a horizontal and a vertical segment): click one, shift-click the other.
  const r2 = await padCenter(page, 'R1', '2');
  const anode = await padCenter(page, 'D1', '2');
  await clickBoard(page, (r2.x + anode.x) / 2, r2.y);
  await page.keyboard.down('Shift');
  await clickBoard(page, anode.x, (r2.y + anode.y) / 2);
  await page.keyboard.up('Shift');
  expect(await editorState<number>(page, 's.pcb.selection.tracks.length')).toBe(2);
  await page.keyboard.press('Delete');
  await expect.poll(() => unrouted(page)).toBe(1);

  // Route it again: X, click R1 pad 2, click the LED anode pad (same net → finishes).
  await page.keyboard.press('x');
  await clickBoard(page, r2.x, r2.y);
  await clickBoard(page, anode.x, anode.y);
  await expect.poll(() => unrouted(page)).toBe(0);
  expect(await editorState<string | null>(page, 's.pcb.route')).toBeNull();

  await page.getByTestId('pcb-drc').click();
  expect(await editorState<string[]>(page, 's.pcb.drc.violations.map(v => v.code + ": " + v.message)')).toEqual([]);
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');
  await page.reload();
  await page.getByTestId('workspace-pcb').click();
  await expect.poll(() => unrouted(page)).toBe(0);
  expect(await editorState<number>(page, 's.doc.pcb.tracks.length')).toBeGreaterThanOrEqual(3);
});

test('create a board from a schematic: only physical parts get footprints', async ({ page }) => {
  await register(page, testCredentials('board'));
  await createFromTemplate(page, /LED with current-limiting resistor/);
  await page.getByTestId('workspace-pcb').click();
  await page.getByTestId('pcb-create').click();
  await expect(page.getByTestId('pcb-canvas')).toBeVisible();
  expect(await editorState<string[]>(page, 's.doc.pcb.footprints.map(f => f.reference).sort()')).toEqual(['D1', 'R1']);
  await expect.poll(() => unrouted(page)).toBe(1);
});

test('autoroute a board created from a schematic: DRC clean, one undo step, saved', async ({ page }) => {
  await register(page, testCredentials('autoroute'));
  await createFromTemplate(page, /Example D — AND gate truth table/);
  await page.getByTestId('workspace-pcb').click();
  await page.getByTestId('pcb-create').click();
  await expect(page.getByTestId('pcb-canvas')).toBeVisible();
  await expect.poll(() => unrouted(page)).toBeGreaterThan(0);
  const before = await unrouted(page);

  await page.getByTestId('pcb-autoroute').click();
  await expect(page.getByTestId('autoroute-summary')).toHaveText(`Routed ${before} of ${before} connections`, { timeout: 60_000 });
  await expect.poll(() => unrouted(page)).toBe(0);
  await expect(page.getByTestId('autoroute-drc')).toHaveText('DRC: no clearance or other errors');
  await expect(page.getByTestId('drc-status')).toHaveText('DRC clean');
  const tracks = await editorState<number>(page, 's.doc.pcb.tracks.length');
  expect(tracks).toBeGreaterThan(0);
  expect(await editorState<number>(page, 's.pcb.selection.tracks.length')).toBe(tracks); // the new copper is selected

  // Undo removes everything the router added in one step.
  await page.getByTestId('autoroute-undo').click();
  await expect.poll(() => unrouted(page)).toBe(before);
  expect(await editorState<number>(page, 's.doc.pcb.tracks.length + s.doc.pcb.vias.length')).toBe(0);
  await expect(page.getByTestId('autoroute-status')).toBeHidden();

  // Top layer only: no vias, nothing on B.Cu.
  await page.getByTestId('pcb-autoroute-options').click();
  await page.getByRole('menuitem', { name: 'Top layer only, no vias' }).click();
  await expect(page.getByTestId('autoroute-summary')).toBeVisible({ timeout: 60_000 });
  const layers = await editorState<string[]>(page, '[...new Set(s.doc.pcb.tracks.map(t => t.layer))]');
  expect(layers).toEqual(['F.Cu']);
  expect(await editorState<number>(page, 's.doc.pcb.vias.length')).toBe(0);
  expect(await editorState<string[]>(page, 's.pcb.drc.violations.filter(v => v.severity === "error" && v.code !== "UNROUTED").map(v => v.code + ": " + v.message)')).toEqual([]);

  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');
  await page.reload();
  await page.getByTestId('workspace-pcb').click();
  await expect.poll(() => editorState<number>(page, 's.doc.pcb?.tracks.length ?? 0')).toBeGreaterThan(0);
});

test('parts off the board are listed; a source gets a connector that lands inside the board', async ({ page }) => {
  await register(page, testCredentials('offboard'));
  await createFromTemplate(page, /LED with current-limiting resistor/);
  await page.getByTestId('workspace-pcb').click();
  await page.getByTestId('pcb-create').click();
  await expect(page.getByTestId('pcb-canvas')).toBeVisible();
  // The new footprints are selected so they're easy to find.
  expect(await editorState<number>(page, 's.pcb.selection.footprints.length')).toBe(2);

  // V1 is an ideal source: listed as off the board, with a connector on offer.
  const v1 = page.getByTestId('off-board-V1');
  await expect(v1).toContainText('Simulation source');
  await v1.getByRole('button', { name: 'Add a connector' }).click();
  await expect(page.getByTestId('off-board-V1')).toBeHidden();
  expect(await editorState<string[]>(page, 's.doc.pcb.footprints.map(f => f.reference + ":" + f.footprint).sort()')).toEqual(['D1:LED_D5.0mm', 'R1:R_0805_2012Metric', 'V1:TerminalBlock_1x02_P5.08mm']);
  expect(await editorState<string[]>(page, 's.pcb.syncReport.outside')).toEqual([]);
  // It went into free space on the board, and it's the selection now.
  const inside = await editorState<boolean>(
    page,
    `(() => { const b = s.doc.pcb.board.outline; const v = s.doc.pcb.footprints.find(f => f.reference === 'V1').position; return v.x > Math.min(...b.map(p => p.x)) && v.x < Math.max(...b.map(p => p.x)) && v.y > Math.min(...b.map(p => p.y)) && v.y < Math.max(...b.map(p => p.y)); })()`,
  );
  expect(inside).toBe(true);
  expect(await editorState<number>(page, 's.pcb.selection.footprints.length')).toBe(1);
  await expect.poll(() => unrouted(page)).toBe(3);
  // One undo removes it again.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await expect(page.getByTestId('off-board-V1')).toBeVisible();
});

test('a part uses a footprint from the KiCad library: browsed, previewed, placed, DRC and 3D', async ({ page, request }) => {
  test.skip((await request.get('/kicad-footprints/10.0.7/index.json')).status() !== 200, 'KiCad footprints not installed (pnpm footprints:kicad)');
  await register(page, testCredentials('kicad'));
  await createFromTemplate(page, /LED with current-limiting resistor/);
  // Select R1 and open the footprint browser.
  const r1 = await editorState<{ x: number; y: number }>(page, 's.doc.schematic.sheets[0].components.find(c => c.reference === "R1").position');
  await clickWorld(page, r1.x, r1.y);
  await page.getByTestId('browse-footprints').click();
  await page.getByTestId('kicad-search').fill('R_1206_3216Metric');
  await page.getByTestId('kicad-result').filter({ hasText: 'Resistor_SMD:R_1206_3216Metric' }).first().click();
  await expect(page.getByTestId('kicad-preview').locator('svg rect').first()).toBeVisible();
  await page.getByTestId('kicad-use').click();
  await expect.poll(() => editorState<string>(page, 's.doc.schematic.sheets[0].components.find(c => c.reference === "R1").properties.footprint')).toBe('Resistor_SMD:R_1206_3216Metric');
  // A 3-pad package doesn't fit a resistor: it isn't offered while "fits" is on.
  await page.getByTestId('browse-footprints').click();
  await page.getByTestId('kicad-search').fill('SOT-23');
  await expect(page.getByTestId('kicad-result')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByTestId('workspace-pcb').click();
  await page.getByTestId('pcb-create').click();
  await expect.poll(() => editorState<string[]>(page, 's.doc.pcb.footprints.map(f => f.reference + ":" + f.footprint).sort()')).toEqual(['D1:LED_D5.0mm', 'R1:Resistor_SMD:R_1206_3216Metric']);
  await expect.poll(() => unrouted(page)).toBe(1);
  await page.getByTestId('pcb-autoroute').click();
  await expect(page.getByTestId('autoroute-drc')).toHaveText('DRC: no clearance or other errors', { timeout: 60_000 });
  await expect(page.getByTestId('drc-status')).toHaveText('DRC clean');
  // The placed footprint says where it came from, under which license.
  await page.getByRole('button', { name: 'R1 Resistor_SMD:R_1206_3216Metric' }).click();
  await expect(page.getByTestId('footprint-source')).toContainText('KiCad footprint library 10.0.7 (Resistor_SMD), CC-BY-SA 4.0');
  // And it has a body in 3D.
  await page.getByTestId('workspace-3d').click();
  await expect(page.getByText('R_1206_3216Metric').first()).toBeVisible();
});

test('LEDs light up on the board from the simulation, until the circuit changes', async ({ page }) => {
  await register(page, testCredentials('pcb-led'));
  await createFromTemplate(page, /LED with current-limiting resistor/);
  await page.getByTestId('sim-run').click();
  await expect(page.getByTestId('sim-status')).toHaveAttribute('data-phase', 'succeeded');

  // Creating the board doesn't change the circuit: the result still holds and D1 is lit on it.
  await page.getByTestId('workspace-pcb').click();
  await page.getByTestId('pcb-create').click();
  const canvas = page.getByTestId('pcb-canvas');
  await expect(canvas).toHaveAttribute('data-lit-leds', 'D1');
  await expect(page.getByTestId('pcb-lit')).toContainText(/Lit by the simulation: D1 \d+(\.\d+)? mA/);

  // Moving it on the board keeps it lit.
  const pad = await padCenter(page, 'D1', '1');
  await clickBoard(page, pad.x, pad.y);
  await page.keyboard.press('r');
  await expect.poll(() => editorState<number>(page, 's.doc.pcb.footprints.find(f => f.reference === "D1").rotation')).toBe(90);
  await expect(canvas).toHaveAttribute('data-lit-leds', 'D1');

  // A circuit change makes the result stale: dark until the next run.
  await page.getByTestId('workspace-schematic').click();
  const r1 = await editorState<{ x: number; y: number }>(page, 's.doc.schematic.sheets[0].components.find(c => c.reference === "R1").position');
  await clickWorld(page, r1.x, r1.y);
  await page.getByLabel('Resistance').fill('1k');
  await page.getByLabel('Resistance').press('Enter');
  await expect.poll(() => editorState<boolean>(page, 's.sim.stale')).toBe(true);
  await page.getByTestId('workspace-pcb').click();
  await expect(canvas).toHaveAttribute('data-lit-leds', '');
  await expect(page.getByTestId('pcb-lit')).toBeHidden();
});

test('an Arduino Uno goes on the board: its outline and headers, on a board sized for it', async ({ page }) => {
  await register(page, testCredentials('pcb-uno'));
  await createFromTemplate(page, /Example G — Four-way traffic lights/);
  await page.getByTestId('workspace-pcb').click();
  await page.getByTestId('pcb-create').click();
  await expect.poll(() => editorState<string | null>(page, 's.doc.pcb?.footprints.find(f => f.reference === "U1")?.footprint ?? null')).toBe('Arduino_UNO_R3');
  expect(await editorState<number>(page, 's.doc.pcb.footprints.length')).toBe(25);
  expect(await editorState<string[]>(page, 's.pcb.syncReport.outside')).toEqual([]);
  await expect(page.locator('[data-testid^="off-board-"]')).toHaveCount(0);
  // Bigger than the default 50 × 40 mm: the Uno alone is 75 × 54 mm with its jacks.
  const size = await editorState<number[]>(page, '(() => { const o = s.doc.pcb.board.outline; return [o[2].x - o[0].x, o[2].y - o[0].y]; })()');
  expect(size[0]).toBeGreaterThanOrEqual(80e6);
  expect(size[1]).toBeGreaterThanOrEqual(60e6);
  // Its D2 pad (17) is on NORTH_RED: listed with the nets and in U1's pads.
  await page.getByRole('button', { name: 'U1 Arduino_UNO_R3' }).click();
  await expect(page.getByText('NORTH_RED', { exact: true })).toHaveCount(2);
});
