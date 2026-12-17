import { expect, test, type Page } from '@playwright/test';
import { clickWorld, editorState, register, testCredentials } from './helpers';

async function createFromTemplate(page: Page, template: RegExp) {
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByRole('button', { name: template }).click();
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/projects\//);
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();
}

/** Logic level of a named net in the current logic result ('0' | '1' | 'X' | 'Z' | null). */
const netLevel = (page: Page, net: string) =>
  editorState<string | null>(page, `(() => { const l = s.logic; const i = l.build && l.build.netIndex['net:${net}']; return i === undefined || i === null || !l.values ? null : '01XZ'[l.values[i]]; })()`);

test('Example D: full AND truth table by operating the switches in live mode', async ({ page }) => {
  await register(page, testCredentials('logic'));
  await createFromTemplate(page, /Example D — AND gate truth table/);
  await page.getByTestId('logic-live').click();
  await expect(page.getByTestId('logic-status')).toHaveAttribute('data-phase', 'live');
  await expect.poll(() => netLevel(page, 'Y')).toBe('0');

  // SW1 sits at (-100, -40) and SW2 at (-100, 40); clicking a switch flips it while live.
  const states = async () => editorState<string[]>(page, "s.doc.schematic.sheets[0].components.filter(c => c.type === 'logic_switch').map(c => c.properties.state)");
  await clickWorld(page, -100, -40); // A = 1, B = 0
  await expect.poll(states).toEqual(['1', '0']);
  await expect.poll(() => netLevel(page, 'Y')).toBe('0');
  await clickWorld(page, -100, 40); // A = 1, B = 1
  await expect.poll(states).toEqual(['1', '1']);
  await expect.poll(() => netLevel(page, 'Y')).toBe('1');
  await clickWorld(page, -100, -40); // A = 0, B = 1
  await expect.poll(states).toEqual(['0', '1']);
  await expect.poll(() => netLevel(page, 'Y')).toBe('0');
  await clickWorld(page, -100, 40); // A = 0, B = 0
  await expect.poll(states).toEqual(['0', '0']);
  await expect.poll(() => netLevel(page, 'Y')).toBe('0');

  await page.getByTestId('logic-live-stop').click();
  await expect(page.getByTestId('logic-status')).toHaveAttribute('data-phase', 'done');
  // Switch states are saved with the project.
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');
});

test('Example D: the digital output drives the LED through the D→A interface (ngspice)', async ({ page }) => {
  await register(page, testCredentials('mixed'));
  await createFromTemplate(page, /Example D — AND gate truth table/);
  const ledCurrent = async () => {
    await page.getByTestId('sim-run').click();
    await expect(page.getByTestId('sim-status')).toHaveAttribute('data-phase', 'succeeded');
    return editorState<number>(page, "(() => { const v = s.sim.payload.vectors.find(v => v.name === 'i(@d1[id])'); return v.values[0]; })()");
  };
  await page.getByLabel('Analysis type').selectOption('op');
  // Both switches 0 → AND output 0 V → LED off.
  expect(Math.abs(await ledCurrent())).toBeLessThan(1e-6);
  // Both switches 1 (via the properties panel) → 5 V behind 50 Ω into 330 Ω + red LED.
  for (const [x, y] of [[-100, -40], [-100, 40]] as const) {
    await clickWorld(page, x, y);
    await page.getByLabel('State').selectOption('1');
  }
  const current = await ledCurrent();
  expect(current).toBeGreaterThan(7.5e-3);
  expect(current).toBeLessThan(9e-3);
  await page.getByTestId('tab-results').click();
  await expect(page.getByTestId('net-voltage-Y')).toContainText('V');
});

test('binary counter: batch logic run produces the expected timing', async ({ page }) => {
  await register(page, testCredentials('counter'));
  await createFromTemplate(page, /Binary counter/);
  await page.getByTestId('logic-run').click();
  await expect(page.getByTestId('logic-status')).toHaveAttribute('data-phase', 'done');
  await expect(page.getByTestId('logic-analyzer')).toBeVisible();
  // Over 8 s at 2 Hz: Q0 changes 16 times, Q1 8, Q2 4, Q3 2 (plus the t = 0 sample).
  const changes = await editorState<number[]>(
    page,
    "['N_U1_Q0','N_U1_Q1','N_U1_Q2','N_U1_Q3'].map(n => s.logic.traces[s.logic.build.netIndex['net:' + n]].times.length - 1)",
  );
  expect(changes).toEqual([16, 8, 4, 2]);
});
