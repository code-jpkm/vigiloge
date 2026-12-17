// The map inside the app (a small web page with Leaflet), fed with places, trucks or a trip's trace.
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';
import { mapHtml } from './mapHtml';
import { serverUrl } from '../api';
import { C } from '../theme';

export default function LiveMap({ tileUrl, places, trucks, trace, focus, onTruck, onMap, style }) {
  const ref = useRef(null);
  const [ready, setReady] = useState(false);
  const html = useMemo(() => mapHtml(tileUrl), [tileUrl]);
  const run = (code) => ref.current?.injectJavaScript(`try{${code}}catch(e){};true;`);
  useEffect(() => { if (ready && places) run(`vgl.places(${JSON.stringify(places)})`); }, [ready, places]);
  useEffect(() => { if (ready && trucks) run(`vgl.trucks(${JSON.stringify(trucks)})`); }, [ready, trucks]);
  useEffect(() => { if (ready && trace) run(`vgl.trace(${JSON.stringify(trace)})`); }, [ready, trace]);
  useEffect(() => { if (ready && focus) run(`vgl.focus(${focus.lat},${focus.lon},${focus.z || 14})`); }, [ready, focus]);
  const onMessage = (e) => {
    let m = null;
    try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (m.type === 'ready') setReady(true);
    else if (m.type === 'truck') onTruck?.(m.id);
    else if (m.type === 'map') onMap?.();
  };
  return (
    <View style={[{ flex: 1, backgroundColor: C.bg, overflow: 'hidden' }, style]}>
      <WebView
        ref={ref}
        originWhitelist={['*']}
        source={{ html, baseUrl: `${serverUrl() || 'https://vigilode.app'}/` }}
        onMessage={onMessage}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        overScrollMode="never"
        nestedScrollEnabled
        style={{ flex: 1, backgroundColor: C.bg }}
        containerStyle={{ backgroundColor: C.bg }}
      />
    </View>
  );
}
