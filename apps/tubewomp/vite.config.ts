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
      // Regular expressions that end in a slash, so admin modules such as
      // /api.ts and /pages/... are not proxied.
      '^/api/': server,
      '^/p/': server,
      '^/auth/': server,
    },
  },
});
