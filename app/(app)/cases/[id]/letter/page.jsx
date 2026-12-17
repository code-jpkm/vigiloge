'use client';
// A ready letter from a case file: a complaint to the police station (asking for an FIR) or a claim
// intimation to the insurer. Filled from the case and the trip's evidence; every line can be edited
// on the screen before printing, and the evidence pack is attached from the case page.
import { use, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Printer } from 'lucide-react';
import { api, useMe } from '@/components/api';
import { dayTime, kg, rupees } from '@/lib/format';
import { formatPlate } from '@/lib/plates';

function draft(kind, d, me) {
  const c = d.case, t = d.trip || {};
  const company = d.companyName || '[Company name]';
  const lossKg = c.lossKg || t.unload?.shortKg || 0;
  const lossRs = c.lossRs || Math.round((lossKg / 1000) * (d.ratePerTonne || 0));
  const flags = (t.flags || []).filter((f) => !f.void && ['CRITICAL', 'ALERT'].includes(f.severity));
  const stops = (d.stops || []).filter((s) => ['UNEXPLAINED', 'OVERSTAY', 'RED'].includes(s.verdict));
  const facts = [
    `Trip ${t.tripNo}: vehicle ${formatPlate(t.plate)}, driver ${t.driverName} (${t.driverPhone}), transporter ${t.transporterName || '-'}.`,
    `Loaded at ${t.fromName} with ${kg(t.weights?.netKg)} of ${t.materialName}${t.weights?.slipNo ? ` (weighbridge slip ${t.weights.slipNo})` : ''}; left at ${dayTime(t.startedAt)}.`,
    t.unload?.at ? `Weighed at ${t.toName} on ${dayTime(t.unload.at)}: received ${kg(t.unload.netKg)}, short by ${kg(t.unload.shortKg)} (${t.unload.shortPct}%).` : `The vehicle did not deliver the material to ${t.toName}.`,
    ...stops.slice(0, 6).map((s) => `The GPS tracker shows the vehicle stopped without permission at ${s.lat?.toFixed?.(5)}, ${s.lon?.toFixed?.(5)} on ${dayTime(s.startAt)} for ${s.minutes || '?'} minutes.`),
    ...flags.slice(0, 6).map((f) => `${dayTime(f.at)}: ${f.text}.`),
  ];
  if (kind === 'police') {
    return {
      to: 'To\nThe Officer-in-Charge\n[Name of the police station]\n[District]',
      subject: `Complaint of theft of ${t.materialName} in transit from vehicle ${formatPlate(t.plate)} (trip ${t.tripNo}) and request to register an FIR`,
      body: [
        'Sir / Madam,',
        `I write on behalf of ${company} to report the theft of ${t.materialName} that was being carried for us. The facts recorded by our tracking system are:`,
        ...facts.map((f, i) => `${i + 1}. ${f}`),
        `The loss is about ${kg(lossKg)}${lossRs ? `, worth about ${rupees(lossRs)}` : ''}. We believe the material was taken out of the vehicle on the way, with the knowledge of the persons in charge of it.`,
        'I request you to register an FIR under the relevant sections of law and investigate. Copies of the GPS record, the stop list, the weighbridge slips and the photographs taken at loading and unloading are enclosed, and we will give any further help you need.',
      ],
      close: `Yours faithfully,\n\n\n${me?.user?.name || '[Name]'}\nFor ${company}\n[Phone]\n\nEnclosed: evidence pack of case ${c.caseNo}`,
    };
  }
  return {
    to: 'To\nThe Claims Manager\n[Insurance company]\n[Branch address]',
    subject: `Intimation of loss in transit: policy [policy number], vehicle ${formatPlate(t.plate)}, trip ${t.tripNo}`,
    body: [
      'Dear Sir / Madam,',
      `We hereby inform you of a loss of cargo in transit covered under the above policy held by ${company}.`,
      ...facts.map((f, i) => `${i + 1}. ${f}`),
      `Estimated loss: ${kg(lossKg)}${lossRs ? ` worth about ${rupees(lossRs)}` : ''}.${c.firNo ? ` The matter has been reported to the police (FIR ${c.firNo}).` : ' The matter is being reported to the police.'}`,
      'Please register the claim and appoint a surveyor. The GPS record, stop list, weighbridge slips, photographs and our case notes are enclosed.',
    ],
    close: `Yours faithfully,\n\n\n${me?.user?.name || '[Name]'}\nFor ${company}\n\nEnclosed: evidence pack of case ${c.caseNo}`,
  };
}

export default function Letter({ params }) {
  const { id } = use(params);
  const me = useMe();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState('police');
  useEffect(() => { setKind(new URLSearchParams(window.location.search).get('kind') === 'insurance' ? 'insurance' : 'police'); api(`/api/cases/${id}`).then(setD).catch((e) => setError(e.message)); }, [id]);
  const L = useMemo(() => (d ? draft(kind, d, me) : null), [d, kind, me]);
  if (error) return <main className="page"><p className="err">{error}</p></main>;
  if (!L) return <main className="page"><p className="empty">Loading…</p></main>;
  const today = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <main className="page doc" style={{ maxWidth: 860 }}>
      <div className="row no-print" style={{ marginBottom: 12 }}>
        <button className="btn amber" onClick={() => window.print()}><Printer size={16} />Print or save as PDF</button>
        <div className="seg">{[['police', 'Police (FIR)'], ['insurance', 'Insurance claim']].map(([k, l]) => <button key={k} type="button" className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{l}</button>)}</div>
        <span className="grow" />
        <span className="small muted">Click any line to change it before printing.</span>
        <Link className="btn ghost" href={`/cases/${id}`}>Back to the case</Link>
      </div>
      <div className="paper letter" contentEditable suppressContentEditableWarning key={kind}>
        <p style={{ textAlign: 'right' }}>{today}</p>
        <p style={{ whiteSpace: 'pre-line' }}>{L.to}</p>
        <p><b>Subject: {L.subject}</b></p>
        {L.body.map((x, i) => <p key={i}>{x}</p>)}
        <p style={{ whiteSpace: 'pre-line', marginTop: 28 }}>{L.close}</p>
      </div>
    </main>
  );
}
