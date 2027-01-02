import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

/**
 * A page names its scripts with a version, and a chunk would import them without one. A browser then runs
 * a script twice, or an old one from its cache.
 */
const refuseImportsOfEntries: Plugin = {
  name: 'refuse-imports-of-entries',
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      const names = file.type === 'chunk' ? [...file.imports, ...file.dynamicImports] : [];
      const entry = names.find((name) => {
        const other = bundle[name];
        return other?.type === 'chunk' && other.isEntry;
      });
      if (entry !== undefined)
        this.error(`${file.fileName} imports the script of a page, ${entry}`);
    }
  },
};

/**
 * Builds the browser assets the server-rendered pages link to: one style sheet, the
 * scripts of the pages, under stable names in dist/assets, plus
 * the brand files from src/public at the root of dist.
 */
export default defineConfig({
  root: 'src/client',
  publicDir: '../public',
  plugins: [tailwindcss(), refuseImportsOfEntries],
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    // The pages' Content Security Policy allows no data: URLs.
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        styles: 'src/client/styles.css',
        'app-menu': '@wompland/pages/app-menu',
        waiting: 'src/client/waiting.ts',
        cms: 'src/client/cms.ts',
        editor: 'src/client/editor/editor.ts',
      },
      output: {
        entryFileNames: 'assets/[name].js',
        // Its name changes with its content, because a page names only the files above with a version.
        chunkFileNames: 'assets/[name]-[hash].js',
        // Without this, the function that loads scripts later would be in one of the files above.
        manualChunks: (id) => (id.includes('vite/preload-helper') ? 'load' : undefined),
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
});
