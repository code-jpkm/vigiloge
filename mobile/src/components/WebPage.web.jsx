// The same web page for the web preview of the app: a browser frame.
import { View } from 'react-native';
import { serverUrl } from '../api';
import { C } from '../theme';

export const withApp = (path) => `${serverUrl()}${path}${path.includes('?') ? '&' : '?'}app=1`;

export default function WebPage({ path }) {
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <iframe title={path} src={withApp(path)} style={{ border: 0, width: '100%', height: '100%', background: C.bg }} />
    </View>
  );
}
