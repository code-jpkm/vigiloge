// A small bar chart: trips per day, with the flagged part in red.
import { View } from 'react-native';
import { T } from './ui';
import { C } from '../theme';

export default function Bars({ series = [], height = 86 }) {
  const max = Math.max(1, ...series.map((d) => d.trips || 0));
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', height, gap: 3 }}>
        {series.map((d, i) => {
          const h = Math.max(2, Math.round(((d.trips || 0) / max) * height));
          const fh = d.trips ? Math.round((h * (d.flagged || 0)) / d.trips) : 0;
          return (
            <View key={d.d || i} style={{ flex: 1, height: h, borderRadius: 3, backgroundColor: 'rgba(236,90,46,0.55)', overflow: 'hidden', justifyContent: 'flex-end' }}>
              {fh ? <View style={{ height: fh, backgroundColor: C.red }} /> : null}
            </View>
          );
        })}
      </View>
      {series.length ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
          <T size={11} color={C.faint}>{series[0].d}</T>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: 'rgba(236,90,46,0.55)' }} /><T size={11} color={C.faint}>trips</T></View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: C.red }} /><T size={11} color={C.faint}>flagged</T></View>
          </View>
          <T size={11} color={C.faint}>{series[series.length - 1].d}</T>
        </View>
      ) : null}
    </View>
  );
}
