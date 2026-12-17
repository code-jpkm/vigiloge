'use client';
// The rules briefing as a recording, in Hindi, Bengali and English. An admin records it once (or uploads a sound
// file); at loading it is played to the driver in his language, and the loader ticks that he heard it.
import { useEffect, useRef, useState } from 'react';
import { Mic, Play, Square, Upload, Volume2 } from 'lucide-react';
import { api } from './api';
import { toast } from './Toaster';

const LANGS = [['hi', 'Hindi'], ['bn', 'Bengali'], ['en', 'English']];
const toDataUrl = (blob) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });

function Recorder({ lang, label, current, onSaved }) {
  const [rec, setRec] = useState(null);
  const [secs, setSecs] = useState(0);
  const file = useRef(null);
  const started = useRef(0);
  const save = async (blob, seconds, live) => {
    try {
      await api(`/api/briefing/${lang}`, { method: 'POST', body: { data: await toDataUrl(blob), seconds, live } });
      toast(`${label} briefing saved.`);
      onSaved();
    } catch (e) { toast(e.message, 'error'); }
  };
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const m = new MediaRecorder(stream);
      const parts = [];
      m.ondataavailable = (e) => parts.push(e.data);
      m.onstop = () => { stream.getTracks().forEach((t) => t.stop()); save(new Blob(parts, { type: m.mimeType || 'audio/webm' }), Math.round((Date.now() - started.current) / 1000), true); };
      started.current = Date.now();
      m.start();
      setRec(m);
      const t = setInterval(() => { setSecs(Math.round((Date.now() - started.current) / 1000)); if (m.state !== 'recording') clearInterval(t); }, 500);
    } catch { toast('The microphone could not be opened. Allow it for this site.', 'error'); }
  };
  const stop = () => { rec?.stop(); setRec(null); setSecs(0); };
  return (
    <div className="listrow">
      <b style={{ width: 70 }}>{label}</b>
      {current?.at ? <audio controls preload="none" src={`/api/briefing/${lang}/audio?v=${+new Date(current.at)}`} style={{ height: 36, maxWidth: 260 }} /> : <span className="small muted grow">Not recorded yet</span>}
      <span className="grow" />
      {rec ? <button type="button" className="btn sm red" onClick={stop}><Square size={14} />Stop ({secs}s)</button> : <button type="button" className="btn sm ghost" onClick={start}><Mic size={14} />Record</button>}
      <input ref={file} type="file" accept="audio/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) save(f, 0, false); e.target.value = ''; }} />
      <button type="button" className="btn sm ghost" onClick={() => file.current?.click()}><Upload size={14} />Upload</button>
    </div>
  );
}

export function BriefingRecorder() {
  const [items, setItems] = useState({});
  const load = () => api('/api/briefing').then((r) => setItems(r.items || {})).catch(() => {});
  useEffect(() => { load(); }, []);
  return (
    <div className="card col gap-s">
      <h2>Recorded rules briefing</h2>
      <p className="small muted">Speak the rules once in each language: where trucks may stop, that the trip is tracked and the calls recorded, what to do in trouble. At loading it is played to the driver in his language.</p>
      {LANGS.map(([k, l]) => <Recorder key={k} lang={k} label={l} current={items[k]} onSaved={load} />)}
    </div>
  );
}

export function BriefingPlayer({ tripId, onDone }) {
  const [items, setItems] = useState(null);
  const [played, setPlayed] = useState('');
  useEffect(() => { api('/api/briefing').then((r) => setItems(r.items || {})).catch(() => setItems({})); }, []);
  if (!items || !Object.keys(items).length) return null;
  const tick = async () => {
    try { await api(`/api/trips/${tripId}/briefed`, { method: 'POST', body: { lang: played, heard: true } }); toast('Briefing noted.'); onDone?.(); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <div className="row gap-s" style={{ alignItems: 'center' }}>
      <span className="small"><Volume2 size={14} style={{ verticalAlign: -2 }} /> Play the rules to the driver:</span>
      {LANGS.filter(([k]) => items[k]).map(([k, l]) => <button key={k} type="button" className={`btn sm ${played === k ? '' : 'ghost'}`} onClick={() => { new Audio(`/api/briefing/${k}/audio`).play().catch(() => toast('Tap again to play.', 'warn')); setPlayed(k); }}><Play size={13} />{l}</button>)}
      {played ? <button type="button" className="btn sm green" onClick={tick}>He has heard it</button> : null}
    </div>
  );
}
