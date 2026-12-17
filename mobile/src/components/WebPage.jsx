// A page of the Vigilode web app shown inside the app, already signed in (the phone shares the session with it).
// The web page hides its own menu when it sees it is inside the app. Camera, photos and location work as in Chrome.
// "Print or PDF" opens the phone's print screen (which can save a PDF), and CSV downloads open the share screen.
import { useCallback, useRef, useState } from 'react';
import { View, BackHandler, Linking } from 'react-native';
import { WebView } from 'react-native-webview';
import { useFocusEffect } from '@react-navigation/native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { serverUrl } from '../api';
import { useSession } from '../session';
import { C } from '../theme';
import { ErrorBox, Busy } from './ui';

export const withApp = (path) => `${serverUrl()}${path}${path.includes('?') ? '&' : '?'}app=1`;

// Runs in every page before it starts. A phone's web view cannot print or save files made by the page itself,
// so the page hands them to the app: the printable page as HTML, and a downloaded file as base64.
const BRIDGE = `(function () {
  if (window.__vglApp) return;
  window.__vglApp = 1;
  var post = function (m) { try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch (e) {} };
  window.print = function () {
    post({ type: 'print', title: document.title, html: '<!doctype html>' + document.documentElement.outerHTML });
  };
  var blobs = {};
  var make = URL.createObjectURL;
  URL.createObjectURL = function (b) { var u = make.call(URL, b); try { if (b && typeof b.size === 'number') blobs[u] = b; } catch (e) {} return u; };
  var hand = function (a) {
    var b = blobs[a.href];
    if (!b) return false;
    var r = new FileReader();
    r.onload = function () { post({ type: 'file', name: a.getAttribute('download') || 'vigilode-file', mime: b.type || 'application/octet-stream', data: String(r.result).split(',')[1] || '' }); };
    r.readAsDataURL(b);
    return true;
  };
  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.hasAttribute('download') && /^blob:/.test(this.href) && hand(this)) return;
    return click.apply(this, arguments);
  };
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[download]') : null;
    if (a && /^blob:/.test(a.href) && hand(a)) e.preventDefault();
  }, true);
})();
true;`;

const safeName = (n) => String(n || 'vigilode-file').replace(/[^A-Za-z0-9 ._-]/g, '-').slice(0, 80) || 'vigilode-file';

export default function WebPage({ path }) {
  const ref = useRef(null);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState('');
  const [canBack, setCanBack] = useState(false);
  const { signOut } = useSession();
  const origin = serverUrl().replace(/^(https?:\/\/[^/]+).*$/, '$1');

  // The phone's back button goes back inside the page first.
  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canBack) { ref.current?.goBack(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [canBack]));

  // The page asked to print, or made a file to save.
  const onMessage = async (e) => {
    let m = null;
    try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    try {
      if (m.type === 'print') {
        // The page as it is now, without its scripts, with its styles and pictures read from the server.
        const html = String(m.html || '')
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<head([^>]*)>/i, `<head$1><base href="${origin}/">`);
        await Print.printAsync({ html });
      } else if (m.type === 'file' && m.data) {
        const f = new File(Paths.cache, safeName(m.name));
        f.create({ overwrite: true });
        await f.write(m.data, { encoding: 'base64' });
        if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(f.uri, { mimeType: String(m.mime || '').split(';')[0] || undefined, dialogTitle: safeName(m.name) });
      }
    } catch (err) {
      setFailed(`${m.type === 'print' ? 'Printing' : 'Saving the file'} did not work on this phone: ${err.message || err}. Use a computer for this one.`);
    }
  };

  const allow = (req) => {
    const u = String(req.url || '');
    if (u.startsWith(origin)) {
      // The session ran out inside the page: sign in again in the app.
      if (u.slice(origin.length).split(/[?#]/)[0] === '/login') { signOut(true); return false; }
      return true;
    }
    if (/^(about:|blob:|data:|javascript:)/.test(u)) return true;
    // Calls, WhatsApp, Google Maps and other sites open in their own apps.
    Linking.openURL(u).catch(() => {});
    return false;
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      {progress < 1 ? <View style={{ height: 2, width: `${Math.max(4, progress * 100)}%`, backgroundColor: C.primary }} /> : <View style={{ height: 2 }} />}
      {failed ? (
        <View style={{ padding: 16 }}>
          <ErrorBox text={failed} onRetry={() => { setFailed(''); ref.current?.reload(); }} />
        </View>
      ) : null}
      <WebView
        ref={ref}
        source={{ uri: withApp(path) }}
        applicationNameForUserAgent="VigilodeApp/1.0"
        injectedJavaScriptBeforeContentLoaded={BRIDGE}
        onMessage={onMessage}
        onLoadProgress={(e) => setProgress(e.nativeEvent.progress)}
        onNavigationStateChange={(st) => setCanBack(st.canGoBack)}
        onShouldStartLoadWithRequest={allow}
        onError={(e) => setFailed(`This page did not open: ${e.nativeEvent.description || 'no connection'}. Check the internet and try again.`)}
        startInLoadingState
        renderLoading={() => <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: C.bg }}><Busy text="Opening…" /></View>}
        javaScriptEnabled
        domStorageEnabled
        geolocationEnabled
        mediaPlaybackRequiresUserAction={false}
        allowsInlineMediaPlayback
        thirdPartyCookiesEnabled
        sharedCookiesEnabled
        setSupportMultipleWindows={false}
        pullToRefreshEnabled
        overScrollMode="never"
        style={{ flex: 1, backgroundColor: C.bg }}
        containerStyle={{ backgroundColor: C.bg }}
      />
    </View>
  );
}
