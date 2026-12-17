'use client';
// The driver's trip pass on his own phone, opened from a WhatsApp or SMS link. Big type, his language.
import { use, useEffect, useState } from 'react';
import { Phone, ShieldAlert } from 'lucide-react';
import { Plate } from '@/components/ui';

export default function PassLink({ params }) {
  const { token } = use(params);
  const [d, setD] = useState(null);
  const [lang, setLang] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    fetch(`/api/public/pass/${token}${lang ? `?lang=${lang}` : ''}`).then(async (r) => { const j = await r.json(); if (r.ok) setD(j); else setError(j.error || 'This link does not work.'); }).catch(() => setError('No signal. Try again.'));
  }, [token, lang]);
  if (error) return <main className="page narrow"><div className="card"><h1>Trip pass</h1><p className="err">{error}</p></div></main>;
  if (!d) return <main className="page narrow"><p className="empty">…</p></main>;
  const t = d.labels;
  return (
    <main className="page narrow col pass-pub">
      <div className="seg" style={{ alignSelf: 'flex-end' }}>{[['hi', 'हिंदी'], ['bn', 'বাংলা'], ['en', 'English']].map(([k, l]) => <button key={k} type="button" className={d.language === k ? 'on' : ''} onClick={() => setLang(k)}>{l}</button>)}</div>
      <div className="card col">
        <p className="small muted">{d.companyName}</p>
        <h1 style={{ fontSize: '1.5rem' }}>{t.pass} <span className="num">{d.tripNo}</span></h1>
        <Plate value={d.plate} large />
        <dl className="kv" style={{ fontSize: '1.05rem' }}>
          <dt>{t.to}</dt><dd><b>{d.toName}</b></dd>
          <dt>{t.load}</dt><dd>{d.materialName}</dd>
        </dl>
        {d.code ? <div className="pass-code"><small>{t.code}</small><b className="num">{d.code}</b></div> : null}
      </div>
      <div className="card col">
        <h2>{t.rest}</h2>
        {d.rest.length ? d.rest.map((r) => <p key={r.name}>• <b>{r.name}</b> · {r.km} km{r.maxMinutes ? ` · ${t.upto} ${r.maxMinutes} ${t.min}` : ''}</p>) : <p>{t.none}</p>}
        <p className="small" style={{ whiteSpace: 'pre-line' }}>{t.rules}: {d.rules}</p>
      </div>
      <div className="row">
        {d.controlRoomPhone ? <a className="btn big grow" href={`tel:${d.controlRoomPhone}`}><Phone size={18} />{t.help}</a> : null}
        {d.sosNumber ? <a className="btn red big grow" href={`tel:${d.sosNumber}`}><ShieldAlert size={18} />SOS</a> : null}
      </div>
      {d.sosNumber ? <p className="small muted">{t.sos}: <b className="num">{d.sosNumber}</b></p> : null}
    </main>
  );
}
