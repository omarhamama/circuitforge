import { expect, test, type Page } from '@playwright/test';
import { editorState, register, testCredentials } from './helpers';

/**
 * Firmware workspace end to end: real compiles through the build service
 * (arduino-cli / avr-gcc in the sandbox), real execution in the ATmega328P
 * emulator, and analog parts following the firmware through ngspice.
 */

async function createFromTemplate(page: Page, template: RegExp) {
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByRole('button', { name: template }).click();
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/projects\//);
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();
}

/**
 * Replace the open file's text in Monaco the way a user pastes code: select
 * all, then a paste event (typing would trigger auto-indent and auto-closing).
 */
async function replaceCode(page: Page, code: string) {
  await page.getByTestId('firmware-editor').locator('.view-lines').click();
  // The Desktop Chrome profile reports Windows, so Monaco's select-all is Ctrl+A on every host.
  await page.keyboard.press('Control+A');
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, code);
  // The editor writes the text through to the document (debounced).
  await expect.poll(() => editorState<string>(page, `s.doc.firmware[0].files.find((f) => f.name === s.firmware.file)?.content ?? ''`)).toBe(code);
}

/**
 * Whether the build service can compile Arduino sketches here. CI runners have
 * no Arduino toolchain or build sandbox; there these tests skip.
 */
async function arduinoBuilds(page: Page): Promise<boolean> {
  const res = await page.request.get('/api/v1/firmware/toolchains');
  if (!res.ok()) return false;
  const toolchains = (await res.json()) as { languages?: { arduino?: { available?: boolean } } };
  return toolchains.languages?.arduino?.available === true;
}

const d13 = (page: Page) => editorState<string | null>(page, `s.logic.mcus?.[0]?.pins.find((p) => p.name === 'D13')?.drive ?? null`);

test('Example F: the Blink sketch is compiled, emulated, and lights the LED through ngspice', async ({ page }) => {
  test.setTimeout(150_000);
  await register(page, testCredentials('fw-blink'));
  test.skip(!(await arduinoBuilds(page)), 'The build service has no Arduino toolchain');
  await createFromTemplate(page, /Example F — ATmega328P blinking LED/);
  await page.getByTestId('workspace-firmware').click();
  await expect(page.getByTestId('firmware-editor')).toContainText('Serial.println("Blink started")');
  await expect(page.getByTestId('firmware-toolchains')).toContainText('arduino:avr');

  await page.getByTestId('firmware-run').click();
  await expect(page.getByTestId('serial-output')).toContainText('Blink started', { timeout: 90_000 });
  await expect(page.getByTestId('firmware-build-status')).toContainText('Build succeeded');
  // D13 really toggles: it is seen both high and low within a couple of seconds.
  const seen = new Set<string>();
  for (let i = 0; i < 40 && seen.size < 2; i++) {
    const drive = await d13(page);
    if (drive) seen.add(drive);
    await page.waitForTimeout(100);
  }
  expect([...seen].sort()).toEqual(['high', 'low']);

  // The LED follows D13 through DC operating points solved by ngspice for each level.
  await expect
    .poll(async () => editorState<string>(page, `(() => { const a = s.logic.analog; return a ? a.status : 'none'; })()`), { timeout: 30_000 })
    .toBe('ready');
  await expect
    .poll(
      async () =>
        editorState<number | null>(
          page,
          `(() => { const a = s.logic.analog; if (!a || a.key !== '1' || !a.payload) return null; const v = a.payload.vectors.find((x) => x.name === 'i(@d1[id])'); return v ? v.values[0] : null; })()`,
        ),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0.011);

  // Pause freezes simulated time; resume continues it.
  await page.getByTestId('firmware-pause').click();
  await expect(page.getByTestId('firmware-pause')).toHaveText(/Resume/);
  const time = () => editorState<number>(page, 's.logic.mcus[0].cpu.timePs');
  // The worker reports its final paused state once; after that the clock stays put.
  await expect.poll(async () => {
    const a = await time();
    await page.waitForTimeout(300);
    return (await time()) === a;
  }).toBe(true);
  const t0 = await time();
  await page.waitForTimeout(600);
  expect(await time()).toBe(t0);
  await page.getByTestId('firmware-pause').click();
  await expect.poll(async () => editorState<number>(page, 's.logic.mcus[0].cpu.timePs')).toBeGreaterThan(t0);
  await page.getByTestId('firmware-stop').click();
});

