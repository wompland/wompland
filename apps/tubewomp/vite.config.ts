import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = `http://localhost:${process.env.PORT ?? 8787}`;

export default defineConfig({
  root: 'src/admin',
  plugins: [react(), tailwindcss()],
  build: { outDir: '../../dist/admin', emptyOutDir: true },
  server: {
    proxy: {
      '/api': server,
      // A regular expression, so that admin modules such as /pages/... are not proxied.
      '^/p/': server,
    },
  },
});
