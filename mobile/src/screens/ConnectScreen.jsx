// First start: which Vigilode server this phone works with.
import { useState } from 'react';
import { View, KeyboardAvoidingView, ScrollView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Backdrop, Card, T, Field, Btn, Icon } from '../components/ui';
import Logo from '../components/Logo';
import { cleanServer, probe, saveServer, serverUrl } from '../api';
import { C } from '../theme';

export default function ConnectScreen({ onConnected }) {
  const insets = useSafeAreaInsets();
  const [url, setUrl] = useState(serverUrl().replace(/^https:\/\//, ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    const clean = cleanServer(url);
    if (!clean) return setError('Type the address of your Vigilode server.');
    setBusy(true);
    setError('');
    try {
      await probe(clean);
      await saveServer(clean);
      onConnected(clean);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Backdrop>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 22, paddingTop: insets.top + 30 }} keyboardShouldPersistTaps="handled">
          <View style={{ alignItems: 'center', marginBottom: 28 }}>
            <Logo size={68} />
            <T size={30} weight="s" style={{ marginTop: 16 }}>Vigilode</T>
            <T size={14} color={C.muted}>Theft control for your trucks</T>
          </View>
          <Card style={{ padding: 20 }}>
            <T size={18} weight="s">Connect to your server</T>
            <T size={13} color={C.muted} style={{ marginTop: 2, marginBottom: 16 }}>The address you open Vigilode at on the computer.</T>
            <Field
              label="Server address"
              value={url}
              onChangeText={setUrl}
              placeholder="vigilode.yourcompany.in"
              keyboardType="url"
              onSubmitEditing={go}
              returnKeyType="go"
              right={<Icon name="globe-outline" size={18} color={C.faint} />}
            />
            {error ? <T size={13} color={C.red} style={{ marginBottom: 12 }}>{error}</T> : null}
            <Btn title="Connect" icon="arrow-forward" onPress={go} busy={busy} />
          </Card>
          <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 6, marginTop: 6 }}>
            <Icon name="wifi" size={16} color={C.faint} style={{ marginTop: 2 }} />
            <T size={12.5} color={C.faint} style={{ flex: 1 }}>On the same Wi-Fi as the computer that runs Vigilode, its address works too, for example 192.168.1.20:3000.</T>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Backdrop>
  );
}
