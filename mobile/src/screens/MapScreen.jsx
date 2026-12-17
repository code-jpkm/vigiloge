// The live map: every truck on the road as a truck icon turned to its heading, the places and red areas,
// and a card for the truck you tap.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, ScrollView, Pressable, Linking } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LiveMap from '../map/LiveMap';
import { TRUCK } from '../map/mapHtml';
import { Backdrop, Card, T, Plate, Chip, Btn, Progress, Icon, IconBtn } from '../components/ui';
import { api } from '../api';
import { useSession } from '../session';
import { C, STATUS, alpha } from '../theme';
import { plateText, ago, clock, minutes, callable } from '../format';

const colorOf = (t, sel) => (sel ? TRUCK.sel : t.flagged ? (t.flagLevel === 'CRITICAL' ? TRUCK.crit : TRUCK.flag) : (t.lastPos?.speed || 0) > 3 ? TRUCK.ok : TRUCK.stop);

export default function MapScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const { config } = useSession();
  const [places, setPlaces] = useState(null);
  const [live, setLive] = useState(null);
  const [sel, setSel] = useState(null);
  const [focus, setFocus] = useState(null);
  const [err, setErr] = useState('');
  const first = useRef(true);

  useEffect(() => {
    api('/api/places').then((p) => setPlaces({
      sites: p.sites.map((x) => ({ name: x.name, lat: x.lat, lon: x.lon, radiusM: x.radiusM })),
      zones: p.zones.map((x) => ({ name: x.name, kind: x.kind, lat: x.lat, lon: x.lon, radiusM: x.radiusM })),
      routes: p.routes.map((x) => ({ points: x.points })),
    })).catch((e) => setErr(e.message));
  }, []);
  const load = useCallback(() => api('/api/live').then((d) => { setLive(d); setErr(''); }).catch((e) => setErr(e.message)), []);
  useFocusEffect(useCallback(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]));

  const trips = useMemo(() => (live?.trips || []).filter((t) => t.lastPos?.lat != null), [live]);
  const trucks = useMemo(() => trips.map((t) => ({ id: t._id, lat: t.lastPos.lat, lon: t.lastPos.lon, course: t.lastPos.course || 0, color: colorOf(t, t._id === sel), tag: plateText(t.plate), sel: t._id === sel, pulse: t.flagLevel === 'CRITICAL' })), [trips, sel]);
  const chosen = trips.find((t) => t._id === sel);
  const flagged = trips.filter((t) => t.flagged).length;
  const pick = (t) => {
    setSel(t._id);
    setFocus({ lat: t.lastPos.lat, lon: t.lastPos.lon, z: 13, n: Date.now() });
  };
  useEffect(() => { if (first.current && trips.length) first.current = false; }, [trips.length]);

  return (
    <Backdrop>
      <LiveMap tileUrl={config.tileUrl} places={places} trucks={trucks} focus={focus} onTruck={(id) => setSel(id)} onMap={() => setSel(null)} />

      <View style={{ position: 'absolute', top: insets.top + 8, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }} pointerEvents="box-none">
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(29,30,26,0.86)', borderRadius: 16, borderWidth: 1, borderColor: C.line, paddingHorizontal: 12, paddingVertical: 8 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: C.green }} />
          <T size={14} weight="s">{trips.length} on the road</T>
          {flagged ? <Chip color={C.red}>{flagged} flagged</Chip> : null}
          <View style={{ flex: 1 }} />
          <T size={11.5} color={C.faint}>{live ? `updated ${clock(live.now)}` : 'loading…'}</T>
        </View>
      </View>

      {err ? (
        <View style={{ position: 'absolute', top: insets.top + 60, left: 12, right: 12 }}>
          <Card style={{ backgroundColor: 'rgba(80,30,26,0.9)', borderColor: alpha(C.red, 0.4) }}><T size={13}>{err}</T></Card>
        </View>
      ) : null}

      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 8 }} pointerEvents="box-none">
        {chosen ? (
          <View style={{ paddingHorizontal: 12 }}>
            <Card style={{ backgroundColor: 'rgba(36,37,32,0.97)', marginBottom: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Plate plate={chosen.plate} />
                <Chip color={STATUS[chosen.status]?.color || C.muted}>{STATUS[chosen.status]?.label || chosen.status}</Chip>
                {chosen.flagged ? <Chip color={C.red}>Flagged</Chip> : null}
                <View style={{ flex: 1 }} />
                <IconBtn icon="close" onPress={() => setSel(null)} label="Close" />
              </View>
              <T size={13.5} color={C.ink2} style={{ marginTop: 10 }} numberOfLines={1}>{chosen.fromName} → {chosen.toName}</T>
              <T size={12.5} color={C.muted}>{chosen.driverName} · {chosen.transporterName}</T>
              <View style={{ marginTop: 10 }}><Progress value={chosen.progressPct || 0} color={chosen.flagged ? C.red : C.green} /></View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
                <T size={12} color={C.muted}>{chosen.stop ? `Standing ${minutes((Date.now() - +new Date(chosen.stop.startAt)) / 60000)}${chosen.stop.zoneName ? ` at ${chosen.stop.zoneName}` : ''}` : `${Math.round(chosen.lastPos?.speed || 0)} km/h`}</T>
                <T size={12} color={C.muted}>{chosen.progressPct || 0}%{chosen.etaAt ? ` · due ${clock(chosen.etaAt)}` : ''}</T>
              </View>
              {chosen.flags?.length ? <T size={12.5} color={C.red} style={{ marginTop: 6 }} numberOfLines={2}>{chosen.flags[chosen.flags.length - 1].text}</T> : null}
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                <Btn title="Open trip" icon="open-outline" onPress={() => navigation.navigate('Trip', { id: chosen._id })} style={{ flex: 1 }} />
                {callable(chosen) ? <Btn title="Call" icon="call" kind="ghost" onPress={() => Linking.openURL(`tel:${callable(chosen)}`)} style={{ flex: 0.7 }} /> : null}
              </View>
            </Card>
          </View>
        ) : trips.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 12, gap: 10 }}>
            {trips.map((t) => (
              <Pressable key={t._id} onPress={() => pick(t)} style={({ pressed }) => [{ backgroundColor: 'rgba(36,37,32,0.95)', borderRadius: 16, borderWidth: 1, borderColor: t.flagged ? alpha(C.red, 0.5) : C.line, padding: 12, width: 210 }, pressed && { opacity: 0.8 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Plate plate={t.plate} size="s" />
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colorOf(t, false) }} />
                </View>
                <T size={12.5} color={C.ink2} style={{ marginTop: 6 }} numberOfLines={1}>{t.stop ? `Standing · ${t.stop.zoneName || 'on the road'}` : `${Math.round(t.lastPos?.speed || 0)} km/h · ${t.progressPct || 0}%`}</T>
                <T size={11.5} color={C.muted} numberOfLines={1}>{t.driverName} · {ago(t.lastPos?.t)}</T>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
      </View>
    </Backdrop>
  );
}
