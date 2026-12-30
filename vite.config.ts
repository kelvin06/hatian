import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Windows limits paths to 260 characters, which the local D1 file exceeds in a deeply nested
// folder. Set HATIAN_STATE_DIR to a short folder to keep local data there instead.
const stateDir = process.env.HATIAN_STATE_DIR;

/**
 * Writes src/pwa/sw.js to /sw.js. The version in it is a fingerprint of the worker and of public/,
 * so a changed offline page changes the file, and the browser installs the new worker.
 */
function serviceWorker(): Plugin {
  return {
    name: 'hatian-service-worker',
    apply: 'build',
    applyToEnvironment: (environment) => environment.name === 'client',
    generateBundle() {
      const source = readFileSync(path.join(import.meta.dirname, 'src/pwa/sw.js'), 'utf8');
      const hash = createHash('sha256').update(source);
      const publicDir = path.join(import.meta.dirname, 'public');
      for (const name of readdirSync(publicDir, { recursive: true, encoding: 'utf8' }).sort()) {
        const file = path.join(publicDir, name);
        if (statSync(file).isFile()) hash.update(name.replaceAll('\\', '/')).update(readFileSync(file));
      }
      const version = hash.digest('hex').slice(0, 12);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: source.replace('__VERSION__', version) });
    },
  };
}

export default defineConfig({
  plugins: [react(), cloudflare(stateDir ? { persistState: { path: stateDir } } : {}), serviceWorker()],
});
