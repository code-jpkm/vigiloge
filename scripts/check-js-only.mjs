// House rule: this project is JavaScript only (.js, .jsx, .mjs). The build fails if a TypeScript file appears.
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const skip = new Set(['node_modules', '.next', '.git', '.expo', 'dist', '.check-build']); // installed or generated, not ours
const bad = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(ts|tsx|mts|cts)$/.test(entry.name) || entry.name === 'tsconfig.json') bad.push(path.relative(root, full));
  }
}

walk(root);
if (bad.length) {
  console.error(`TypeScript files are not allowed in this project:\n  ${bad.join('\n  ')}`);
  process.exit(1);
}
console.log('JavaScript-only check passed (no .ts or .tsx files).');
