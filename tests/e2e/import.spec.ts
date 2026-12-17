import { expect, test } from '@playwright/test';
import { editorState, register, testCredentials } from './helpers';

/** A hand-written footprint and symbol library in KiCad's formats, as a user would download them. */
const FOOTPRINT = `(footprint "Conn_Test_FP" (layer "F.Cu") (attr through_hole)
  (fp_rect (start -3 -2) (end 3 2) (stroke (width 0.05)) (fill no) (layer "F.CrtYd"))
  (fp_line (start -2.5 -1.5) (end 2.5 -1.5) (stroke (width 0.12)) (layer "F.SilkS"))
  (pad "1" thru_hole rect (at -1.27 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask"))
  (pad "2" thru_hole circle (at 1.27 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask")))`;
const SYMBOLS = `(kicad_symbol_lib (version 20241209)
  (symbol "Conn_Test" (property "Reference" "J" (at 0 5.08 0)) (property "Value" "Conn_Test" (at 0 -5.08 0)) (property "Footprint" "MyLib:Conn_Test_FP" (at 0 0 0))
    (symbol "Conn_Test_1_1" (rectangle (start -2.54 2.54) (end 2.54 -2.54) (fill (type background)))
      (pin passive line (at -5.08 0 0) (length 2.54) (name "A") (number "1"))
      (pin passive line (at 5.08 0 180) (length 2.54) (name "B") (number "2"))))
  (symbol "Quad_Gate" (property "Reference" "U" (at 0 0 0))
    (symbol "Quad_Gate_1_1" (pin input line (at 0 0 0) (length 2.54) (name "A") (number "1")))
    (symbol "Quad_Gate_2_1" (pin input line (at 0 0 0) (length 2.54) (name "A") (number "4"))))
  (symbol "+5V" (power) (property "Reference" "#PWR" (at 0 0 0))
    (symbol "+5V_1_1" (pin power_in line (at 0 0 90) (length 0) (name "+5V") (number "1")))))`;

test('import KiCad files: the part and its footprint are saved with the project and land on the board', async ({ page }) => {
  await register(page, testCredentials('import'));
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();

  await page.getByTestId('import-kicad').click();
  await page.getByTestId('import-kicad-files').setInputFiles([
    { name: 'Conn_Test_FP.kicad_mod', mimeType: 'text/plain', buffer: Buffer.from(FOOTPRINT) },
    { name: 'my-parts.kicad_sym', mimeType: 'text/plain', buffer: Buffer.from(SYMBOLS) },
  ]);
  const staged = page.getByTestId('import-kicad-staged');
  await expect(staged).toContainText('Ready to import: 1 footprint and 2 parts.');
  await expect(staged).toContainText('1 item skipped');
  await page.getByTestId('import-kicad-commit').click();
  await expect(page.getByTestId('import-kicad-done')).toContainText('Imported 1 footprint and 2 parts');
  // The symbol's "MyLib:Conn_Test_FP" now points at the imported footprint.
  expect(await editorState<string | null>(page, 's.doc.library.symbols[0].footprint')).toBe('Imported:Conn_Test_FP');
  await page.keyboard.press('Escape');

  // Place it from the library ("Imported parts").
  const id = await editorState<string>(page, 's.doc.library.symbols[0].id');
  await page.getByTestId(`library-item-${id}`).click();
  const box = (await page.getByTestId('schematic-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => editorState<string[]>(page, 's.doc.schematic.sheets[0].components.map(c => c.reference)')).toEqual(['J1']);

  // Saved with the project: the server accepts and keeps it.
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');
  await page.reload();
  await expect(page.getByTestId('schematic-canvas')).toBeVisible();
  await expect.poll(() => editorState<number>(page, 's.doc.library.symbols.length')).toBe(2);
  expect(await editorState<string[]>(page, 's.doc.schematic.sheets[0].components.map(c => c.type)')).toEqual([id]);

  await page.getByTestId('workspace-pcb').click();
  await page.getByTestId('pcb-create').click();
  await expect.poll(() => editorState<string[]>(page, 's.doc.pcb.footprints.map(f => f.reference + ":" + f.footprint)')).toEqual(['J1:Imported:Conn_Test_FP']);
  await page.getByRole('button', { name: 'J1 Imported:Conn_Test_FP' }).click();
  await expect(page.getByTestId('footprint-source')).toContainText('Imported from Conn_Test_FP.kicad_mod');
});
