// Home: the picture right now, what needs a look, and the last 30 days.
import { useCallback, useState } from 'react';
import { View, Pressable } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Screen, Card, T, Stat, Section, Plate, Chip, Busy, ErrorBox, Icon, Label } from '../components/ui';
import Bars from '../components/Bars';
import { api } from '../api';
import { useSession } from '../session';
import { ROOM } from '../roles';
import { C, ROLE_NAME, SEV, alpha } from '../theme';
import { greeting, count, tonnes, kg, rupees, pct, initials } from '../format';

export default function HomeScreen({ navigation }) {
  const { me, config, openAlerts } = useSession();
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    try {
      setD(await api('/api/dash?days=30'));
      setErr('');
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }, []);
  useFocusEffect(useCallback(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]));

  const room = ROOM.includes(me.role);
  const p = d?.period;
  const avatar = (
    <Pressable onPress={() => navigation.navigate('MoreTab')} style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: C.primarySoft, borderWidth: 1, borderColor: alpha(C.primary, 0.4), alignItems: 'center', justifyContent: 'center' }}>
      <T size={14} weight="s" color={C.primary2}>{initials(me.name)}</T>
    </Pressable>
  );
  return (
    <Screen title={`${greeting()}, ${me.name.split(' ')[0]}`} sub={config.companyName || ROLE_NAME[me.role]} right={avatar} onRefresh={load} refreshing={busy && !!d}>
      {err ? <ErrorBox text={err} onRetry={load} /> : null}
      {!d && !err ? <Busy /> : null}
      {d ? (
        <>
          <Label style={{ marginBottom: 10 }}>Right now</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <Stat label="On the road" icon="navigate" value={count(d.now.onTheWay)} color={C.green} onPress={() => navigation.navigate('TripsTab')} style={{ marginBottom: 0 }} />
            <Stat label="At the gate" icon="enter-outline" value={count(d.now.atGate + d.now.unloading)} color={C.amber} onPress={() => navigation.navigate('TripsTab')} style={{ marginBottom: 0 }} />
            <Stat label="Loading" icon="cube-outline" value={count(d.now.loading)} color={C.blue} style={{ marginBottom: 0 }} />
            <Stat label="Flagged" icon="flag" value={count(d.now.flagged)} color={d.now.flagged ? C.red : C.ink} style={{ marginBottom: 0 }} />
          </View>

          {room && openAlerts ? (
            <Card tone={C.red} onPress={() => navigation.navigate('AlertsTab')} style={{ marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: C.redSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name="notifications" size={20} color={C.red} /></View>
              <View style={{ flex: 1 }}>
                <T size={15} weight="s">{openAlerts} alert{openAlerts === 1 ? '' : 's'} waiting for a decision</T>
                <T size={12.5} color={C.muted}>Tap to see them and act</T>
              </View>
              <Icon name="chevron-forward" size={18} color={C.muted} />
            </Card>
          ) : null}

          {d.attention?.length ? (
            <Section title="Needs a look now">
              {d.attention.map((t) => (
                <Card key={t._id} tone={t.flagLevel === 'CRITICAL' ? C.red : C.amber} onPress={() => navigation.navigate('Trip', { id: t._id })} style={{ paddingVertical: 12 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Plate plate={t.plate} size="s" />
                    <Chip color={SEV[t.flagLevel]?.color || C.amber}>{SEV[t.flagLevel]?.label || 'Flagged'}</Chip>
                    <View style={{ flex: 1 }} />
                    <Icon name="chevron-forward" size={16} color={C.muted} />
                  </View>
                  <T size={14} weight="m" style={{ marginTop: 8 }} numberOfLines={2}>{t.reason || 'Flagged on the road'}</T>
                  <T size={12.5} color={C.muted}>{t.driverName} · to {t.toName}</T>
                </Card>
              ))}
            </Section>
          ) : null}

          {p ? (
            <Section title={`Last ${p.days} days`}>
              <Card>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 14 }}>
                  <Big label="Trips" value={count(p.trips)} sub={`${count(p.completed)} completed`} />
                  <Big label="Received" value={tonnes(p.receivedT, 0)} sub={`of ${tonnes(p.loadedT, 0)} loaded`} />
                  <Big label="Clean trips" value={pct(p.cleanPct, 0)} sub={`${count(p.flaggedTrips)} flagged`} color={p.cleanPct >= 80 ? C.green : C.amber} />
                  <Big label="Short" value={kg(p.shortKg)} sub={`≈ ${rupees(p.shortValue)} · ${count(p.outOfTol)} over the limit`} color={p.outOfTol ? C.red : C.ink} />
                </View>
                <View style={{ height: 1, backgroundColor: C.line, marginVertical: 14 }} />
                <Bars series={d.series} />
              </Card>
            </Section>
          ) : null}

          {d.transporters?.length ? (
            <Section title="Transporters">
              <Card style={{ paddingVertical: 6 }}>
                {d.transporters.slice(0, 6).map((t, i, list) => (
                  <View key={t.name} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: i === list.length - 1 ? 0 : 1, borderBottomColor: C.line, gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <T size={14} weight="m" numberOfLines={1}>{t.name}</T>
                      <T size={12} color={C.muted}>{count(t.trips)} trips · {count(t.flagged)} flagged · {count(t.outOfTol)} over the limit</T>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <T size={15} weight="s" color={t.shortPct > 0.5 ? C.red : t.shortPct > 0.35 ? C.amber : C.green}>{pct(t.shortPct, 2)}</T>
                      <T size={11} color={C.faint}>short</T>
                    </View>
                  </View>
                ))}
              </Card>
            </Section>
          ) : null}

          {room && d.alerts ? (
            <Section title="Alerts in these days">
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Stat label="Alerts" value={count(d.alerts.total)} sub={`${count(d.alerts.critical)} critical`} />
                <Stat label="Taken up in" value={`${Math.round(d.alerts.acceptMin || 0)} min`} sub={`${count(d.alerts.answered)} of ${count(d.alerts.calls)} calls answered`} />
              </View>
            </Section>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

function Big({ label, value, sub, color = C.ink }) {
  return (
    <View style={{ width: '50%', paddingRight: 8 }}>
      <Label>{label}</Label>
      <T size={20} weight="s" color={color} style={{ marginTop: 2 }}>{value}</T>
      {sub ? <T size={11.5} color={C.muted} numberOfLines={2}>{sub}</T> : null}
    </View>
  );
}
