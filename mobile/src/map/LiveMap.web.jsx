// The same map for the web preview of the app (a browser frame instead of the phone's web view).
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { mapHtml } from './mapHtml';
import { C } from '../theme';

export default function LiveMap({ tileUrl, places, trucks, trace, focus, onTruck, onMap, style }) {
  const ref = useRef(null);
  const [ready, setReady] = useState(false);
  const html = useMemo(() => mapHtml(tileUrl), [tileUrl]);
  const vgl = () => ref.current?.contentWindow?.vgl;
  useEffect(() => {
    const on = (e) => {
      if (e.source !== ref.current?.contentWindow) return;
      let m = null;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'ready') setReady(true);
      else if (m.type === 'truck') onTruck?.(m.id);
      else if (m.type === 'map') onMap?.();
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [onTruck, onMap]);
  useEffect(() => { if (ready && places) vgl()?.places(places); }, [ready, places]);
  useEffect(() => { if (ready && trucks) vgl()?.trucks(trucks); }, [ready, trucks]);
  useEffect(() => { if (ready && trace) vgl()?.trace(trace); }, [ready, trace]);
  useEffect(() => { if (ready && focus) vgl()?.focus(focus.lat, focus.lon, focus.z || 14); }, [ready, focus]);
  return (
    <View style={[{ flex: 1, backgroundColor: C.bg, overflow: 'hidden' }, style]}>
      <iframe ref={ref} title="Map" srcDoc={html} style={{ border: 0, width: '100%', height: '100%', background: C.bg }} />
    </View>
  );
}
