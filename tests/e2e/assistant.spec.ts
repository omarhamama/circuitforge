import { expect, test, type Page } from '@playwright/test';
import { editorState, register, testCredentials } from './helpers';

/**
 * The AI assistant panel with the model mocked at /api/v1/ai/* (deterministic,
 * no AI server needed). Validation, preview, ERC and the simulation after
 * applying are all real.
 */

const CONFIGURED = { configured: true, provider: 'openai-compatible', model: 'mock-model', local: true };

function op(fields: Record<string, unknown> & { type: string }) {
  return { component: null, reference: null, parameters: null, name: null, value: null, from: null, to: null, analysis: null, ...fields };
}

function reply(message: string, operations: unknown[] = []) {
  return { reply: { message, operations }, validation: null, model: 'mock-model', provider: 'openai-compatible', usage: null };
}

async function mockStatus(page: Page, status: object) {
  await page.route('**/api/v1/ai/status', (route) => route.fulfill({ json: status }));
}

async function blankProject(page: Page, tag: string) {
  await register(page, testCredentials(tag));
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Name').fill(`E2E ${tag}`);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/projects\//);
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();
}

test('without a configured provider the panel says how to enable it', async ({ page }) => {
  await mockStatus(page, { configured: false, reason: 'AI_BASE_URL or AI_PROVIDER is not set' });
  await blankProject(page, 'ai-off');
  await page.getByTestId('assistant-tab').click();
  await expect(page.getByTestId('assistant-not-configured')).toContainText('AI_BASE_URL=');
  await expect(page.getByTestId('assistant-not-configured')).toContainText('never sees them');
  await expect(page.getByTestId('assistant-input')).toHaveCount(0);
});

test('a proposed circuit is previewed and edited, applied as one undo step, then checked by ERC and ngspice', async ({ page }) => {
  const operations = [
    op({ type: 'add_component', component: 'dc_voltage_source', reference: 'V1', parameters: [{ name: 'voltage', value: '5' }] }),
    op({ type: 'add_component', component: 'resistor', reference: 'R1', parameters: [{ name: 'resistance', value: '1k' }] }),
    op({ type: 'connect', from: 'V1.1', to: 'R1.1' }),
    op({ type: 'connect', from: 'R1.2', to: 'GND' }),
    op({ type: 'connect', from: 'V1.2', to: 'GND' }),
    // Refers to a part that doesn't exist: flagged, and blocks Apply until unticked.
    op({ type: 'set_parameter', reference: 'R9', name: 'resistance', value: '10k' }),
    op({ type: 'set_analysis', analysis: 'op', parameters: [] }),
  ];
  let request: { mode: string; prompt: string; locale: string; document: { schematic: unknown } } | null = null;
  await mockStatus(page, CONFIGURED);
  await page.route('**/api/v1/ai/assist', async (route) => {
    request = route.request().postDataJSON();
    await route.fulfill({ json: reply('A 5 V source across R1.\n\n**I = V / R = 5 V / 1 kohm = 5 mA**', operations) });
  });
  await blankProject(page, 'ai-edit');

  await page.getByTestId('assistant-tab').click();
  await expect(page.getByTestId('assistant-model')).toHaveText('mock-model');
  await page.getByTestId('assistant-input').fill('Create 5 V across a 1 kΩ resistor with ground, DC operating point.');
  await page.getByTestId('assistant-propose').click();

  const proposal = page.getByTestId('proposal');
  const rows = proposal.getByTestId('proposal-op');
  await expect(rows).toHaveCount(7);
  expect(request!.mode).toBe('edit');
  // The model is asked to answer in the interface language.
  expect(request!.locale).toBe('en');
  expect(request!.document.schematic).toBeTruthy();

  // Nothing changes until the user applies.
  expect(await editorState<number>(page, 's.doc.schematic.sheets[0].components.length')).toBe(0);
  await expect(rows.nth(5).getByTestId('proposal-op-error')).toContainText('R9');
  await expect(page.getByTestId('proposal-apply')).toBeDisabled();
  await rows.nth(5).getByTestId('proposal-op-include').uncheck();
  await expect(page.getByTestId('proposal-apply')).toBeEnabled();
  await expect(proposal).toContainText('Connections match the request');
  await expect(page.getByTestId('proposal-erc')).toContainText('no errors');
  await expect(page.getByTestId('proposal-preview')).toBeVisible();

  // Correct a value before applying; the preview re-validates.
  await rows.nth(1).getByTestId('proposal-op-edit').click();
  await rows.nth(1).getByRole('textbox', { name: 'resistance' }).fill('2k');
  await rows.nth(1).getByRole('textbox', { name: 'resistance' }).press('Enter');
  await expect(rows.nth(1)).toContainText(/R1.*2\s?k/);

  await page.getByTestId('proposal-apply').click();
  await expect(page.getByTestId('proposal-applied')).toBeVisible();
  await expect(page.getByTestId('proposal-check')).toContainText('Untested');
  expect(await editorState<string[]>(page, "s.doc.schematic.sheets[0].components.filter(c => c.type !== 'ground').map(c => c.reference).sort()")).toEqual(['R1', 'V1']);
  expect(await editorState<number>(page, 's.past.length')).toBe(1);

  // A simulation after applying: ngspice says 5 V / 2 kΩ = 2.5 mA.
  await page.getByTestId('proposal-run').click();
  await expect(page.getByTestId('sim-status')).toHaveAttribute('data-phase', 'succeeded');
  await expect(page.getByTestId('proposal-check')).toContainText('ERC clean and simulated after applying');
  const current = await editorState<number>(page, "Math.abs(s.sim.payload.vectors.find(v => v.name.toLowerCase() === 'i(@r1[i])').values[0])");
  expect(current).toBeCloseTo(2.5e-3, 6);

  // The whole change is one undo step.
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await editorState<number>(page, 's.doc.schematic.sheets[0].components.length')).toBe(0);
});

