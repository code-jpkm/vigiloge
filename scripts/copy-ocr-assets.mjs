// Copies the on-device number-plate reader (Tesseract) files into public/ocr,
// so phones load them from this server and not from an outside CDN.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public', 'ocr');
const nm = path.join(root, 'node_modules');

function copy(from, to) {
  if (!fs.existsSync(from)) return false;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  return true;
}

try {
  let n = 0;
  if (copy(path.join(nm, 'tesseract.js', 'dist', 'worker.min.js'), path.join(out, 'worker.min.js'))) n++;
  const coreDir = path.join(nm, 'tesseract.js-core');
  if (fs.existsSync(coreDir)) {
    for (const f of fs.readdirSync(coreDir)) {
      if (/^tesseract-core.*lstm\.wasm\.js$/.test(f)) {
        copy(path.join(coreDir, f), path.join(out, f));
        n++;
      }
    }
  }
  const langDir = path.join(nm, '@tesseract.js-data', 'eng');
  for (const variant of ['4.0.0_best_int', '4.0.0_fast', '4.0.0']) {
    const f = path.join(langDir, variant, 'eng.traineddata.gz');
    if (copy(f, path.join(out, 'lang', 'eng.traineddata.gz'))) {
      n++;
      break;
    }
  }
  console.log(`[vigilode] plate-reader files copied to public/ocr (${n} files)`);
  // The face matcher's models (driver at unloading against the photo at loading), served from this server too.
  const faceDir = path.join(nm, '@vladmandic', 'face-api', 'model');
  let m = 0;
  for (const name of ['tiny_face_detector_model', 'face_landmark_68_model', 'face_recognition_model']) {
    for (const ext of ['-weights_manifest.json', '.bin']) if (copy(path.join(faceDir, name + ext), path.join(root, 'public', 'face', name + ext))) m++;
  }
  console.log(`[vigilode] face-match files copied to public/face (${m} files)`);
} catch (e) {
  console.warn('[vigilode] could not copy plate-reader files:', e.message);
}
