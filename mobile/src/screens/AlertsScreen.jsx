// The alert inbox: what is waiting for a decision, and what was closed lately.
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Screen, Card, T, Plate, Chip, Busy, Empty, ErrorBox, Segments, Icon } from '../components/ui';
import { api } from '../api';
import { useSession } from '../session';
import { C, SEV, OUTCOME, CALL } from '../theme';
import { ago, when } from '../format';

export default function AlertsScreen({ navigation }) {
  const { setOpenAlerts } = useSession();
  const [tab, setTab] = useState('open');
  const [items, setItems] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (which = tab) => {
    setBusy(true);
    try {
      const r = await api(which === 'open' ? '/api/alerts?status=open&limit=200' : '/api/alerts?status=closed&limit=60');
      const list = (r.items || []).filter((a) => a.severity !== 'INFO');
      setItems(list);
      if (which === 'open') setOpenAlerts(list.filter((a) => a.severity === 'ALERT' || a.severity === 'CRITICAL').length);
      setErr('');
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }, [tab, setOpenAlerts]);
  useFocusEffect(useCallback(() => {
    load();
    const t = setInterval(() => load(), 12000);
    return () => clearInterval(t);
  }, [load]));
  const change = (k) => { setTab(k); setItems(null); load(k); };

  return (
    <Screen title="Alerts" sub={tab === 'open' ? 'Waiting for a decision' : 'Closed lately'} onRefresh={() => load()} refreshing={busy && !!items}>
      <Segments items={[['open', 'Waiting'], ['closed', 'Closed']]} value={tab} onChange={change} />
      {err ? <ErrorBox text={err} onRetry={() => load()} /> : null}
      {!items && !err ? <Busy /> : null}
      {items && !items.length ? <Empty icon="shield-checkmark" title={tab === 'open' ? 'Nothing is waiting' : 'No closed alerts yet'} text={tab === 'open' ? 'New alerts come up here, with a sound, the moment the system raises them.' : undefined} /> : null}
      {(items || []).map((a) => {
        const sev = SEV[a.severity] || SEV.ALERT;
        return (
          <Card key={a._id} tone={sev.color} onPress={() => navigation.navigate('Alert', { alert: a })} style={{ paddingVertical: 13 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Chip color={sev.color}>{sev.label}</Chip>
              {a.plate ? <Plate plate={a.plate} size="s" /> : null}
              <View style={{ flex: 1 }} />
              <T size={12} color={C.faint}>{ago(a.at || a.createdAt)}</T>
            </View>
            <T size={14.5} weight="m" style={{ marginTop: 8 }} numberOfLines={2}>{a.title}</T>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
              {a.tripNo ? <T size={12} color={C.muted}>{a.tripNo}</T> : null}
              {a.status === 'ACCEPTED' ? <T size={12} color={C.blue}>· {a.acceptedBy} is on it</T> : null}
              {a.call?.status && a.status !== 'CLOSED' ? <T size={12} color={a.call.mismatch ? C.red : C.muted}>· {CALL[a.call.status] || String(a.call.status).toLowerCase().replace(/_/g, ' ')}{a.call.mismatch ? ', his story does not match' : ''}</T> : null}
              {a.patrol?.name ? <T size={12} color={C.muted}>· patrol {a.patrol.name}</T> : null}
            </View>
            {tab === 'closed' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
                <Icon name={a.outcome === 'THEFT' || a.outcome === 'SUSPICIOUS' ? 'alert-circle' : 'checkmark-circle'} size={14} color={a.outcome === 'THEFT' || a.outcome === 'SUSPICIOUS' ? C.red : C.green} />
                <T size={12} color={C.ink2} style={{ flex: 1 }} numberOfLines={2}>{OUTCOME[a.outcome] || 'Closed'}{a.closeNote ? `: ${a.closeNote}` : ''}</T>
              </View>
            ) : null}
            {tab === 'closed' && a.closedAt ? <T size={11.5} color={C.faint} style={{ marginTop: 2 }}>Closed by {a.closedBy} · {when(a.closedAt)}</T> : null}
          </Card>
        );
      })}
    </Screen>
  );
}
