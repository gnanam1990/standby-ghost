import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/*
 * Builds the Ask island into public/ask/ask.js. The rest of public/ stays a
 * buildless ES-module client; review.html loads this one bundle.
 */
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here('./ask'),
  base: '/ask/',
  publicDir: false,
  plugins: [react()],
  build: {
    outDir: here('../public/ask'),
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: here('./ask/main.tsx'),
      output: {
        entryFileNames: 'ask.js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
