// Reads the weights off the text of a weighbridge slip. Slips differ, but nearly all print the words
// GROSS, TARE and NET next to the figures, in kg or in tonnes. Shared by the phone screen and the tests.
const toKg = (raw) => {
  const s = String(raw || '').replace(/\s/g, '');
  if (!s) return null;
  const tonnes = /\d[.,]\d{1,3}$/.test(s) && Number(s.replace(/,/g, '.').replace(/\.(?=.*\.)/g, '')) < 200;
  if (tonnes) return Math.round(Number(s.replace(/,/g, '.').replace(/\.(?=.*\.)/g, '')) * 1000);
  const n = Number(s.replace(/[^\d]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function readSlip(text) {
  const t = String(text || '').toUpperCase().replace(/[|]/g, ' ');
  const grab = (words) => {
    const m = t.match(new RegExp(`(?:${words})[^0-9\\n]{0,24}([0-9][0-9,. ]{1,12}[0-9])`));
    return m ? toKg(m[1]) : null;
  };
  let grossKg = grab('GROSS|GR\\.?\\s*WT|LOADED');
  let tareKg = grab('TARE|EMPTY|UNLOADED');
  let netKg = grab('NET');
  // Fill a missing one from the other two; reject figures that cannot be truck weights.
  if (grossKg && tareKg && !netKg) netKg = grossKg - tareKg;
  if (grossKg && netKg && !tareKg) tareKg = grossKg - netKg;
  if (tareKg && netKg && !grossKg) grossKg = tareKg + netKg;
  const fine = grossKg && tareKg && grossKg > tareKg && grossKg <= 120000 && tareKg >= 500;
  const slip = t.match(/(?:SLIP|TICKET|RST|SERIAL|SR|TOKEN)\.?\s*(?:NO|NUMBER|#)?\.?\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-/]{1,15})/);
  return { grossKg: fine ? grossKg : null, tareKg: fine ? tareKg : null, netKg: fine ? grossKg - tareKg : null, slipNo: slip ? slip[1] : '' };
}