test('replies render as text-only Markdown, and a slow request can be cancelled', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let calls = 0;
  await mockStatus(page, CONFIGURED);
  await page.route('**/api/v1/ai/assist', async (route) => {
    calls++;
    if (calls === 1) {
      await gate;
      await route.abort().catch(() => {});
      return;
    }
    await route.fulfill({
      json: reply('## Divider\n\nThe output is **2.5 V**, from $V_{out} = V_{in} / 2$. <img src=x onerror="window.__xss=1"> [docs](javascript:alert(1))\n\n- R1 and R2 are equal, so it costs $5 and $10 less\n- `Vout = Vin / 2`'),
    });
  });
  await blankProject(page, 'ai-chat');
  await page.getByTestId('assistant-tab').click();

  await page.getByTestId('assistant-quick-explain').click();
  await expect(page.getByTestId('assistant-pending')).toBeVisible();
  await page.getByTestId('assistant-cancel').click();
  await expect(page.getByTestId('assistant-error')).toHaveText('Cancelled.');
  release();

  await page.getByTestId('assistant-input').fill('What does it output?');
  await page.getByTestId('assistant-input').press('Enter');
  const answer = page.getByTestId('assistant-reply').last();
  await expect(answer.locator('strong')).toHaveText('2.5 V');
  await expect(answer.locator('code')).toHaveText(['V_{out} = V_{in} / 2', 'Vout = Vin / 2']);
  await expect(answer).toContainText('costs $5 and $10 less');
  await expect(answer).toContainText('<img src=x');
  await expect(answer).toContainText('docs (javascript:alert(1))');
  await expect(answer.locator('img, a')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  await expect(page.getByTestId('proposal')).toHaveCount(0);
  await expect(page.getByTestId('assistant-disclaimer')).toContainText('AI suggestions are not proof of electrical correctness');
});
