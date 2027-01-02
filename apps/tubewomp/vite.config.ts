import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { assetUrl } from './src/server/asset-url.ts';

const server = `http://localhost:${process.env.PORT ?? 8787}`;

/** Links index.html to the style sheet by the address the homepage uses. */
const versionedStyleSheet: Plugin = {
  name: 'versioned-style-sheet',
  transformIndexHtml: {
    order: 'post',
    handler: (html) => html.replace('/assets/index.css', assetUrl('index.css')),
  },
};

export default defineConfig({
  root: 'src/admin',
  plugins: [react(), tailwindcss(), versionedStyleSheet],
  build: {
    outDir: '../../dist/admin',
    emptyOutDir: true,
    // The server links to the style sheet too, so its name has no hash.
    rollupOptions: { output: { assetFileNames: 'assets/[name][extname]' } },
  },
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
