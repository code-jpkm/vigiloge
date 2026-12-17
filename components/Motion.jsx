'use client';
// Every screen's cards land in reading order, like a hand of cards being dealt: each one fades in, rises
// 26 px and grows from 98.5 % as it settles (0.8 s, expo out, 0.06 s apart). Cards that arrive while the
// screen is still fetching its data, or after a tab is picked, land the same way; once the screen has
// settled, live updates move nothing. Big numbers count up as they land. Nothing moves for people who ask
// their device for less motion.
import { useLayoutEffect } from 'react';
import { usePathname } from 'next/navigation';

const CARD = '.card, .paper, .banner, .dark, .stat, .room-side, .mapbox, .bird, .kcol, .kpatrols, .board-row, .skel-card, .netwrap, .tabs, .dt, .slots';
const NUMS = '.stat .big, .bignum, .gauge-num, .donut-num, .ministat b, .rail-sum b';
const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)'; // expo out
const landed = new WeakSet();
const counted = new WeakSet();

function blocksOf(root, depth, out) {
  for (const el of root.children) {
    if (['SCRIPT', 'STYLE', 'TEMPLATE', 'LINK'].includes(el.tagName)) continue;
    if (el.matches(CARD)) out.push(el);
    else if (depth < 7 && el.querySelector(CARD)) blocksOf(el, depth + 1, out);
    else out.push(el);
  }
  return out;
}

export function landCards(cards, { y = 26, stagger = 0.06, delay = 0 } = {}) {
  const vh = window.innerHeight;
  const list = cards
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.height > 0 && r.top < vh + 60 && r.bottom > -60)
    .sort((a, b) => Math.round(a.r.top / 28) - Math.round(b.r.top / 28) || a.r.left - b.r.left);
  const step = Math.min(stagger, 1.1 / Math.max(1, list.length)) * 1000;
  list.forEach(({ el }, i) => {
    el.animate(
      [{ opacity: 0, transform: `translateY(${y}px) scale(0.985)` }, { opacity: 1, transform: 'translateY(0) scale(1)' }],
      { duration: 800, delay: delay * 1000 + i * step, easing: EASE, fill: 'backwards' },
    );
  });
}

// Count a number up from zero, keeping its commas, decimals and units. If the screen changes the number
// while it is still counting, the count stops and the new number stays.
function countUp(root) {
  root.querySelectorAll(NUMS).forEach((el) => {
    const node = [...el.childNodes].find((n) => n.nodeType === 3 && /\d/.test(n.nodeValue));
    if (!node || counted.has(node)) return;
    counted.add(node);
    const text = node.nodeValue;
    const m = text.match(/\d[\d,]*(\.\d+)?/);
    if (!m) return;
    const raw = m[0];
    const value = parseFloat(raw.replace(/,/g, ''));
    if (!Number.isFinite(value) || value < 3) return;
    const decimals = (raw.split('.')[1] || '').length;
    const grouped = raw.includes(',');
    const show = (v) => (grouped ? v.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : v.toFixed(decimals));
    const start = performance.now();
    let last = text;
    const tick = (t) => {
      if (node.nodeValue !== last) return;
      const k = Math.min(1, (t - start) / 1000);
      const e = k >= 1 ? 1 : 1 - 2 ** (-10 * k);
      last = k >= 1 ? text : text.replace(raw, show(value * e));
      node.nodeValue = last;
      if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

export default function Motion() {
  const path = usePathname();
  // Runs before the browser paints the new screen, so its cards never flash up before they land.
  useLayoutEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !Element.prototype.animate) return undefined;
    const html = document.documentElement;
    html.classList.add('land-on');
    const mainOf = () => document.querySelector('.shell > main') || document.querySelector('.shell');
    let until = 0;
    let raf = 0;
    let mo = null;
    const run = () => {
      const main = mainOf();
      if (!main) return;
      const fresh = blocksOf(main, 0, []).filter((el) => !landed.has(el));
      fresh.forEach((el) => landed.add(el));
      if (fresh.length) landCards(fresh);
      countUp(main);
    };
    const watch = (ms) => {
      until = Math.max(until, performance.now() + ms);
      if (mo) return;
      mo = new MutationObserver(() => {
        if (performance.now() > until) { mo.disconnect(); mo = null; return; }
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(run);
      });
      mo.observe(document.querySelector('.shell') || document.body, { childList: true, subtree: true });
    };
    run();
    watch(2600);
    // A new tab or a different period brings new cards: let them land too.
    const onClick = (e) => { if (e.target.closest?.('.tabs button, .seg button, [role="tab"]')) watch(1400); };
    document.addEventListener('click', onClick, true);
    return () => { cancelAnimationFrame(raf); mo?.disconnect(); mo = null; document.removeEventListener('click', onClick, true); };
  }, [path]);
  return null;
}
