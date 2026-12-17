import { expect, test } from '@playwright/test';
import { editorState, register, testCredentials } from './helpers';

test('a part from the KiCad symbol library: search, add, place, pick a suggested footprint, board', async ({ page, request }) => {
  test.skip((await request.get('/kicad-symbols/10.0.7/index.json')).status() !== 200, 'KiCad symbols not installed (pnpm symbols:kicad)');
  test.skip((await request.get('/kicad-footprints/10.0.7/index.json')).status() !== 200, 'KiCad footprints not installed (pnpm footprints:kicad)');
  await register(page, testCredentials('kicad-symbols'));
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();

  // The library search offers KiCad's symbols for what it doesn't have.
  await page.locator('#library-search').fill('LM358');
  await page.getByTestId('search-kicad-symbols').click();
  await expect(page.getByTestId('kicad-symbol-search')).toHaveValue('LM358');
  const result = page.getByTestId('kicad-symbol-result').filter({ hasText: 'Amplifier_Operational' }).first();
  await expect(result).toContainText('LM358');
  await result.click();
  await expect(page.getByTestId('kicad-symbol-preview').locator('svg')).toBeVisible();
  await page.getByTestId('kicad-symbol-add').click();

  // Copied into the project, then placed: the two op-amps and the supply unit are one part.
  await expect.poll(() => editorState<string[]>(page, 's.doc.library.symbols.map(s => s.name)')).toEqual(['LM358']);
  const box = (await page.getByTestId('schematic-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => editorState<string[]>(page, 's.doc.schematic.sheets[0].components.map(c => c.reference)')).toEqual(['U1']);
  expect(await editorState<number>(page, 's.doc.schematic.sheets[0].components[0].pins.length')).toBe(8);
  await page.keyboard.press('Escape');

  // KiCad leaves the package open; the symbol's footprint filters narrow the choice.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.getByTestId('browse-footprints').click();
  await expect(page.getByTestId('kicad-suggested')).toBeChecked();
  await page.getByTestId('kicad-search').fill('SOIC-8_3.9x4.9mm_P1.27mm');
  await page.getByTestId('kicad-result').filter({ hasText: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm' }).first().click();
  await page.getByTestId('kicad-use').click();
  await expect.poll(() => editorState<string>(page, 's.doc.schematic.sheets[0].components[0].properties.footprint')).toBe('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm');

  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');
  await page.getByTestId('workspace-pcb').click();
  await page.getByTestId('pcb-create').click();
  await expect.poll(() => editorState<string[]>(page, 's.doc.pcb.footprints.map(f => f.reference + ":" + f.footprint)')).toEqual(['U1:Package_SO:SOIC-8_3.9x4.9mm_P1.27mm']);
});
