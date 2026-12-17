// The Vigilode Android app: connect to the company's server, sign in, then the screens for this person's role.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import * as Notifications from 'expo-notifications';
import { useFonts } from 'expo-font';
// Only the four weights the app uses, so the APK stays small.
import { Poppins_400Regular } from '@expo-google-fonts/poppins/400Regular';
import { Poppins_500Medium } from '@expo-google-fonts/poppins/500Medium';
import { Poppins_600SemiBold } from '@expo-google-fonts/poppins/600SemiBold';
import { Poppins_700Bold } from '@expo-google-fonts/poppins/700Bold';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { NavigationContainer, DarkTheme, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { api, loadSettings, onSignedOut } from './src/api';
import { Session, useSession } from './src/session';
import { tabsFor, ROOM, ACT } from './src/roles';
import { watchAlerts, registerPush, unregisterPush } from './src/alerts';
import { C, F } from './src/theme';
import { Icon } from './src/components/ui';
import ConnectScreen from './src/screens/ConnectScreen';
import LoginScreen from './src/screens/LoginScreen';
import HomeScreen from './src/screens/HomeScreen';
import MapScreen from './src/screens/MapScreen';
import AlertsScreen from './src/screens/AlertsScreen';
import AlertScreen from './src/screens/AlertScreen';
import TripsScreen from './src/screens/TripsScreen';
import TripScreen from './src/screens/TripScreen';
import MoreScreen from './src/screens/MoreScreen';
import WebScreen, { WebTab, WebHeader } from './src/screens/WebScreen';
import WebPage from './src/components/WebPage';
import { Backdrop, Btn } from './src/components/ui';

SplashScreen.preventAutoHideAsync().catch(() => {});
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();
const nav = createNavigationContainerRef();
const theme = { ...DarkTheme, colors: { ...DarkTheme.colors, background: C.bg, card: C.tab, primary: C.primary, text: C.ink, border: C.line, notification: C.red } };
const SCREENS = { HomeTab: HomeScreen, MapTab: MapScreen, AlertsTab: AlertsScreen, TripsTab: TripsScreen, MoreTab: MoreScreen };

function Main() {
  const { me, openAlerts } = useSession();
  const insets = useSafeAreaInsets();
  const tabs = tabsFor(me.role);
  return (
    <Tabs.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: C.primary2,
        tabBarInactiveTintColor: C.muted,
        tabBarStyle: { backgroundColor: C.tab, borderTopColor: C.line, borderTopWidth: 1, height: 64 + insets.bottom, paddingTop: 7, paddingBottom: insets.bottom + 7 },
        tabBarLabelStyle: { fontFamily: F.m, fontSize: 11, lineHeight: 15 },
        tabBarHideOnKeyboard: true,
        lazy: true,
      }}
    >
      {tabs.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          component={t.web ? WebTab : SCREENS[t.name]}
          initialParams={t.web ? { path: t.web, title: t.title } : undefined}
          options={{
            title: t.title,
            tabBarIcon: ({ color, size }) => <Icon name={t.icon} size={size - 2} color={color} />,
            tabBarBadge: t.name === 'AlertsTab' && openAlerts ? openAlerts : undefined,
            tabBarBadgeStyle: { backgroundColor: C.red, fontFamily: F.s, fontSize: 10 },
          }}
        />
      ))}
    </Tabs.Navigator>
  );
}

/** A new login with a password to change or two-step login to set up does that first, on the web page. */
function FirstSetup() {
  const { reload, signOut } = useSession();
  const insets = useSafeAreaInsets();
  return (
    <Backdrop>
      <WebHeader title="Finish setting up" right={<Btn title="Done" small onPress={reload} />} />
      <WebPage path="/home" />
      <Btn title="Sign out" kind="ghost" small onPress={() => signOut(false)} style={{ margin: 12, marginBottom: insets.bottom + 12 }} />
    </Backdrop>
  );
}

