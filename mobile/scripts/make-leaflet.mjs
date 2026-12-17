// Copies the Leaflet map library into the app as text, so the maps work without loading it from the internet.
// Run after changing the Leaflet version: node scripts/make-leaflet.mjs
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const dist = path.join(here, '..', 'node_modules', 'leaflet', 'dist');
const js = fs.readFileSync(path.join(dist, 'leaflet.js'), 'utf8');
const css = fs.readFileSync(path.join(dist, 'leaflet.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
const out = `// Made by scripts/make-leaflet.mjs from leaflet ${JSON.parse(fs.readFileSync(path.join(dist, '..', 'package.json'), 'utf8')).version} (BSD-2-Clause). Do not edit.\n`
  + `export const LEAFLET_JS = ${JSON.stringify(js)};\nexport const LEAFLET_CSS = ${JSON.stringify(css)};\n`;
fs.writeFileSync(path.join(here, '..', 'src', 'map', 'leaflet.js'), out);
console.log(`src/map/leaflet.js written (${Math.round(out.length / 1024)} KB)`);
