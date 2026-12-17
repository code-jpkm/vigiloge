'use client';
// Shows the screens in Hindi or Bengali by swapping known English text for its translation as it appears.
// Only whole pieces of text that are in the dictionary change; numbers, plates and names stay as they are.
import { useEffect } from 'react';
import { DICT } from '@/lib/i18n';

const SKIP = new Set(['TEXTAREA', 'SCRIPT', 'STYLE', 'INPUT', 'CODE', 'PRE']);

export default function Translate({ lang }) {
  useEffect(() => {
    const d = DICT[lang];
    if (!d) return undefined;
    const tr = (node) => {
      const p = node.parentElement;
      if (!p || SKIP.has(p.tagName) || p.closest('[data-no-translate]')) return;
      const raw = node.nodeValue;
      const t = raw.trim();
      if (!t || t.length > 120) return;
      let v = d.get(t);
      if (!v) {
        // '+ New truck', 'Ready to leave (', 'Reason:' and the like: translate the words, keep the marks
        const m = t.match(/^([+•·]\s*)?(.*?)(\s*[…:.(]?)$/);
        const core = m && m[2] !== t && d.get(m[2]);
        if (core) v = `${m[1] || ''}${core}${m[3] || ''}`;
      }
      if (v) node.nodeValue = raw.replace(t, v);
    };
    const attr = (el) => {
      for (const a of ['placeholder', 'aria-label', 'title']) {
        const v = el.getAttribute?.(a);
        if (v && d.get(v.trim())) el.setAttribute(a, d.get(v.trim()));
      }
    };
    const walk = (root) => {
      if (root.nodeType === 3) { tr(root); return; }
      if (root.nodeType !== 1 || SKIP.has(root.tagName)) return;
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) tr(n);
      attr(root);
      root.querySelectorAll?.('[placeholder],[aria-label],[title]').forEach(attr);
    };
    walk(document.body);
    const mo = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'characterData') tr(m.target);
        else if (m.type === 'attributes') attr(m.target);
        else m.addedNodes.forEach(walk);
      }
    });
    mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'aria-label', 'title'] });
    document.documentElement.lang = lang;
    return () => { mo.disconnect(); document.documentElement.lang = 'en'; };
  }, [lang]);
  return null;
}
