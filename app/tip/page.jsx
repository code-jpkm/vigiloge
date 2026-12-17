'use client';
// Anonymous tip form. Anyone can report theft here without signing in and without giving a name.
import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';

const TEXT = {
  en: { title: 'Report theft, without giving your name', what: 'What did you see?', plate: 'Vehicle number (if you know it)', place: 'Where?', contact: 'Phone number, only if you want to be called back', send: 'Send the report', done: 'Thank you. Your report has reached the owner. Nothing about you was saved.', hint: 'Who, what, where and when. For example: coal taken off a truck behind the dhaba near the bridge at night.', code: 'Type the numbers in the picture', again: 'Send another report', safe: 'No name, phone or address is recorded unless you write it yourself.' },
  hi: { title: 'चोरी की सूचना दें, नाम बताए बिना', what: 'आपने क्या देखा?', plate: 'गाड़ी नंबर (अगर पता हो)', place: 'कहाँ?', contact: 'फ़ोन नंबर, केवल तब जब आप चाहें कि आपको कॉल किया जाए', send: 'सूचना भेजें', done: 'धन्यवाद। आपकी सूचना मालिक तक पहुँच गई है। आपके बारे में कुछ भी सहेजा नहीं गया।', hint: 'कौन, क्या, कहाँ और कब।', code: 'तस्वीर में दिए अंक लिखें', again: 'एक और सूचना भेजें', safe: 'जब तक आप खुद न लिखें, कोई नाम, फ़ोन या पता दर्ज नहीं होता।' },
  bn: { title: 'নাম না জানিয়ে চুরির খবর দিন', what: 'আপনি কী দেখেছেন?', plate: 'গাড়ির নম্বর (জানা থাকলে)', place: 'কোথায়?', contact: 'ফোন নম্বর, শুধু যদি চান আপনাকে ফোন করা হোক', send: 'খবর পাঠান', done: 'ধন্যবাদ। আপনার খবর মালিকের কাছে পৌঁছেছে। আপনার সম্পর্কে কিছুই রাখা হয়নি।', hint: 'কে, কী, কোথায় এবং কখন।', code: 'ছবির সংখ্যাগুলি লিখুন', again: 'আরেকটি খবর পাঠান', safe: 'আপনি নিজে না লিখলে কোনো নাম, ফোন বা ঠিকানা রাখা হয় না।' },
};

export default function Tip() {
  const [lang, setLang] = useState('hi');
  const [f, setF] = useState({ text: '', plate: '', place: '', contact: '', captcha: '' });
  const [cap, setCap] = useState(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const t = TEXT[lang];
  const newCap = () => fetch('/api/public/captcha').then((r) => r.json()).then(setCap).catch(() => {});
  useEffect(() => { newCap(); }, []);
  const send = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/public/tip', { method: 'POST', headers: { 'content-type': 'application/json', 'x-vigilode': '1' }, body: JSON.stringify({ ...f, captchaToken: cap?.token }) });
      const j = await r.json();
      if (!r.ok) { setError(j.error || 'Could not send. Try again.'); if (j.captcha) { setF((x) => ({ ...x, captcha: '' })); newCap(); } } else setSent(true);
    } catch { setError('No connection. Try again.'); }
    setBusy(false);
  };
  return (
    <main className="page narrow" style={{ paddingTop: 30 }}>
      <div className="row" style={{ marginBottom: 14 }}><span className="logo-mark"><ShieldCheck size={22} /></span><b style={{ fontSize: '1.2rem' }}>Vigilode</b><span className="grow" />
        <div className="seg">{[['hi', 'हिन्दी'], ['bn', 'বাংলা'], ['en', 'English']].map(([k, l]) => <button key={k} type="button" className={lang === k ? 'on' : ''} onClick={() => setLang(k)}>{l}</button>)}</div>
      </div>
      <div className="card col">
        <h1 style={{ fontSize: '1.5rem' }}>{t.title}</h1>
        {sent ? (
          <><div className="banner green">{t.done}</div><button className="btn ghost" onClick={() => { setSent(false); setF({ text: '', plate: '', place: '', contact: '', captcha: '' }); newCap(); }}>{t.again}</button></>
        ) : (
          <form className="col" onSubmit={send}>
            <p className="small muted">{t.safe}</p>
            <label className="field"><span>{t.what}</span><textarea value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} placeholder={t.hint} style={{ minHeight: 130 }} required /></label>
            <div className="grid g2">
              <label className="field"><span>{t.plate}</span><input type="text" className="num" value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value })} /></label>
              <label className="field"><span>{t.place}</span><input type="text" value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} /></label>
            </div>
            <label className="field"><span>{t.contact}</span><input type="text" value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} /></label>
            {cap && !cap.off ? (
              <div className="row"><div dangerouslySetInnerHTML={{ __html: cap.svg }} /><label className="field grow"><span>{t.code}</span><input type="text" className="num" inputMode="numeric" value={f.captcha} onChange={(e) => setF({ ...f, captcha: e.target.value })} required /></label></div>
            ) : null}
            {error ? <p className="err" role="alert">{error}</p> : null}
            <button className="btn amber big" disabled={busy || f.text.trim().length < 20}>{busy ? '…' : t.send}</button>
          </form>
        )}
      </div>
    </main>
  );
}
