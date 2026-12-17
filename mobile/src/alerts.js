// Alerts on the phone. While the app is open (or was opened lately), it asks the server every 15 seconds and rings
// for each new alert. When the app is closed, alerts come as push notifications, if the server can send them
// (needs the app built with Firebase, see mobile/README.md); without that, the app only rings while it runs.
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Haptics from 'expo-haptics';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { api } from './api';
import { plateText } from './format';

const web = Platform.OS === 'web';
let channelsMade = false;
let lastToken = ''; // this phone's push address, once the server has it

/** The two sound channels on Android: "Alerts", and "Critical alerts" that ring louder and longer. */
export async function makeChannels() {
  if (web || channelsMade || Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('alerts', {
    name: 'Alerts', importance: Notifications.AndroidImportance.HIGH, vibrationPattern: [0, 250, 200, 250], lightColor: '#ec5a2e', sound: 'default',
  });
  await Notifications.setNotificationChannelAsync('critical', {
    name: 'Critical alerts', importance: Notifications.AndroidImportance.MAX, vibrationPattern: [0, 500, 250, 500, 250, 500], lightColor: '#ff2442', sound: 'default', bypassDnd: true,
  });
  channelsMade = true;
}

export async function askPermission() {
  if (web) return false;
  await makeChannels();
  const now = await Notifications.getPermissionsAsync();
  if (now.granted) return true;
  const asked = await Notifications.requestPermissionsAsync();
  return !!asked.granted;
}

/** Shows one alert on the phone now. */
export async function ring(a) {
  Haptics.notificationAsync(a.severity === 'CRITICAL' ? Haptics.NotificationFeedbackType.Error : Haptics.NotificationFeedbackType.Warning).catch(() => {});
  if (web) return;
  await makeChannels();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: `${a.severity === 'CRITICAL' ? 'CRITICAL' : 'Alert'} · ${plateText(a.plate) || 'Vigilode'}`,
      body: `${a.title}${a.tripNo ? ` (trip ${a.tripNo})` : ''}`,
      data: { url: a.tripId ? `/trips/${a.tripId}` : '/control', alertId: a._id },
      sound: 'default',
    },
    trigger: Platform.OS === 'android' ? { channelId: a.severity === 'CRITICAL' ? 'critical' : 'alerts' } : null,
  }).catch(() => {});
}

/**
 * Watches the open alerts. Calls onCount with how many ALERT or CRITICAL alerts wait, and, when rings is true, rings
 * for new ones (not for those already open when the app started). When the server's push reaches this phone, the
 * push rings instead and the app only buzzes, so one alert never rings twice.
 */
export function watchAlerts(onCount, rings = true) {
  let seen = null;
  let stopped = false;
  const tick = async () => {
    try {
      const r = await api('/api/alerts?status=open&min=ALERT&limit=100');
      if (stopped) return;
      const list = r.items || [];
      onCount(list.length);
      const ids = new Set(list.map((a) => a._id));
      if (seen && rings) {
        for (const a of list) {
          if (seen.has(a._id)) continue;
          if (lastToken) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
          else ring(a);
        }
      }
      seen = ids;
    } catch {
      /* no signal for now: try again on the next tick */
    }
  };
  tick();
  const t = setInterval(tick, 15000);
  return () => { stopped = true; clearInterval(t); };
}

const OFF = 'notifications are switched off for Vigilode in the phone settings';

/**
 * After signing in: asks once to show notifications, then asks Expo for this phone's push address and gives it to
 * the server, so alerts come also when the app is closed. Quietly does without push if the build has no Firebase.
 */
export async function registerPush() {
  if (web) return 'not on a phone';
  if (!(await askPermission().catch(() => false))) return OFF;
  if (!Device.isDevice) return 'not on a phone';
  const projectId = Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId;
  if (!projectId) return 'push not set up in this build';
  try {
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api('/api/push/app', { method: 'POST', body: { token, device: `${Device.manufacturer || ''} ${Device.modelName || ''}`.trim() } });
    lastToken = token;
    return 'on';
  } catch {
    return 'push not set up in this build';
  }
}

/** How alerts stand on this phone, without asking anything: for the More screen. */
export async function pushState() {
  if (web) return 'not on a phone';
  const p = await Notifications.getPermissionsAsync().catch(() => null);
  if (!p?.granted) return OFF;
  if (lastToken) return 'on';
  return registerPush();
}
export async function unregisterPush() {
  if (!lastToken) return;
  await api('/api/push/app/remove', { method: 'POST', body: { token: lastToken } }).catch(() => {});
  lastToken = '';
}
