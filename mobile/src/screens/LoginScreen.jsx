// Sign in, with the same picture check and two-step code as the web app.
import { useEffect, useRef, useState } from 'react';
import { View, KeyboardAvoidingView, ScrollView, Platform, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SvgXml } from 'react-native-svg';
import { Backdrop, Card, T, Field, Btn, Icon, Chip } from '../components/ui';
import Logo from '../components/Logo';
import { api, serverUrl } from '../api';
import { getItem, setItem } from '../store';
import { C } from '../theme';

export default function LoginScreen({ onSignedIn, onChangeServer }) {
  const insets = useSafeAreaInsets();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [cap, setCap] = useState(null);
  const [digits, setDigits] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const passRef = useRef(null);

  const newPicture = async () => {
    setDigits('');
    try {
      setCap(await api('/api/auth/captcha', { keepSession: true }));
    } catch (e) {
      setError(e.message);
    }
  };
  useEffect(() => {
    getItem('vgl_user').then((u) => { if (u) setUsername(u); });
    newPicture();
  }, []);

  const go = async () => {
    if (!username.trim() || !password) return setError('Type your username and password.');
    if (cap && !cap.off && digits.replace(/\D/g, '').length < 5) return setError('Type the five numbers in the picture.');
    if (needCode && code.replace(/\D/g, '').length !== 6) return setError('Type the 6-digit code from your authenticator app.');
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/login', { method: 'POST', keepSession: true, body: { username: username.trim(), password, captcha: digits, captchaToken: cap?.token, code: needCode ? code : undefined } });
      await setItem('vgl_user', username.trim().toLowerCase());
      onSignedIn(await api('/api/auth/me', { keepSession: true }));
    } catch (e) {
      if (e.data?.twoStep) setNeedCode(true);
      setError(e.message);
      newPicture(); // a picture can be used once
    } finally {
      setBusy(false);
    }
  };

  return (
    <Backdrop>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 22, paddingTop: insets.top + 24 }} keyboardShouldPersistTaps="handled">
          <View style={{ alignItems: 'center', marginBottom: 22 }}>
            <Logo size={60} />
            <T size={26} weight="s" style={{ marginTop: 14 }}>Sign in</T>
            <Pressable onPress={onChangeServer} hitSlop={8} style={{ marginTop: 6 }}>
              <Chip color={C.muted} icon="server-outline">{serverUrl().replace(/^https?:\/\//, '')} · change</Chip>
            </Pressable>
          </View>
          <Card style={{ padding: 20 }}>
            <Field label="Username" value={username} onChangeText={setUsername} placeholder="name@company.com" keyboardType="email-address" returnKeyType="next" onSubmitEditing={() => passRef.current?.focus()} right={<Icon name="person-outline" size={18} color={C.faint} />} />
            <Field
              label="Password"
              inputRef={passRef}
              value={password}
              onChangeText={setPassword}
              placeholder="Your password"
              secure={!show}
              returnKeyType={cap?.off ? 'go' : 'next'}
              onSubmitEditing={cap?.off ? go : undefined}
              right={<Pressable onPress={() => setShow((v) => !v)} hitSlop={10}><Icon name={show ? 'eye-off-outline' : 'eye-outline'} size={19} color={C.muted} /></Pressable>}
            />
            {cap && !cap.off ? (
              <View style={{ marginBottom: 4 }}>
                <T size={11} weight="m" color={C.muted} style={{ letterSpacing: 1.1, marginBottom: 6 }}>NUMBERS IN THE PICTURE</T>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                  <View style={{ borderRadius: 10, overflow: 'hidden', backgroundColor: '#f4efe4' }}>
                    {cap.svg ? <SvgXml xml={cap.svg} width={180} height={54} /> : null}
                  </View>
                  <Pressable onPress={newPicture} hitSlop={8} style={{ padding: 8 }} accessibilityLabel="New picture">
                    <Icon name="refresh" size={22} color={C.primary2} />
                  </Pressable>
                </View>
                <Field value={digits} onChangeText={(v) => setDigits(v.replace(/\D/g, '').slice(0, 5))} placeholder="5 numbers" keyboardType="number-pad" maxLength={5} returnKeyType="go" onSubmitEditing={go} />
              </View>
            ) : null}
            {needCode ? <Field label="Code from your authenticator app" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} placeholder="6 digits" keyboardType="number-pad" maxLength={6} autoFocus /> : null}
            {error ? <T size={13} color={C.red} style={{ marginBottom: 12 }}>{error}</T> : null}
            <Btn title="Sign in" icon="log-in-outline" onPress={go} busy={busy} />
          </Card>
          <T size={12} color={C.faint} style={{ textAlign: 'center', marginTop: 4 }}>Forgot the password? Ask your Vigilode admin to set a new one.</T>
        </ScrollView>
      </KeyboardAvoidingView>
    </Backdrop>
  );
}