export default function App() {
  const [fonts] = useFonts({ Poppins_400Regular, Poppins_500Medium, Poppins_600SemiBold, Poppins_700Bold });
  const [ready, setReady] = useState(false);
  const [server, setServer] = useState('');
  const [me, setMe] = useState(null);
  const [openAlerts, setOpenAlerts] = useState(0);
  const pending = useRef(null);

  // Start: the saved server, and whether this phone is still signed in there.
  useEffect(() => {
    (async () => {
      const s = await loadSettings();
      setServer(s);
      if (s) {
        try {
          setMe(await api('/api/auth/me', { keepSession: true }));
        } catch {
          /* not signed in, or no signal: the sign-in screen shows */
        }
      }
      setReady(true);
    })();
  }, []);
  useEffect(() => { if (fonts && ready) SplashScreen.hideAsync().catch(() => {}); }, [fonts, ready]);

  const signOut = useCallback(async (expired) => {
    if (!expired) {
      await unregisterPush();
      await api('/api/auth/logout', { method: 'POST', body: {}, keepSession: true }).catch(() => {});
    }
    setMe(null);
    setOpenAlerts(0);
  }, []);
  useEffect(() => { onSignedOut(() => signOut(true)); }, [signOut]);
  const reload = useCallback(async () => {
    try { setMe(await api('/api/auth/me', { keepSession: true })); } catch { setMe(null); }
  }, []);

  // The alert bell: the control room and the office hear new alerts while the app runs.
  const role = me?.user?.role;
  useEffect(() => {
    if (!role) return undefined;
    registerPush().catch(() => {});
    if (!ROOM.includes(role)) return undefined;
    // The auditor sees the count; the people who act on alerts also hear them.
    return watchAlerts(setOpenAlerts, ACT.includes(role));
  }, [role]);

  // Tapping a notification opens the trip, or the alert list; if the app was closed, once it has signed in.
  const openFrom = useCallback((data) => {
    if (!data) return;
    const names = nav.isReady() ? nav.getRootState()?.routeNames || [] : [];
    if (!names.includes('Trip')) { pending.current = data; return; }
    pending.current = null;
    const m = /^\/trips\/([a-f0-9]{24})/.exec(String(data.url || ''));
    const tabs = tabsFor(me?.user?.role).map((t) => t.name);
    if (m) nav.navigate('Trip', { id: m[1] });
    else if (tabs.includes('AlertsTab')) nav.navigate('Tabs', { screen: 'AlertsTab' });
  }, [me]);
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const first = Notifications.getLastNotificationResponse?.();
    if (first) { pending.current = first.notification.request.content.data; Notifications.clearLastNotificationResponse?.(); }
    const sub = Notifications.addNotificationResponseReceivedListener((r) => openFrom(r.notification.request.content.data));
    return () => sub.remove();
  }, [openFrom]);
  // Signed in, or the screens changed: open what a notification asked for.
  useEffect(() => {
    if (!me || !pending.current) return undefined;
    const t = setTimeout(() => openFrom(pending.current), 300);
    return () => clearTimeout(t);
  }, [me, openFrom]);

  const session = useMemo(() => ({
    me: me?.user || null, config: me?.config || {}, server, signOut, reload, openAlerts, setOpenAlerts,
    changeServer: () => { setMe(null); setServer(''); },
  }), [me, server, signOut, reload, openAlerts]);

  if (!fonts || !ready) return null;
  const setup = me && (me.user.mustChangePassword || me.user.mustSetTwoStep);
  return (
    <SafeAreaProvider>
      <Session.Provider value={session}>
        <NavigationContainer ref={nav} theme={theme} onReady={() => { if (pending.current && me) openFrom(pending.current); }}>
          <StatusBar style="light" />
          <Stack.Navigator screenOptions={{ headerShown: false, animation: 'slide_from_right', contentStyle: { backgroundColor: C.bg } }}>
            {!server ? (
              <Stack.Screen name="Connect">{() => <ConnectScreen onConnected={setServer} />}</Stack.Screen>
            ) : !me ? (
              <Stack.Screen name="Login" options={{ animation: 'fade' }}>{() => <LoginScreen onSignedIn={setMe} onChangeServer={() => setServer('')} />}</Stack.Screen>
            ) : setup ? (
              <Stack.Screen name="Setup" component={FirstSetup} />
            ) : (
              <>
                <Stack.Screen name="Tabs" component={Main} options={{ animation: 'fade' }} />
                <Stack.Screen name="Trip" component={TripScreen} />
                <Stack.Screen name="Alert" component={AlertScreen} />
                <Stack.Screen name="Web" component={WebScreen} />
              </>
            )}
          </Stack.Navigator>
        </NavigationContainer>
      </Session.Provider>
    </SafeAreaProvider>
  );
}

