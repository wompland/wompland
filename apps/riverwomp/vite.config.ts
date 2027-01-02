import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

/**
 * Builds the browser assets the server-rendered pages link to: one style sheet and
 * the app menu, copy and folder menu scripts, under stable names in dist/assets, plus the brand files from
 * src/public at the root of dist. The embeds in public/client are served as they are.
 */
export default defineConfig({
  root: 'src/client',
  publicDir: '../public',
  plugins: [tailwindcss()],
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    // The pages' Content Security Policy allows no data: URLs.
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        styles: 'src/client/styles.css',
        'app-menu': '@wompland/pages/app-menu',
        'copy-code': 'src/client/copy-code.ts',
        'folder-menu': 'src/client/folder-menu.ts',
      },
      output: {
        entryFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
