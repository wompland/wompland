import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

/**
 * Builds the browser assets the server-rendered pages link to: one style sheet, the
 * scripts of the pages, under stable names in dist/assets, plus
 * the brand files from src/public at the root of dist.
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
        'app-menu': 'src/client/app-menu.ts',
        waiting: 'src/client/waiting.ts',
        cms: 'src/client/cms.ts',
        editor: 'src/client/editor/editor.ts',
      },
      output: {
        entryFileNames: 'assets/[name].js',
        // Its name changes with its content, because a page names only the files above with a version.
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
