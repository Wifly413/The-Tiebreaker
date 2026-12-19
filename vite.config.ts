import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * El front se sirve con Vite en desarrollo (3000) y con `server/index.mjs` en
 * producción. En desarrollo, `/api` se proxya al servidor Node (3001) para que
 * el navegador solo hable con un origen.
 */
const API_TARGET = process.env.API_TARGET || 'http://127.0.0.1:3001';

/**
 * Precomprime en build los activos estáticos (> 1 KB) a Brotli (.br) y Gzip (.gz)
 * para que `server/app.mjs` los sirva directamente sin coste de CPU por petición.
 */
function precompressAssets(): Plugin {
  const COMPRESSIBLE = new Set(['.js', '.mjs', '.css', '.svg', '.json']);
  let outDir = 'dist';

  return {
    name: 'tiebreaker-precompress',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      const assetsDir = path.resolve(outDir, 'assets');
      if (!fs.existsSync(assetsDir)) return;

      for (const name of fs.readdirSync(assetsDir)) {
        const ext = path.extname(name);
        if (!COMPRESSIBLE.has(ext)) continue;

        const filePath = path.join(assetsDir, name);
        const raw = fs.readFileSync(filePath);
        if (raw.byteLength < 1024) continue;

        const br = zlib.brotliCompressSync(raw, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
        });
        if (br.byteLength < raw.byteLength) {
          fs.writeFileSync(`${filePath}.br`, br);
        }

        const gz = zlib.gzipSync(raw, { level: 9 });
        if (gz.byteLength < raw.byteLength) {
          fs.writeFileSync(`${filePath}.gz`, gz);
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), precompressAssets()],
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) {
            return 'react';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    // AI Studio desactiva el HMR con DISABLE_HMR para que la edición de
    // archivos no provoque parpadeos durante la grabación.
    hmr: process.env.DISABLE_HMR !== 'true',
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: false },
    },
  },
});
