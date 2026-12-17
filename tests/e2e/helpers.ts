import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';

/** Fresh test credentials generated per run (local test accounts only). */
export function testCredentials(tag: string) {
  const id = randomBytes(5).toString('hex');
  return { email: `e2e-${tag}-${id}@circuitforge.test`, password: `pw-${randomBytes(9).toString('hex')}`, name: `E2E ${tag}` };
}

export async function register(page: Page, creds: ReturnType<typeof testCredentials>) {
  await page.goto('/register');
  await page.getByLabel('Name').fill(creds.name);
  await page.getByLabel('Email').fill(creds.email);
  await page.getByLabel('Password').fill(creds.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

export async function apiRegister(request: APIRequestContext, creds: ReturnType<typeof testCredentials>) {
  const res = await request.post('/api/v1/auth/register', { data: creds, headers: { origin: baseOrigin() } });
  expect(res.status(), await res.text()).toBe(201);
}

export function baseOrigin() {
  return process.env.E2E_BASE_URL ?? 'http://localhost:3000';
}

/** Converts schematic world coordinates to page coordinates using the dev-only editor hook. */
export async function worldToPage(page: Page, x: number, y: number) {
  return page.evaluate(
    ([wx, wy]) => {
      const canvas = document.querySelector('canvas[aria-label="Schematic canvas"]')!.getBoundingClientRect();
      const s = (window as unknown as { __CF_EDITOR__: { getState(): { viewport: { x: number; y: number; zoom: number } } } }).__CF_EDITOR__.getState();
      return { x: canvas.x + (wx! - s.viewport.x) * s.viewport.zoom, y: canvas.y + (wy! - s.viewport.y) * s.viewport.zoom };
    },
    [x, y],
  );
}

export async function clickWorld(page: Page, x: number, y: number) {
  const p = await worldToPage(page, x, y);
  await page.mouse.click(p.x, p.y);
}

export async function editorState<T>(page: Page, pick: string): Promise<T> {
  return page.evaluate((expr) => {
    const s = (window as unknown as { __CF_EDITOR__: { getState(): unknown } }).__CF_EDITOR__.getState();
    // eslint-disable-next-line no-new-func
    return new Function('s', `return (${expr})`)(s) as T;
  }, pick);
}

/** Board (nm) → page coordinates for the PCB canvas, via the dev-only editor hook. */
export async function pcbWorldToPage(page: Page, x: number, y: number) {
  return page.evaluate(
    ([wx, wy]) => {
      const canvas = document.querySelector('canvas[aria-label="PCB canvas"]')!.getBoundingClientRect();
      const s = (window as unknown as { __CF_EDITOR__: { getState(): { pcb: { viewport: { x: number; y: number; zoom: number } } } } }).__CF_EDITOR__.getState();
      return { x: canvas.x + (wx! - s.pcb.viewport.x) * s.pcb.viewport.zoom, y: canvas.y + (wy! - s.pcb.viewport.y) * s.pcb.viewport.zoom };
    },
    [x, y],
  );
}

export async function clickBoard(page: Page, x: number, y: number) {
  const p = await pcbWorldToPage(page, x, y);
  await page.mouse.click(p.x, p.y);
}
