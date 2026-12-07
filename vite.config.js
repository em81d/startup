import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [tailwindcss()],
  server: {
    proxy: {
      '/api': 'http://localhost:4000',
      // ws: true forwards WebSocket upgrades (voice chat), not just normal requests
      '/ws': { target: 'ws://localhost:4000', ws: true },
    },
  },
});
