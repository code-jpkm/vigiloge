// A web app page inside the app: as a bottom tab (gates, patrol, portal), or opened from More or a trip.
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Backdrop, T, IconBtn } from '../components/ui';
import WebPage from '../components/WebPage';
import { C, F } from '../theme';

export function WebHeader({ title, onBack, right }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top + 8, paddingBottom: 10, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: 'rgba(29,30,26,0.97)', borderBottomWidth: 1, borderBottomColor: C.line }}>
      {onBack ? <IconBtn icon="arrow-back" onPress={onBack} label="Back" /> : null}
      <T size={19} weight="s" style={{ flex: 1, fontFamily: F.s }} numberOfLines={1}>{title}</T>
      {right}
    </View>
  );
}

/** Opened from More or a trip: a back button and the page. */
export default function WebScreen({ route, navigation }) {
  const { path, title } = route.params;
  return (
    <Backdrop>
      <WebHeader title={title || 'Vigilode'} onBack={() => navigation.goBack()} />
      <WebPage path={path} />
    </Backdrop>
  );
}

/** A bottom tab that is a web page: the gates, patrol, checkpoint and the transporter's portal. */
export function WebTab({ route }) {
  const { path, title } = route.params;
  return (
    <Backdrop>
      <WebHeader title={title} />
      <WebPage path={path} />
    </Backdrop>
  );
}
