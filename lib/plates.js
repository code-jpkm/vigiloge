// Indian number-plate reading helpers, shared by the phone screens and the server.
export const STATE_CODES = new Set(
  'AN AP AR AS BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR PB PY RJ SK TG TN TR TS UA UK UP WB'.split(' '),
);

// What an OCR engine commonly mistakes for what.
const TO_DIGIT = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '1', J: '1', Z: '2', E: '3', A: '4', S: '5', G: '6', C: '6', Y: '7', B: '8', P: '9' };
const TO_LETTER = { 0: 'O', 1: 'I', 2: 'Z', 3: 'B', 4: 'A', 5: 'S', 6: 'G', 7: 'T', 8: 'B', 9: 'P' };

// L = letter, D = digit. Standard plates first, then the BH (Bharat) series.
const FORMATS = ['LLDDLLDDDD', 'LLDDLDDDD', 'LLDDLLLDDDD', 'LLDLLLDDDD', 'LLDLLDDDD', 'LLDLDDDD', 'LLDDDDDD', 'DDBHDDDDLL', 'DDBHDDDDL'];

function coerce(text, fmt) {
  let out = '';
  let fixes = 0;
  for (let i = 0; i < fmt.length; i++) {
    const c = text[i];
    const f = fmt[i];
    if (f === 'L') {
      if (/[A-Z]/.test(c)) out += c;
      else if (TO_LETTER[c]) { out += TO_LETTER[c]; fixes++; } else return null;
    } else if (f === 'D') {
      if (/[0-9]/.test(c)) out += c;
      else if (TO_DIGIT[c]) { out += TO_DIGIT[c]; fixes++; } else return null;
    } else {
      // literal letter (the B and H of the BH series)
      if (c === f) out += c;
      else if (TO_LETTER[c] === f || (f === 'B' && c === '8') || (f === 'H' && (c === 'M' || c === 'N'))) { out += f; fixes++; } else return null;
    }
  }
  return { out, fixes };
}

export function isValidPlate(p) {
  if (/^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$/.test(p)) return true;
  return /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$/.test(p) && STATE_CODES.has(p.slice(0, 2));
}

/** Cleans typed or scanned text to a plate: 'wb 23-c 4567' -> 'WB23C4567'. No guessing. */
export function cleanPlate(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

/**
 * Finds the most likely plate inside OCR text. Returns { plate, valid, fixes } or null.
 * It slides over the text, fits each plate layout, and repairs look-alike characters by position.
 */
export function findPlate(rawText) {
  const text = String(rawText || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  let best = null;
  for (const fmt of FORMATS) {
    for (let s = 0; s + fmt.length <= text.length; s++) {
      const r = coerce(text.slice(s, s + fmt.length), fmt);
      if (!r || !isValidPlate(r.out)) continue;
      // An exact fit always beats one that needed characters repaired, even if the repaired one is longer.
      // One district digit followed by three letters is the normal Delhi layout but rare elsewhere, where a
      // letter O or I in that place is far more likely a misread 0 or 1.
      const rare = fmt === 'LLDLLLDDDD' && !r.out.startsWith('DL') ? 20 : FORMATS.indexOf(fmt) > 1 ? 3 : 0;
      const score = fmt.length * 10 - r.fixes * 15 - rare;
      if (!best || score > best.score) best = { plate: r.out, valid: true, fixes: r.fixes, score };
    }
  }
  return best;
}

/** 'WB23C4567' -> 'WB 23 C 4567' for display. */
export function formatPlate(p) {
  const s = cleanPlate(p);
  const bh = /^([0-9]{2})(BH)([0-9]{4})([A-Z]{1,2})$/.exec(s);
  if (bh) return bh.slice(1).join(' ');
  const m = /^([A-Z]{2})([0-9]{1,2})([A-Z]{0,3})([0-9]{4})$/.exec(s);
  return m ? m.slice(1).filter(Boolean).join(' ') : s;
}

/** Number of single-character edits between two plates (0 = same). */
export function plateDistance(a, b) {
  a = cleanPlate(a); b = cleanPlate(b);
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}
