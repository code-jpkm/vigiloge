// More: who is signed in, alerts on this phone, every other screen this person may open, password, sign out.
import { useEffect, useState } from 'react';
import { View, Pressable, Modal, Linking } from 'react-native';
import Constants from 'expo-constants';
import { Screen, Card, T, Btn, Icon, Field, Label, Section, IconBtn, Chip } from '../components/ui';
import { api, serverUrl } from '../api';
import { useSession } from '../session';
import { pagesFor } from '../roles';
import { pushState } from '../alerts';
import { C, ROLE_NAME, alpha } from '../theme';
import { initials } from '../format';

export default function MoreScreen({ navigation }) {
  const { me, config, signOut, changeServer } = useSession();
  const [push, setPush] = useState('');
  const [pw, setPw] = useState(false);
  const [tested, setTested] = useState('');
  const pages = pagesFor(me.role);
  useEffect(() => { pushState().then(setPush); }, []);
  const test = async () => {
    setTested('Sending…');
    try {
      const r = await api('/api/push/test', { method: 'POST', body: {} });
      setTested(r.sent ? 'Sent' : 'Not sent');
    } catch {
      setTested('Not sent');
    }
  };
  const open = (path, title) => navigation.navigate('Web', { path, title });
  return (
    <Screen title="More" sub={config.companyName || 'Vigilode'}>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: C.primarySoft, borderWidth: 1, borderColor: alpha(C.primary, 0.4), alignItems: 'center', justifyContent: 'center' }}>
          <T size={18} weight="s" color={C.primary2}>{initials(me.name)}</T>
        </View>
        <View style={{ flex: 1 }}>
          <T size={17} weight="s" numberOfLines={1}>{me.name}</T>
          <T size={13} color={C.muted} numberOfLines={1}>{ROLE_NAME[me.role] || me.role} · {me.username}</T>
        </View>
      </Card>

      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Icon name="notifications" size={20} color={push === 'on' ? C.green : C.amber} />
        <View style={{ flex: 1 }}>
          <T size={14} weight="m">Alerts on this phone</T>
          <T size={12.5} color={C.muted}>{push === 'on' ? 'On, also when the app is closed.' : push ? 'Rings while the app is open.' : 'Checking…'}</T>
          {push && push !== 'on' && push !== 'not on a phone' ? <T size={11.5} color={C.faint}>{push.startsWith('notifications') ? `Phone settings: ${push}.` : 'Alerts with the app closed are not set up yet (ask your admin).'}</T> : null}
        </View>
        {push === 'on' ? <Btn title={tested || 'Test'} small kind="ghost" onPress={test} /> : null}
      </Card>

      {pages.length ? (
        <Section title="Screens">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {pages.map((p) => (
              <Pressable key={p.path} onPress={() => open(p.path, p.label)} style={({ pressed }) => [{ width: '48%', flexGrow: 1, backgroundColor: C.card, borderRadius: 18, borderWidth: 1, borderColor: C.line, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }, pressed && { opacity: 0.8 }]}>
                <View style={{ width: 34, height: 34, borderRadius: 11, backgroundColor: C.primarySoft, alignItems: 'center', justifyContent: 'center' }}><Icon name={p.icon} size={18} color={C.primary2} /></View>
                <T size={13.5} weight="m" style={{ flex: 1 }} numberOfLines={2}>{p.label}</T>
              </Pressable>
            ))}
          </View>
        </Section>
      ) : null}

      <Section title="Account">
        <Card style={{ paddingVertical: 4 }}>
          <Item icon="desktop-outline" text="Open the full web app" onPress={() => open('/home', 'Vigilode')} />
          <Item icon="key-outline" text="Change my password" onPress={() => setPw(true)} />
          {config.controlRoomPhone ? <Item icon="call-outline" text={`Call the control room (${config.controlRoomPhone})`} onPress={() => Linking.openURL(`tel:${config.controlRoomPhone}`)} /> : null}
          <Item icon="server-outline" text={`Server: ${serverUrl().replace(/^https?:\/\//, '')}`} onPress={changeServer} />
          <Item icon="log-out-outline" text="Sign out" color={C.red} onPress={() => signOut(false)} last />
        </Card>
      </Section>
      <T size={12} color={C.faint} style={{ textAlign: 'center', marginTop: 8 }}>Vigilode for Android {Constants.expoConfig?.version || ''}</T>

      <Password visible={pw} onClose={() => setPw(false)} />
    </Screen>
  );
}

function Item({ icon, text, onPress, color = C.ink, last }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, borderBottomWidth: last ? 0 : 1, borderBottomColor: C.line }, pressed && { opacity: 0.7 }]}>
      <Icon name={icon} size={19} color={color === C.ink ? C.muted : color} />
      <T size={14} color={color} style={{ flex: 1 }} numberOfLines={1}>{text}</T>
      <Icon name="chevron-forward" size={16} color={C.faint} />
    </Pressable>
  );
}

function Password({ visible, onClose }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [msg, setMsg] = useState('');
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (next !== again) return setMsg('The two new passwords are not the same.');
    setBusy(true);
    setMsg('');
    try {
      await api('/api/auth/password', { method: 'POST', body: { current, next } });
      setOk(true);
      setMsg('Password changed.');
      setCurrent(''); setNext(''); setAgain('');
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: C.bg2, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 18 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
            <T size={17} weight="s" style={{ flex: 1 }}>Change my password</T>
            <IconBtn icon="close" onPress={() => { setMsg(''); setOk(false); onClose(); }} label="Close" />
          </View>
          <Field label="Current password" value={current} onChangeText={setCurrent} secure />
          <Field label="New password" value={next} onChangeText={setNext} secure />
          <Field label="New password again" value={again} onChangeText={setAgain} secure />
          <Label style={{ textTransform: 'none', letterSpacing: 0, marginBottom: 12 }}>At least 10 characters, with letters and numbers.</Label>
          {msg ? <T size={13} color={ok ? C.green : C.red} style={{ marginBottom: 12 }}>{msg}</T> : null}
          <Btn title="Save the new password" icon="checkmark" onPress={save} busy={busy} />
        </View>
      </View>
    </Modal>
  );
}
