/**
 * @ai-generated Created with Artificial Intelligence (AI-assisted development).
 */
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [tailwindcss()],
  build: {
    target: 'esnext',
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: {
        banner:
          '/*! FahrrAdam — Created with Artificial Intelligence (AI-assisted software development). MIT License. */',
        manualChunks(id) {
          if (id.includes('node_modules/maplibre-gl')) {
            return 'maplibre';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    host: true,
  },
});
