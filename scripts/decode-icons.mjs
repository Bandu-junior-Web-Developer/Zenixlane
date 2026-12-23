// Phone install icons must be PNG, but the repo is pushed as UTF-8 text
// only, so the PNGs are stored base64-encoded (.b64) and decoded here at
// Netlify build time. Generated PNGs are gitignored; run this script
// locally once if previewing with Live Server.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'assets', 'icons-src');
const iconsDir = join(root, 'assets', 'icons');
const names = ['icon-192', 'icon-512', 'icon-maskable-512', 'apple-touch-icon', 'favicon-32'];

for (const name of names) {
  const base64 = await readFile(join(srcDir, `${name}.png.b64`), 'utf8');
  const png = Buffer.from(base64.replace(/\s+/g, ''), 'base64');
  if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error(`${name}.png.b64 did not decode to a PNG`);
  }
  await writeFile(join(iconsDir, `${name}.png`), png);
  console.log(`decoded assets/icons/${name}.png (${png.length} bytes)`);
}
