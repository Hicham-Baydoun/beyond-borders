import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// @bb/shared (validation schemas used by client and server) is CommonJS so Node can require() it, so Vite
// pre-bundles it for the browser and caches the result. Vite's cache key does not include the files of a
// linked workspace package, so after `git pull` the dev server would keep serving the OLD shared code
// (new exports come back undefined). This fingerprint of the shared files is part of the key: any change
// to shared/ rebuilds the bundle on the next `npm run dev:client`.
const sharedDir = fileURLToPath(new URL('../shared', import.meta.url));
function sharedFingerprint(dir = sharedDir) {
  const hash = createHash('sha1');
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === 'node_modules') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) hash.update(sharedFingerprint(path));
    else if (entry.name.endsWith('.js')) hash.update(entry.name).update(readFileSync(path));
  }
  return hash.digest('hex');
}

// In development, /api calls go to the Express server (in production one Express server serves both).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:4000' },
  },
  optimizeDeps: {
    include: ['@bb/shared'],
    // Vite 8 builds its cache key from optimizeDeps.rolldownOptions (esbuildOptions is no longer part of it).
    rolldownOptions: { transform: { define: { __BB_SHARED_VERSION__: JSON.stringify(sharedFingerprint().slice(0, 12)) } } },
  },
  build: { commonjsOptions: { include: [/shared/, /node_modules/] } },
});
