import { expect, test, type Page } from '@playwright/test';
import { clickWorld, editorState, register, testCredentials } from './helpers';

/** Places a library part at world (x, y). Rotation is applied with R before clicking. */
async function place(page: Page, id: string, x: number, y: number, rotations = 0) {
  await page.getByTestId(`library-item-${id}`).click();
  for (let i = 0; i < rotations; i++) await page.keyboard.press('r');
  await clickWorld(page, x, y);
  await page.keyboard.press('Escape');
}

async function wire(page: Page, ...points: [number, number][]) {
  await page.keyboard.press('w');
  for (const [x, y] of points) await clickWorld(page, x, y);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

test('build 5 V across 1 kΩ by hand, simulate, and reopen', async ({ page }) => {
  await register(page, testCredentials('editor'));
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Name').fill('E2E resistor');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/projects\//);
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();

  // V1 at the origin (pins at y = ±30), R1 vertical at x = 120 (pins at y = ±30), ground at (0, 60).
  await place(page, 'dc_voltage_source', 0, 0);
  await place(page, 'resistor', 120, 0, 1);
  await page.getByLabel('Search component library').fill('ground');
  await page.getByLabel('Search component library').press('Enter');
  await clickWorld(page, 0, 60);
  await page.keyboard.press('Escape');

  expect(await editorState<string[]>(page, "s.doc.schematic.sheets[0].components.map(c => c.reference + '@' + c.position.x + ',' + c.position.y + 'r' + c.rotation)")).toEqual([
    'V1@0,0r0',
    'R1@120,0r90',
    'GND1@0,60r0',
  ]);

  await wire(page, [0, -30], [0, -60], [120, -60], [120, -30]);
  await wire(page, [0, 30], [0, 60]);
  await wire(page, [0, 60], [120, 60], [120, 30]);

  // Real connectivity: every pin is connected, no ERC problems.
  await expect(page.getByTestId('problems')).toContainText('No problems');

  await page.getByTestId('sim-run').click();
  await expect(page.getByTestId('sim-status')).toHaveAttribute('data-phase', 'succeeded');
  await page.getByTestId('tab-results').click();
  const row = page.getByTestId('result-row-R1');
  await expect(row).toContainText('5 V');
  await expect(row).toContainText('5 mA');
  await expect(row).toContainText('25 mW');

  // Autosave, then reload: the schematic and the last result come back.
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');
  await page.reload();
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();
  expect(await editorState<number>(page, 's.doc.schematic.sheets[0].wires.length')).toBeGreaterThanOrEqual(5);
  expect(await editorState<number>(page, 's.doc.schematic.sheets[0].components.length')).toBe(3);
  await expect(page.getByTestId('sim-status')).toHaveAttribute('data-phase', 'succeeded');
  await page.getByTestId('tab-results').click();
  await expect(page.getByTestId('result-row-R1')).toContainText('5 mA');
});

test('RC example: transient charging matches the time constant', async ({ page }) => {
  await register(page, testCredentials('rc'));
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByRole('button', { name: /Example B — RC charging/ }).click();
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/projects\//);
  await page.getByTestId('sim-run').click();
  await expect(page.getByTestId('sim-status')).toHaveAttribute('data-phase', 'succeeded');
  await expect(page.getByTestId('waveform-canvas')).toBeVisible();
  // V(VOUT) at t = 1 ms (= τ) must be 5·(1 − e⁻¹) = 3.1606 V within 1 %.
  const v = await editorState<number>(
    page,
    `(() => { const t = s.sim.payload.vectors.find(v => v.name === 'time').values; const out = s.sim.payload.vectors.find(v => v.name === 'v(vout)').values; let i = 0; while (t[i] < 1e-3) i++; return out[i]; })()`,
  );
  expect(Math.abs(v - 5 * (1 - Math.exp(-1))) / 3.1606).toBeLessThan(0.01);
});

test('invalid circuits report real errors instead of results', async ({ page }) => {
  await register(page, testCredentials('invalid'));
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Name').fill('E2E no ground');
  await page.getByRole('button', { name: 'Create project' }).click();
  await place(page, 'dc_voltage_source', 0, 0);
  await place(page, 'resistor', 120, 0, 1);
  await wire(page, [0, -30], [0, -60], [120, -60], [120, -30]);
  await wire(page, [0, 30], [0, 60], [120, 60], [120, 30]);
  await page.getByTestId('sim-run').click();
  await expect(page.getByTestId('sim-status')).toHaveAttribute('data-phase', 'failed');
  await expect(page.getByTestId('problems')).toContainText('No ground reference');
});
