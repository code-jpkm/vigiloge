// One trip: its trace on the map, the people, the weights at both ends, the papers and what happened, in order.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Linking, Pressable } from 'react-native';
import LiveMap from '../map/LiveMap';
import { TRUCK } from '../map/mapHtml';
import { Screen, Card, T, Plate, Chip, Row, Section, Busy, ErrorBox, IconBtn, Btn, Icon, Label } from '../components/ui';
import { api } from '../api';
import { useSession } from '../session';
import { ROOM } from '../roles';
import { C, SEV, STATUS, alpha } from '../theme';
import { kg, when, clock, minutes, plateText, day, callable } from '../format';

const VERDICT = { REST: ['Rest stop', C.green], CHECKPOST: ['Check-post', C.blue], NOENTRY: ['No-entry wait', C.amber], ALLOWED: ['Allowed stop', C.green], RED: ['Stop in a red area', C.red], OVERSTAY: ['Stayed too long', C.amber], UNEXPLAINED: ['Unexplained stop', C.red] };

export default function TripScreen({ route, navigation }) {
  const { me, config } = useSession();
  const [d, setD] = useState(null);
  const [routeLine, setRouteLine] = useState(null);
  const [err, setErr] = useState('');
  const id = route.params.id;
  const load = useCallback(async () => {
    try {
      setD(await api(`/api/trips/${id}`));
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }, [id]);
  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!d?.trip?.routeId || !ROOM.includes(me.role)) return;
    api('/api/places').then((p) => setRouteLine(p.routes.find((r) => r._id === d.trip.routeId)?.points || null)).catch(() => {});
  }, [d?.trip?.routeId]);

  const t = d?.trip;
  const trace = useMemo(() => (t ? {
    route: routeLine || undefined,
    track: d.track || [],
    stops: (d.stops || []).map((s) => ({ lat: s.lat, lon: s.lon, label: `${VERDICT[s.verdict]?.[0] || 'Stop'} · ${s.minutes} min`, color: VERDICT[s.verdict]?.[1] || C.amber })),
    from: t.from, to: t.to,
  } : null), [t, d?.track, d?.stops, routeLine]);
  const truck = t?.lastPos?.lat != null && !['COMPLETED', 'CANCELLED'].includes(t.status) ? [{ id: t._id, lat: t.lastPos.lat, lon: t.lastPos.lon, course: t.lastPos.course || 0, color: t.flagged ? TRUCK.flag : TRUCK.ok, tag: plateText(t.plate) }] : null;

  const events = useMemo(() => {
    if (!t) return [];
    const ev = [];
    if (t.createdAt) ev.push([t.createdAt, 'cube-outline', C.muted, `Loaded at ${t.fromName}${t.createdByName ? ` by ${t.createdByName}` : ''}`]);
    if (t.startedAt) ev.push([t.startedAt, 'navigate', C.green, `Left ${t.fromName}`]);
    for (const s of d.stops || []) ev.push([s.startAt, 'pause-circle', VERDICT[s.verdict]?.[1] || C.amber, `${VERDICT[s.verdict]?.[0] || 'Stop'}${s.zoneName ? ` at ${s.zoneName}` : ''} · ${s.minutes} min`]);
    for (const a of d.alerts || []) ev.push([a.at || a.createdAt, 'notifications', SEV[a.severity]?.color || C.amber, a.title, a.closeNote]);
    if (t.arrival?.at) ev.push([t.arrival.at, 'flag', C.blue, `Reached ${t.toName}`]);
    if (t.receive?.at) ev.push([t.receive.at, 'enter-outline', C.blue, `Received${t.receive.byName ? ` by ${t.receive.byName}` : ''}`]);
    if (t.inspection?.done) ev.push([t.inspection.at, 'eye', t.inspection.verdict === 'SUSPECT' ? C.red : C.green, `Inspection: ${t.inspection.verdict === 'SUSPECT' ? 'suspect' : 'clear'}`, t.inspection.remarks]);
    if (t.unload?.at) ev.push([t.unload.at, 'scale', t.unload.withinTolerance === false ? C.red : C.green, `Weighed after unloading: ${kg(t.unload.netKg)}${t.unload.shortKg > 0 ? ` (short ${kg(t.unload.shortKg)})` : ''}`]);
    if (t.completedAt) ev.push([t.completedAt, 'checkmark-done', C.muted, 'Trip completed']);
    return ev.filter((e) => e[0]).sort((x, y) => +new Date(x[0]) - +new Date(y[0]));
  }, [t, d?.stops, d?.alerts]);

  if (!t) {
    return (
      <Screen title="Trip" left={<IconBtn icon="arrow-back" onPress={() => navigation.goBack()} label="Back" />}>
        {err ? <ErrorBox text={err} onRetry={load} /> : <Busy />}
      </Screen>
    );
  }
  const st = STATUS[t.status] || { label: t.status, color: C.muted };
  const w = t.weights || {}, u = t.unload || {};
  const over = u.withinTolerance === false;
  return (
    <Screen
      title={t.tripNo}
      sub={`${t.fromName} → ${t.toName}`}
      left={<IconBtn icon="arrow-back" onPress={() => navigation.goBack()} label="Back" />}
      right={<IconBtn icon="open-outline" onPress={() => navigation.navigate('Web', { path: `/trips/${t._id}`, title: t.tripNo })} label="Full page" />}
      onRefresh={load}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
        <Plate plate={t.plate} size="l" />
        <View style={{ gap: 6 }}>
          <Chip color={st.color}>{st.label}</Chip>
          {t.flagged ? <Chip color={C.red}>Flagged</Chip> : null}
        </View>
      </View>

      {t.flags?.length ? (
        <Card style={{ backgroundColor: 'rgba(120,36,26,0.6)', borderColor: alpha(C.red, 0.4) }}>
          <T size={14} weight="s">This trip was flagged</T>
          {t.flags.filter((f) => !f.void).map((f, i) => <T key={i} size={13} color={C.ink2} style={{ marginTop: 3 }}>• {clock(f.at)} · {f.text}</T>)}
        </Card>
      ) : null}

      {t.risk?.reasons?.length ? (
        <Card>
          <T size={13.5} weight="m">{t.risk.level === 'HIGH' ? 'High' : t.risk.level === 'MEDIUM' ? 'Medium' : 'Low'}-risk trip, judged before it started</T>
          {t.risk.reasons.map((r, i) => <T key={i} size={12.5} color={C.muted} style={{ marginTop: 2 }}>• {r}</T>)}
        </Card>
      ) : null}

      <Card style={{ padding: 0, height: 260 }}>
        <LiveMap tileUrl={config.tileUrl} trace={trace} trucks={truck} />
      </Card>

      <Card>
        <Row k="Driver">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <T size={14} style={{ flex: 1 }}>{t.driverName}</T>
            {callable(t) ? <Pressable onPress={() => Linking.openURL(`tel:${callable(t)}`)} hitSlop={8}><Icon name="call" size={18} color={C.primary2} /></Pressable> : null}
          </View>
        </Row>
        {t.transporterName ? <Row k="Transporter" v={t.transporterName} /> : null}
        {t.deviceCode ? <Row k="Tracker" v={`${t.deviceCode}${d.device?.battery != null ? ` · battery ${d.device.battery}%` : ''}`} /> : null}
        {t.startedAt ? <Row k="Started" v={`${day(t.startedAt)}, ${clock(t.startedAt)}`} /> : null}
        {t.expectedMinutes ? <Row k="Expected" v={`${t.etaAt ? clock(t.etaAt) : ''} (${minutes(t.expectedMinutes)}, ${t.distanceKm || '?'} km)`} /> : null}
        {t.counts ? <Row k="On the road" v={`${t.counts.stops || 0} stops · ${t.counts.alerts || 0} alerts · ${t.counts.km || 0} km`} /> : null}
        {t.sealNo ? <Row k="Seal" v={`${t.sealNo}${t.seal?.seen ? (t.seal.ok ? ' · matched at the gate' : ` · arrived as ${t.seal.seen}`) : ''}`} last /> : <View />}
      </Card>

      <Section title={`Weights · ${t.materialName || ''}`}>
        <Card>
          <View style={{ flexDirection: 'row', paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: C.line }}>
            <View style={{ flex: 1.1 }} />
            <Label style={{ flex: 1, textAlign: 'right' }}>Loaded</Label>
            <Label style={{ flex: 1, textAlign: 'right' }}>Unloaded</Label>
          </View>
          {[['Gross', w.grossKg, u.grossKg], ['Tare (empty)', w.tareKg, u.tareKg], ['Net', w.netKg, u.netKg]].map(([k, a, b], i) => (
            <View key={k} style={{ flexDirection: 'row', paddingVertical: 9, borderBottomWidth: i === 2 ? 0 : 1, borderBottomColor: C.line }}>
              <T size={13.5} weight={i === 2 ? 's' : 'r'} style={{ flex: 1.1 }}>{k}</T>
              <T size={13.5} weight={i === 2 ? 's' : 'r'} style={{ flex: 1, textAlign: 'right' }}>{a != null ? kg(a) : '—'}</T>
              <T size={13.5} weight={i === 2 ? 's' : 'r'} style={{ flex: 1, textAlign: 'right' }}>{b != null ? kg(b) : '—'}</T>
            </View>
          ))}
          {u.shortKg != null ? <T size={13.5} weight="m" color={over ? C.red : C.green} style={{ marginTop: 10 }}>{u.shortKg > 0 ? `Short by ${kg(u.shortKg)} (${u.shortPct}%)` : 'Nothing short'} · allowed {t.tolerancePct ?? 0.5}%{over ? ' · OVER THE LIMIT' : ''}</T> : null}
        </Card>
      </Section>

      {t.docs?.challanNo || t.docs?.ewayNo || t.recovery?.kg > 0 ? (
        <Section title="Papers">
          <Card>
            {t.docs?.challanNo ? <Row k="Challan" v={t.docs.challanNo} /> : null}
            {t.docs?.ewayNo ? <Row k="E-way bill" v={`${t.docs.ewayNo}${t.docs.ewayValidTill ? ` · valid till ${day(t.docs.ewayValidTill)} ${clock(t.docs.ewayValidTill)}` : ''}`} /> : null}
            {t.quality?.grade ? <Row k="Quality" v={`grade ${t.quality.grade}${t.quality.moisturePct != null ? ` · moisture ${t.quality.moisturePct}%` : ''}`} /> : null}
            {t.recovery?.kg > 0 ? <Row k="Recovery" v={`${kg(t.recovery.kg)} beyond the limit · ₹${Number(t.recovery.amount || 0).toLocaleString('en-IN')} · ${String(t.recovery.status || '').toLowerCase()}${t.recovery.noteNo ? ` · ${t.recovery.noteNo}` : ''}`} last /> : <View />}
          </Card>
        </Section>
      ) : null}

      <Section title="What happened">
        <Card>
          {events.map(([at, icon, color, text, extra], i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 10, paddingVertical: 7 }}>
              <T size={12} color={C.faint} style={{ width: 42, marginTop: 1 }}>{clock(at)}</T>
              <Icon name={icon} size={16} color={color} style={{ marginTop: 2 }} />
              <View style={{ flex: 1 }}>
                <T size={13.5} color={C.ink}>{text}</T>
                {extra ? <T size={12} color={C.muted}>{extra}</T> : null}
              </View>
            </View>
          ))}
        </Card>
      </Section>

      <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
        <Btn title="Full page" icon="open-outline" kind="ghost" onPress={() => navigation.navigate('Web', { path: `/trips/${t._id}`, title: t.tripNo })} style={{ flex: 1 }} />
        {callable(t) ? <Btn title="Call driver" icon="call" onPress={() => Linking.openURL(`tel:${callable(t)}`)} style={{ flex: 1 }} /> : null}
      </View>
    </Screen>
  );
}
