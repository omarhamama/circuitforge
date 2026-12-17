import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests. Requires PostgreSQL (`pnpm db:start`), the simulation
 * service (`pnpm sim:dev`, with SIMULATION_SERVICE_TOKEN matching apps/web/.env)
 * and the web app (started automatically below, or reused when already running).
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: 'pnpm --filter @circuitforge/web dev',
    url: 'http://localhost:3000/api/v1/health',
    reuseExistingServer: true,
    timeout: 120_000,
    env: { CF_RELAX_RATE_LIMITS: '1' },
  },
});
