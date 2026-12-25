import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Two pages: the Farmer Dashboard (index.html) and the Researcher Dashboard (researcher.html)
export default defineConfig({
  server: {
    host: true, // also serve on your Wi-Fi network, so you can open it on your phone
  },
  build: {
    rollupOptions: {
      input: {
        farmer: resolve(import.meta.dirname, 'index.html'),
        researcher: resolve(import.meta.dirname, 'researcher.html'),
      },
    },
  },
});