test('Example G: the traffic-light sketch runs the four streets in turn and the LEDs follow it', async ({ page }) => {
  test.setTimeout(150_000);
  await register(page, testCredentials('fw-traffic'));
  test.skip(!(await arduinoBuilds(page)), 'The build service has no Arduino toolchain');
  await createFromTemplate(page, /Example G — Four-way traffic lights/);
  await page.getByTestId('workspace-firmware').click();
  await expect(page.getByTestId('firmware-editor')).toContainText('const int NORTH[3] = {2, 3, 4};');
  await page.getByTestId('firmware-run').click();
  await expect(page.getByTestId('serial-output')).toContainText('North-South green, East-West red', { timeout: 90_000 });
  await expect(page.getByTestId('firmware-build-status')).toContainText('Build succeeded');

  const drives = (pins: string[]) => editorState<(string | null)[]>(page, `${JSON.stringify(pins)}.map((n) => s.logic.mcus?.[0]?.pins.find((p) => p.name === n)?.drive ?? null)`);
  // D2–D13: North red/yellow/green, East, South, West (as in the sketch).
  const all = ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'D13'];
  /** LEDs D1–D12 carrying more than 5 mA in the analog operating point that follows the firmware. */
  const litLeds = () =>
    editorState<string[] | null>(
      page,
      `(() => { const a = s.logic.analog; if (!a || !a.payload) return null; return a.payload.vectors.filter((v) => /^i\\(@d\\d+\\[id\\]\\)$/.test(v.name) && v.values[0] > 5e-3).map((v) => 'D' + v.name.match(/d(\\d+)/)[1]).sort(); })()`,
    );
  // North–South green (D4, D10), East–West red (D5, D11).
  await expect.poll(() => drives(all), { timeout: 10_000 }).toEqual(['low', 'low', 'high', 'high', 'low', 'low', 'low', 'low', 'high', 'high', 'low', 'low']);
  await expect.poll(litLeds, { timeout: 15_000 }).toEqual(['D10', 'D3', 'D4', 'D9'].sort());
  // Then North–South yellow, 5 s in.
  await expect(page.getByTestId('serial-output')).toContainText('North-South yellow, East-West red', { timeout: 15_000 });
  await expect.poll(() => drives(['D3', 'D4', 'D9', 'D10']), { timeout: 5_000 }).toEqual(['high', 'low', 'high', 'low']);
  await expect.poll(litLeds, { timeout: 10_000 }).toEqual(['D2', 'D4', 'D8', 'D10'].sort());
  await page.getByTestId('firmware-stop').click();
});

test('compile errors point at the line; edits are saved; serial input reaches the firmware', async ({ page }) => {
  test.setTimeout(150_000);
  await register(page, testCredentials('fw-edit'));
  test.skip(!(await arduinoBuilds(page)), 'The build service has no Arduino toolchain');
  await createFromTemplate(page, /Example F — ATmega328P blinking LED/);
  await page.getByTestId('workspace-firmware').click();
  await expect(page.getByTestId('firmware-editor')).toContainText('Blink started');

  // A sketch with a mistake on line 9.
  const broken = ['void setup() {', '  Serial.begin(115200);', '}', '', 'void loop() {', '  if (Serial.available() > 0) {', '    int c = Serial.read();', '    Serial.write(toupper(c));', '    notAFunction();', '  }', '}', ''].join('\n');
  await replaceCode(page, broken);
  await page.getByTestId('firmware-build').click();
  await expect(page.getByTestId('firmware-diagnostics')).toContainText('sketch.ino:9', { timeout: 90_000 });
  await expect(page.getByTestId('firmware-diagnostics')).toContainText('notAFunction');
  await expect(page.getByTestId('firmware-build-status')).toContainText('Build failed');

  // Fix it: an upper-casing echo at 115200 baud.
  await replaceCode(page, broken.replace('    notAFunction();\n', ''));
  await page.getByTestId('firmware-run').click();
  await expect(page.getByTestId('firmware-build-status')).toContainText('Build succeeded', { timeout: 90_000 });
  await expect(page.getByTestId('serial-input')).toBeEnabled();
  await expect.poll(async () => editorState<number | null>(page, `s.logic.mcus?.[0]?.baud ?? null`)).toBe(117647);
  await page.getByTestId('serial-input').fill('hello');
  await page.getByTestId('serial-send').click();
  await expect(page.getByTestId('serial-output')).toContainText('HELLO');
  await page.getByTestId('firmware-stop').click();

  // The edited sketch is saved with the project.
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByTestId('workspace-firmware').click();
  await expect(page.getByTestId('firmware-editor')).toContainText('toupper');
  expect(await editorState<string>(page, 's.doc.firmware[0].files[0].content')).not.toContain('notAFunction');
});
