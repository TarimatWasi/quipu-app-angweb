import { defineConfig, devices } from '@playwright/test';

const server = 'http://127.0.0.1:4321';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'passkeys.spec.ts',
  outputDir: './playwright-output/passkeys',
  use: { ...devices['Desktop Chrome'], locale: 'es-PE' },
  projects: [1440, 768, 390].map((width) => ({
    name: String(width),
    use: { viewport: { width, height: 900 } },
  })),
  webServer: {
    command: 'npm start -- --host 127.0.0.1 --port 4321',
    url: `${server}/login`,
    timeout: 180_000,
    env: { NG_CLI_ANALYTICS: 'false' },
  },
});
