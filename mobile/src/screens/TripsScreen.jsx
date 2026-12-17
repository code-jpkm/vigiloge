// Trips: on the road now, finished, and the flagged ones, with search by number plate or trip number.
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Screen, Card, T, Plate, Chip, Busy, Empty, ErrorBox, Segments, Field, Progress, Icon } from '../components/ui';
import { api } from '../api';
import { useSession } from '../session';
import { ROOM } from '../roles';
import { C, STATUS } from '../theme';
import { when, kg } from '../format';

export default function TripsScreen({ navigation }) {
  const { me } = useSession();
  const wide = ROOM.includes(me.role);
  const [tab, setTab] = useState('active');
  const [q, setQ] = useState('');
  const [items, setItems] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (which = tab, text = q) => {
    setBusy(true);
    try {
      const scope = which === 'flagged' ? 'done' : which;
      const r = await api(`/api/trips?scope=${scope}${which === 'flagged' ? '&flagged=1' : ''}&limit=100${text.trim() ? `&q=${encodeURIComponent(text.trim())}` : ''}`);
      setItems(r.items || []);
      setErr('');
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }, [tab, q]);
  useFocusEffect(useCallback(() => {
    load();
    const t = setInterval(() => load(), 20000);
    return () => clearInterval(t);
  }, [load]));
  useEffect(() => {
    const t = setTimeout(() => load(tab, q), 400);
    return () => clearTimeout(t);
  }, [q]);
  const change = (k) => { setTab(k); setItems(null); load(k); };

  return (
    <Screen title="Trips" sub={me.role === 'LOADER' ? 'From your gate' : me.role === 'RECEIVER' ? 'Coming to your gate' : 'All trucks'} onRefresh={() => load()} refreshing={busy && !!items}>
      <Segments items={wide ? [['active', 'On the road'], ['done', 'Finished'], ['flagged', 'Flagged']] : [['active', 'On the road'], ['done', 'Finished']]} value={tab} onChange={change} />
      <Field value={q} onChangeText={setQ} placeholder="Search a number plate or trip number" autoCapitalize="characters" right={<Icon name="search" size={18} color={C.faint} />} />
      {err ? <ErrorBox text={err} onRetry={() => load()} /> : null}
      {!items && !err ? <Busy /> : null}
      {items && !items.length ? <Empty icon="car-outline" title={q ? 'No trip matches' : tab === 'active' ? 'No truck is on the road' : 'No trips yet'} /> : null}
      {(items || []).map((t) => {
        const st = STATUS[t.status] || { label: t.status, color: C.muted };
        const short = t.unload?.shortKg;
        const over = t.unload && t.unload.withinTolerance === false;
        return (
          <Card key={t._id} tone={t.flagged ? (t.flagLevel === 'CRITICAL' ? C.red : C.amber) : undefined} onPress={() => navigation.navigate('Trip', { id: t._id })} style={{ paddingVertical: 13 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Plate plate={t.plate} size="s" />
              <Chip color={st.color}>{st.label}</Chip>
              {t.flagged ? <Chip color={C.red}>Flagged</Chip> : null}
              <View style={{ flex: 1 }} />
              <T size={11.5} color={C.faint}>{when(t.completedAt || t.startedAt || t.createdAt)}</T>
            </View>
            <T size={14} weight="m" style={{ marginTop: 8 }} numberOfLines={1}>{t.fromName} → {t.toName}</T>
            <T size={12.5} color={C.muted} numberOfLines={1}>{t.tripNo} · {t.driverName}{t.transporterName ? ` · ${t.transporterName}` : ''}</T>
            {t.status === 'RUNNING' ? (
              <View style={{ marginTop: 10 }}>
                <Progress value={t.progressPct || 0} color={t.flagged ? C.red : C.green} />
                <T size={11.5} color={C.muted} style={{ marginTop: 4 }}>{t.progressPct || 0}% of the way{t.flags?.length ? ` · ${t.flags[t.flags.length - 1].text}` : ''}</T>
              </View>
            ) : null}
            {t.unload && short != null ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 }}>
                <Icon name={over ? 'trending-down' : 'checkmark-circle'} size={15} color={over ? C.red : C.green} />
                <T size={12.5} color={over ? C.red : C.ink2}>{short > 0 ? `Short by ${kg(short)} (${t.unload.shortPct}%)` : 'Nothing short'}{over ? ' · over the limit' : ''}</T>
              </View>
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}
