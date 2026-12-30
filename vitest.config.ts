import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(import.meta.dirname, 'migrations'));
  return {
    test: {
      projects: [
        {
          // API tests in the Workers runtime with a local D1.
          plugins: [
            cloudflareTest({
              wrangler: { configPath: './wrangler.jsonc' },
              miniflare: {
                // Test-only values; they override anything in a local .dev.vars.
                bindings: { TEST_MIGRATIONS: migrations, SETUP_TOKEN: 'test-setup-token-0123456789abcdef' },
              },
            }),
          ],
          test: {
            name: 'worker',
            include: ['test/*.test.ts'],
            setupFiles: ['./test/apply-migrations.ts'],
          },
        },
        {
          // Screen tests in a simulated browser, against a stand-in API.
          plugins: [react()],
          test: {
            name: 'client',
            environment: 'jsdom',
            include: ['test/client/**/*.test.tsx'],
            setupFiles: ['./test/client/setup.ts'],
            // Above the 5 s findBy wait, so a missing element is reported as such.
            testTimeout: 20_000,
          },
        },
      ],
    },
  };
});
