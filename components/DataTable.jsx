'use client';
// A table that sorts by any column (click its title), filters as you type, lets each person choose the
// columns they want (remembered on this device) and downloads exactly what is on screen as a CSV file.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, Download, Search } from 'lucide-react';

const text = (v) => (v == null ? '' : v instanceof Date ? v.toISOString() : String(v));
const csvCell = (v) => {
  const s = text(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * columns: [{ key, label, cell(row), value(row) for sorting and filtering, csv(row), right, nowrap, hidden, sort: false }]
 */
export default function DataTable({ id, rows, columns, onRow, empty = 'Nothing to show.', loading, csvName, tools, page = 100, rowClass }) {
  const [sort, setSort] = useState(null);
  const [q, setQ] = useState('');
  const [hide, setHide] = useState(() => new Set(columns.filter((c) => c.hidden).map((c) => c.key)));
  const [colsOpen, setColsOpen] = useState(false);
  const [limit, setLimit] = useState(page);
  const menu = useRef(null);

  useEffect(() => {
    try {
      const v = JSON.parse(window.localStorage.getItem(`vgl_cols_${id}`) || 'null');
      if (Array.isArray(v)) setHide(new Set(v));
    } catch { /* ignore */ }
  }, [id]);
  useEffect(() => {
    if (!colsOpen) return undefined;
    const off = (e) => { if (!menu.current?.contains(e.target)) setColsOpen(false); };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, [colsOpen]);
  useEffect(() => setLimit(page), [q, sort, page]);

  const toggle = (k) => {
    const next = new Set(hide);
    if (next.has(k)) next.delete(k); else next.add(k);
    setHide(next);
    try { window.localStorage.setItem(`vgl_cols_${id}`, JSON.stringify([...next])); } catch { /* ignore */ }
  };
  const shownCols = columns.filter((c) => !hide.has(c.key));
  const val = (c, r) => (c.value ? c.value(r) : r[c.key]);

  const view = useMemo(() => {
    let out = rows || [];
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) {
      out = out.filter((r) => {
        const hay = columns.map((c) => text(c.csv ? c.csv(r) : val(c, r))).join(' ').toLowerCase();
        return words.every((w) => hay.includes(w));
      });
    }
    if (sort) {
      const c = columns.find((x) => x.key === sort.key);
      if (c) {
        out = [...out].sort((a, b) => {
          const x = val(c, a), y = val(c, b);
          if (x == null || x === '') return 1;
          if (y == null || y === '') return -1;
          const n = typeof x === 'number' && typeof y === 'number' ? x - y : x instanceof Date || y instanceof Date ? +new Date(x) - +new Date(y) : text(x).localeCompare(text(y), 'en', { numeric: true });
          return sort.dir === 'asc' ? n : -n;
        });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, sort, columns]);

  const clickSort = (c) => {
    if (c.sort === false) return;
    setSort((s) => (!s || s.key !== c.key ? { key: c.key, dir: 'asc' } : s.dir === 'asc' ? { key: c.key, dir: 'desc' } : null));
  };
  const download = () => {
    const lines = [shownCols.map((c) => csvCell(c.label)).join(',')];
    for (const r of view) lines.push(shownCols.map((c) => csvCell(c.csv ? c.csv(r) : val(c, r))).join(','));
    const blob = new Blob([`﻿${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${csvName || id}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <div className="dt">
      <div className="dt-bar">
        <label className="dt-search"><Search size={15} /><input type="search" placeholder="Filter these rows" value={q} onChange={(e) => setQ(e.target.value)} data-testid={`dt-q-${id}`} /></label>
        {tools}
        <span className="grow" />
        <span className="small muted num">{view.length === (rows || []).length ? `${view.length} rows` : `${view.length} of ${(rows || []).length}`}</span>
        <div ref={menu} style={{ position: 'relative' }}>
          <button type="button" className="btn ghost sm" onClick={() => setColsOpen((v) => !v)}><Columns3 size={14} />Columns</button>
          {colsOpen ? (
            <div className="menu dt-cols">
              {columns.map((c) => <label key={c.key} className="check"><input type="checkbox" checked={!hide.has(c.key)} onChange={() => toggle(c.key)} />{c.label || c.key}</label>)}
            </div>
          ) : null}
        </div>
        <button type="button" className="btn ghost sm" onClick={download} disabled={!view.length}><Download size={14} />CSV</button>
      </div>
      <div className="card scroll-x dt-wrap" style={{ padding: 0 }}>
        <table className="t">
          <thead>
            <tr>
              {shownCols.map((c) => (
                <th key={c.key} className={`${c.right ? 'right ' : ''}${c.sort === false ? '' : 'sortable'}`} onClick={() => clickSort(c)} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  {c.label}
                  {c.sort === false ? null : sort?.key === c.key ? (sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ArrowUpDown size={12} className="dt-idle" />}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading && !rows ? Array.from({ length: 6 }, (_, i) => (
              <tr key={`s${i}`} className="skel-row">{shownCols.map((c) => <td key={c.key}><i className="skel" /></td>)}</tr>
            )) : view.slice(0, limit).map((r, i) => (
              <tr key={r._id || r.id || r.seq || i} className={`${onRow ? 'click' : ''} ${rowClass ? rowClass(r) : ''}`} onClick={onRow ? () => onRow(r) : undefined}>
                {shownCols.map((c) => <td key={c.key} className={`${c.right ? 'right num ' : ''}${c.nowrap ? 'nowrap ' : ''}${c.className || ''}`}>{c.cell ? c.cell(r) : text(val(c, r))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {rows && !view.length ? <p className="empty">{q ? 'No row matches the filter.' : empty}</p> : null}
      </div>
      {view.length > limit ? <p style={{ marginTop: 10 }}><button type="button" className="btn ghost" onClick={() => setLimit((n) => n + page)}>Show {Math.min(page, view.length - limit)} more</button></p> : null}
    </div>
  );
}
