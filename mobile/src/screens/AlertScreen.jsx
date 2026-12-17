// One alert: where it happened, what the driver said, and the decisions: take it up, call, send a patrol, close.
import { useEffect, useState } from 'react';
import { View, Linking, Pressable, Modal } from 'react-native';
import LiveMap from '../map/LiveMap';
import { TRUCK } from '../map/mapHtml';
import { Screen, Card, T, Plate, Chip, Btn, IconBtn, Field, Label, Row, ErrorBox, Icon, Section, Backdrop } from '../components/ui';
import { api } from '../api';
import { useSession } from '../session';
import { ACT } from '../roles';
import { C, SEV, OUTCOME, alpha } from '../theme';
import { ago, when, plateText, callable } from '../format';

const REASON = { JAM: 'Traffic jam', POLICE: 'Police or check', BREAKDOWN: 'Breakdown', MEAL: 'Food or rest', OTHER: 'Something else' };

export default function AlertScreen({ route, navigation }) {
  const { me, config } = useSession();
  const [a, setA] = useState(route.params.alert);
  const [trip, setTrip] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [outcome, setOutcome] = useState('');
  const [note, setNote] = useState('');
  const [patrols, setPatrols] = useState(null);
  const can = ACT.includes(me.role) && a.status !== 'CLOSED';
  const sev = SEV[a.severity] || SEV.ALERT;

  useEffect(() => {
    if (a.tripId) api(`/api/trips/${a.tripId}`).then((r) => setTrip(r.trip)).catch(() => {});
  }, [a.tripId]);

  const act = async (what, path, body) => {
    setBusy(what);
    setErr('');
    try {
      const r = await api(path, { method: 'POST', body: body || {} });
      if (r?.item) setA(r.item);
      return r;
    } catch (e) {
      setErr(e.message);
      return null;
    } finally {
      setBusy('');
    }
  };
  const close = async () => {
    if (!outcome) return setErr('Choose what it turned out to be.');
    if (note.trim().length < 5) return setErr('Write a few words about what you found (at least 5 letters).');
    const r = await act('close', `/api/alerts/${a._id}/close`, { outcome, note: note.trim() });
    if (r) navigation.goBack();
  };
  const openPatrols = async () => {
    setErr('');
    try {
      const r = await api(`/api/patrol/users?alertId=${a._id}`);
      setPatrols(r.items || []);
    } catch (e) {
      setErr(e.message);
    }
  };

  const here = a.lat != null ? { lat: a.lat, lon: a.lon } : null;
  const truck = trip?.lastPos?.lat != null ? [{ id: trip._id, lat: trip.lastPos.lat, lon: trip.lastPos.lon, course: trip.lastPos.course || 0, color: a.severity === 'CRITICAL' ? TRUCK.crit : TRUCK.flag, tag: plateText(trip.plate) }] : null;
  const trace = here || truck ? { stops: here ? [{ lat: here.lat, lon: here.lon, label: a.title, color: sev.color }] : [], here: truck ? { lat: truck[0].lat, lon: truck[0].lon } : null } : null;
  const phone = callable(trip);

  return (
    <Screen
      title="Alert"
      sub={a.tripNo || ''}
      left={<IconBtn icon="arrow-back" onPress={() => navigation.goBack()} label="Back" />}
      right={a.tripId ? <IconBtn icon="git-commit" onPress={() => navigation.navigate('Trip', { id: a.tripId })} label="Open the trip" /> : null}
    >
      <Card tone={sev.color}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Chip color={sev.color}>{sev.label}</Chip>
          <Chip color={a.status === 'CLOSED' ? C.muted : a.status === 'ACCEPTED' ? C.blue : C.amber}>{a.status === 'CLOSED' ? 'Closed' : a.status === 'ACCEPTED' ? `${a.acceptedBy} is on it` : 'Waiting'}</Chip>
        </View>
        <T size={18} weight="s" style={{ marginTop: 10 }}>{a.title}</T>
        {a.text ? <T size={13.5} color={C.ink2} style={{ marginTop: 4 }}>{a.text}</T> : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 }}>
          {a.plate ? <Plate plate={a.plate} /> : null}
          <T size={12.5} color={C.muted}>{when(a.at || a.createdAt)} · {ago(a.at || a.createdAt)}</T>
        </View>
      </Card>

      {trace ? (
        <Card style={{ padding: 0, height: 210 }}>
          <LiveMap tileUrl={config.tileUrl} trace={trace} trucks={truck} />
        </Card>
      ) : null}

      {trip ? (
        <Card>
          <Row k="Driver" v={trip.driverName} />
          <Row k="Phone">{phone ? <Pressable onPress={() => Linking.openURL(`tel:${phone}`)}><T size={14} color={C.primary2} weight="m">{phone}</T></Pressable> : <T size={14} color={C.muted}>{trip.sample || trip.sim ? 'sample truck, made-up driver' : 'not given'}</T>}</Row>
          <Row k="Transporter" v={trip.transporterName || '—'} />
          <Row k="Trip" v={`${trip.fromName} → ${trip.toName}`} last />
        </Card>
      ) : null}

      {a.call?.status ? (
        <Section title="The call to the driver">
          <Card tone={a.call.mismatch ? C.red : undefined}>
            <T size={14} weight="m">{a.call.answered === false || a.call.status === 'NO_ANSWER' ? `He did not answer (${a.call.attempts || 1} tries)` : a.call.status === 'MANUAL' ? 'No automatic call' : `Answered${a.call.reason ? `: ${REASON[a.call.reason] || a.call.reason}` : ''}`}</T>
            {a.call.summary ? <T size={13.5} color={C.ink2} style={{ marginTop: 4 }}>{a.call.summary}</T> : null}
            {a.call.note ? <T size={13} color={C.muted} style={{ marginTop: 4 }}>{a.call.note}</T> : null}
            {a.call.mismatch ? (
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                <Icon name="alert-circle" size={16} color={C.red} />
                <T size={13} color={C.red} style={{ flex: 1 }}>{a.call.mismatch}</T>
              </View>
            ) : null}
          </Card>
        </Section>
      ) : null}

      {a.patrol?.name ? (
        <Card style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          <Icon name="shield" size={18} color={C.blue} />
          <T size={13.5} style={{ flex: 1 }}>Patrol {a.patrol.name} sent by {a.patrol.by} · {ago(a.patrol.assignedAt)}</T>
        </Card>
      ) : null}

      {a.status === 'CLOSED' ? (
        <Section title="What it turned out to be">
          <Card>
            <T size={15} weight="s" color={a.outcome === 'THEFT' || a.outcome === 'SUSPICIOUS' ? C.red : C.green}>{OUTCOME[a.outcome] || 'Closed'}</T>
            {a.closeNote ? <T size={13.5} color={C.ink2} style={{ marginTop: 4 }}>{a.closeNote}</T> : null}
            <T size={12} color={C.faint} style={{ marginTop: 6 }}>{a.closedBy} · {when(a.closedAt)}</T>
          </Card>
        </Section>
      ) : null}

      {err ? <ErrorBox text={err} /> : null}

      {can ? (
        <Section title="Decide">
          <View style={{ gap: 10 }}>
            {a.status === 'OPEN' ? <Btn title="I am on it" icon="hand-left" onPress={() => act('accept', `/api/alerts/${a._id}/accept`)} busy={busy === 'accept'} /> : null}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {phone ? <Btn title="Call driver" icon="call" kind="ghost" onPress={() => Linking.openURL(`tel:${phone}`)} style={{ flex: 1 }} /> : null}
              {a.tripId ? <Btn title="Auto call" icon="mic" kind="ghost" onPress={() => act('call', `/api/alerts/${a._id}/call`)} busy={busy === 'call'} style={{ flex: 1 }} /> : null}
            </View>
            <Btn title="Send a patrol" icon="shield-outline" kind="ghost" onPress={openPatrols} />
          </View>
          <Card style={{ marginTop: 14 }}>
            <Label style={{ marginBottom: 10 }}>Close the alert</Label>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              {Object.entries(OUTCOME).map(([k, label]) => {
                const on = outcome === k;
                const bad = k === 'THEFT' || k === 'SUSPICIOUS';
                return (
                  <Pressable key={k} onPress={() => setOutcome(k)} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: on ? (bad ? C.red : C.green) : C.line2, backgroundColor: on ? alpha(bad ? C.red : C.green, 0.16) : 'transparent' }}>
                    <T size={13} weight="m" color={on ? (bad ? C.red : C.green) : C.ink2}>{label}</T>
                  </Pressable>
                );
              })}
            </View>
            <Field value={note} onChangeText={setNote} placeholder="What you found, in a few words" multiline autoCapitalize="sentences" />
            <Btn title="Close the alert" icon="checkmark-done" onPress={close} busy={busy === 'close'} />
          </Card>
        </Section>
      ) : null}

      <Modal visible={!!patrols} transparent animationType="slide" onRequestClose={() => setPatrols(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}>
          <View style={{ backgroundColor: C.bg2, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 18, maxHeight: '70%' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
              <T size={17} weight="s" style={{ flex: 1 }}>Send a patrol</T>
              <IconBtn icon="close" onPress={() => setPatrols(null)} label="Close" />
            </View>
            {patrols && !patrols.length ? <T size={13.5} color={C.muted}>No patrol logins yet. Add patrol people in People.</T> : null}
            {(patrols || []).map((u) => (
              <Card key={u._id} onPress={async () => { setPatrols(null); await act('patrol', `/api/alerts/${a._id}/patrol`, { userId: u._id }); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Icon name="shield" size={18} color={C.blue} />
                <View style={{ flex: 1 }}>
                  <T size={14.5} weight="m">{u.name}</T>
                  <T size={12} color={C.muted}>{u.distM != null ? `${(u.distM / 1000).toFixed(1)} km away` : u.seenAt ? `seen ${ago(u.seenAt)}` : 'not seen lately'}</T>
                </View>
                <Icon name="send" size={16} color={C.primary2} />
              </Card>
            ))}
          </View>
        </View>
      </Modal>
    </Screen>
  );
}
