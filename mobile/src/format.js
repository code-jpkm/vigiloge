// Numbers, times and number plates written the way the web app writes them.
const num = (n, d = 0) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d });

export const kg = (n) => `${num(Math.round(n || 0))} kg`;
export const tonnes = (n, d = 1) => `${num(n, d)} t`;
export const rupees = (n) => `₹${num(Math.round(n || 0))}`;
export const pct = (n, d = 1) => `${num(n, d)}%`;
export const count = (n) => num(n || 0);

export function clock(d) {
  if (!d) return '';
  const t = new Date(d);
  return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
}

export function day(d) {
  if (!d) return '';
  const t = new Date(d);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${t.getDate()} ${months[t.getMonth()]}`;
}

export function when(d) {
  if (!d) return '';
  const t = new Date(d);
  const now = new Date();
  const sameDay = t.toDateString() === now.toDateString();
  return sameDay ? clock(t) : `${day(t)}, ${clock(t)}`;
}

export function ago(d) {
  if (!d) return '';
  const s = Math.max(0, Math.round((Date.now() - +new Date(d)) / 1000));
  if (s < 50) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function minutes(m) {
  const v = Math.round(m || 0);
  if (v < 60) return `${v} min`;
  return `${Math.floor(v / 60)} h ${String(v % 60).padStart(2, '0')} min`;
}

/** 'WB37F6625' -> 'WB 37 F 6625'. */
export function plateText(p) {
  const s = String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const bh = /^([0-9]{2})(BH)([0-9]{4})([A-Z]{1,2})$/.exec(s);
  if (bh) return bh.slice(1).join(' ');
  const m = /^([A-Z]{2})([0-9]{1,2})([A-Z]{0,3})([0-9]{4})$/.exec(s);
  return m ? m.slice(1).filter(Boolean).join(' ') : s;
}

export const greeting = (d = new Date()) => {
  const h = d.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

export const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

/** The driver's number to call, or null for sample and practice trucks: their drivers are made up, the number may be someone's real phone. */
export const callable = (t) => (t && t.driverPhone && !t.sample && !t.sim ? t.driverPhone : null);
