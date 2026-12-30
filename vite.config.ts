import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Windows limits paths to 260 characters, which the local D1 file exceeds in a deeply nested
// folder. Set HATIAN_STATE_DIR to a short folder to keep local data there instead.
const stateDir = process.env.HATIAN_STATE_DIR;

export default defineConfig({
  plugins: [react(), cloudflare(stateDir ? { persistState: { path: stateDir } } : {})],
});
