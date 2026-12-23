import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

/**
 * Builds the browser assets the server-rendered pages link to: one style sheet, the
 * scripts of the app menu, the reader and the subscriptions, under stable names in dist/assets, plus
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
        reader: 'src/client/reader/main.ts',
        subscriptions: 'src/client/subscriptions.ts',
      },
      output: {
        entryFileNames: 'assets/[name].js',
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
