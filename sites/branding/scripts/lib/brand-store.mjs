// Brand files on disk: brands/palette.json and brands/<slug>.json. Node only.
import { readFileSync, readdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatBrand } from '../../src/brand/schema.js';

export const ROOT = resolve(import.meta.dirname, '../..');
export const BRANDS_DIR = resolve(ROOT, 'brands');
export const PUBLIC_BRANDS = resolve(ROOT, 'public/brands');
const PALETTE_FILE = resolve(BRANDS_DIR, 'palette.json');

export const brandFile = (slug) => resolve(BRANDS_DIR, `${slug}.json`);

export function loadPalette() {
  return JSON.parse(readFileSync(PALETTE_FILE, 'utf8'));
}

/** True when generating the public guide: `pnpm run build` sets WOMPLAND_PUBLISH=1 for every step. */
const PUBLISHING = process.env.WOMPLAND_PUBLISH === '1';

/** Brand sources, master first, then by slug. Drafts are left out when publishing unless `drafts` says otherwise. */
export function loadBrands({ drafts = !PUBLISHING } = {}) {
  return readdirSync(BRANDS_DIR)
    .filter((f) => f.endsWith('.json') && f !== 'palette.json')
    .map((f) => JSON.parse(readFileSync(resolve(BRANDS_DIR, f), 'utf8')))
    .filter((b) => drafts || !b.draft)
    .sort((a, b) => (a.role === 'master' ? -1 : b.role === 'master' ? 1 : a.slug.localeCompare(b.slug)));
}

/** The text of every file in brands/, by name without .json: each brand's slug, and "palette". */
export function readSources() {
  return new Map(
    readdirSync(BRANDS_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => [f.replace('.json', ''), readFileSync(resolve(BRANDS_DIR, f), 'utf8')]),
  );
}

/** Write via a temp file in the same directory, then rename over the target (atomic on one filesystem). */
export function writeFileAtomic(file, text) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp, text);
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** Write a brand source file in canonical form. Validate before calling. */
export function saveBrand(brand) {
  writeFileAtomic(brandFile(brand.slug), formatBrand(brand));
}

/** Remove a brand source file and its generated assets. */
export function removeBrand(slug) {
  rmSync(brandFile(slug), { force: true });
  rmSync(resolve(PUBLIC_BRANDS, slug), { recursive: true, force: true });
}
