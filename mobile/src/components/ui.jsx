// The building blocks of every screen: background, glass cards, chips, buttons, fields, the number plate.
import { useState } from 'react';
import { View, Text, Pressable, TextInput, ActivityIndicator, ImageBackground, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { C, F, alpha } from '../theme';
import { plateText } from '../format';

const bg = require('../../assets/bg.jpg');

/** An icon from the Ionicons set (only this set is packed into the app, to keep it small). */
export function Icon({ name, size = 20, color = C.ink, style }) {
  return <Ionicons name={name} size={size} color={color} style={style} />;
}

/** The dusk background with the dark wash over it, as on the web app. */
export function Backdrop({ children, style }) {
  return (
    <View style={[{ flex: 1, backgroundColor: C.bg }, style]}>
      <View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]} pointerEvents="none">
        <ImageBackground source={bg} style={StyleSheet.absoluteFill} resizeMode="cover" />
      </View>
      <LinearGradient colors={['rgba(24,24,20,0.35)', 'rgba(24,24,20,0.78)', 'rgba(20,20,17,0.96)']} locations={[0, 0.45, 1]} style={StyleSheet.absoluteFill} />
      {children}
    </View>
  );
}

/** A screen: backdrop, a title line under the status bar, and scrolling content that can be pulled to refresh. */
export function Screen({ title, sub, right, left, children, onRefresh, refreshing = false, scroll = true, pad = true }) {
  const insets = useSafeAreaInsets();
  const body = scroll ? (
    <ScrollView
      contentContainerStyle={{ padding: pad ? 16 : 0, paddingBottom: 28 }}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.primary} colors={[C.primary]} progressBackgroundColor={C.bg2} /> : undefined}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  ) : <View style={{ flex: 1, padding: pad ? 16 : 0 }}>{children}</View>;
  return (
    <Backdrop>
      {title != null ? (
        <View style={[s.head, { paddingTop: insets.top + 10 }]}>
          {left}
          <View style={{ flex: 1 }}>
            <Text style={s.headTitle} numberOfLines={1}>{title}</Text>
            {sub ? <Text style={s.headSub} numberOfLines={1}>{sub}</Text> : null}
          </View>
          {right}
        </View>
      ) : <View style={{ height: insets.top }} />}
      {body}
    </Backdrop>
  );
}

export function Card({ children, style, onPress, tone }) {
  const edge = tone ? { borderColor: tone, borderLeftWidth: 3 } : null;
  if (onPress) {
    return (
      <Pressable onPress={onPress} style={({ pressed }) => [s.card, edge, pressed && { opacity: 0.82, transform: [{ scale: 0.995 }] }, style]}>
        {children}
      </Pressable>
    );
  }
  return <View style={[s.card, edge, style]}>{children}</View>;
}

export function T({ children, style, size = 14, weight = 'r', color = C.ink, numberOfLines, selectable }) {
  return <Text style={[{ fontFamily: F[weight], fontSize: size, color, lineHeight: Math.round(size * 1.45) }, style]} numberOfLines={numberOfLines} selectable={selectable}>{children}</Text>;
}

export function Label({ children, style }) {
  return <Text style={[s.label, style]}>{children}</Text>;
}

export function Chip({ children, color = C.muted, soft, style, icon }) {
  return (
    <View style={[s.chip, { backgroundColor: soft || alpha(color, 0.14), borderColor: alpha(color, 0.34) }, style]}>
      {icon ? <Icon name={icon} size={12} color={color} /> : <View style={[s.dot, { backgroundColor: color }]} />}
      <Text style={[s.chipText, { color }]} numberOfLines={1}>{children}</Text>
    </View>
  );
}

/** Buttons: "primary" (orange), "ghost" (glass), "danger" (red outline). */
export function Btn({ title, onPress, kind = 'primary', icon, busy = false, disabled = false, style, small = false }) {
  const off = disabled || busy;
  const press = () => {
    if (off) return;
    Haptics.selectionAsync().catch(() => {});
    onPress?.();
  };
  const inner = (
    <View style={[s.btnInner, small && { paddingVertical: 8, paddingHorizontal: 12 }]}>
      {busy ? <ActivityIndicator size="small" color={kind === 'primary' ? '#fff' : C.ink} /> : icon ? <Icon name={icon} size={small ? 16 : 18} color={kind === 'primary' ? '#fff' : kind === 'danger' ? C.red : C.ink} /> : null}
      {title ? <Text style={[s.btnText, small && { fontSize: 13 }, kind === 'danger' && { color: C.red }]} numberOfLines={1}>{title}</Text> : null}
    </View>
  );
  return (
    <Pressable onPress={press} disabled={off} style={({ pressed }) => [s.btn, kind !== 'primary' && s.btnGhost, kind === 'danger' && { borderColor: alpha(C.red, 0.4) }, off && { opacity: 0.55 }, pressed && { opacity: 0.8 }, style]}>
      {kind === 'primary' ? <LinearGradient colors={['#f2693b', '#db4520']} style={[StyleSheet.absoluteFill, { borderRadius: 14 }]} /> : null}
      {inner}
    </Pressable>
  );
}

export function IconBtn({ icon, onPress, color = C.ink, badge, label }) {
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} hitSlop={8} style={({ pressed }) => [s.iconBtn, pressed && { opacity: 0.7 }]}>
      <Icon name={icon} size={20} color={color} />
      {badge ? <View style={s.badge}><Text style={s.badgeText}>{badge > 99 ? '99+' : badge}</Text></View> : null}
    </Pressable>
  );
}

export function Field({ label, value, onChangeText, placeholder, secure, keyboardType, autoCapitalize = 'none', right, multiline, onSubmitEditing, returnKeyType, autoFocus, maxLength, inputRef }) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ marginBottom: 14 }}>
      {label ? <Label style={{ marginBottom: 6 }}>{label}</Label> : null}
      <View style={[s.field, focus && { borderColor: alpha(C.primary, 0.6) }, multiline && { minHeight: 96, alignItems: 'flex-start' }]}>
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={C.faint}
          secureTextEntry={secure}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          multiline={multiline}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
          onSubmitEditing={onSubmitEditing}
          returnKeyType={returnKeyType}
          autoFocus={autoFocus}
          maxLength={maxLength}
          style={[s.input, multiline && { textAlignVertical: 'top', paddingTop: 12 }]}
        />
        {right}
      </View>
    </View>
  );
}

/** The yellow Indian number plate, with the blue IND strip. */
export function Plate({ plate, size = 'm' }) {
  const big = size === 'l', small = size === 's';
  const fs = big ? 26 : small ? 12 : 16;
  return (
    <View style={[s.plate, big && { borderRadius: 10, borderWidth: 2.5 }, small && { borderRadius: 5, borderWidth: 1.5 }]}>
      <View style={[s.plateInd, big && { paddingHorizontal: 6 }, small && { paddingHorizontal: 3 }]}>
        <Text style={[s.plateIndText, big && { fontSize: 11 }, small && { fontSize: 6 }]}>IND</Text>
      </View>
      <Text style={[s.plateText, { fontSize: fs, paddingHorizontal: big ? 12 : small ? 5 : 8, paddingVertical: big ? 4 : small ? 1 : 2 }]} numberOfLines={1}>{plateText(plate)}</Text>
    </View>
  );
}

export function Stat({ label, value, sub, color = C.ink, icon, onPress, style }) {
  return (
    <Card onPress={onPress} style={[{ flex: 1, minWidth: 140, padding: 14 }, style]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {icon ? <Icon name={icon} size={15} color={C.muted} /> : null}
        <Label>{label}</Label>
      </View>
      <T size={26} weight="s" color={color} style={{ marginTop: 4 }}>{value}</T>
      {sub ? <T size={12} color={C.muted} numberOfLines={2}>{sub}</T> : null}
    </Card>
  );
}

export function Row({ k, v, children, last }) {
  return (
    <View style={[s.row, last && { borderBottomWidth: 0 }]}>
      <T size={13} color={C.muted} style={{ width: 108 }}>{k}</T>
      <View style={{ flex: 1 }}>{children || <T size={14}>{v}</T>}</View>
    </View>
  );
}

export function Empty({ icon = 'checkmark-circle', title, text, children }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: 40, paddingHorizontal: 24 }}>
      <View style={s.emptyIcon}><Icon name={icon} size={28} color={C.primary2} /></View>
      <T size={16} weight="s" style={{ marginTop: 14, textAlign: 'center' }}>{title}</T>
      {text ? <T size={13} color={C.muted} style={{ marginTop: 6, textAlign: 'center' }}>{text}</T> : null}
      {children}
    </View>
  );
}

export function Busy({ text = 'Loading…' }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: 48 }}>
      <ActivityIndicator color={C.primary} size="large" />
      <T size={13} color={C.muted} style={{ marginTop: 12 }}>{text}</T>
    </View>
  );
}

export function ErrorBox({ text, onRetry }) {
  return (
    <Card style={{ borderColor: alpha(C.red, 0.34), backgroundColor: 'rgba(80,30,26,0.55)' }}>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
        <Icon name="warning" size={20} color={C.red} />
        <T size={14} style={{ flex: 1 }}>{text}</T>
      </View>
      {onRetry ? <Btn title="Try again" kind="ghost" small onPress={onRetry} style={{ marginTop: 12, alignSelf: 'flex-start' }} /> : null}
    </Card>
  );
}

/** Choose one of a few: the segmented switch at the top of lists. */
export function Segments({ items, value, onChange }) {
  return (
    <View style={s.seg}>
      {items.map(([k, label, n]) => {
        const on = k === value;
        return (
          <Pressable key={k} onPress={() => { Haptics.selectionAsync().catch(() => {}); onChange(k); }} style={[s.segItem, on && s.segOn]}>
            <Text style={[s.segText, on && { color: '#fff' }]} numberOfLines={1}>{label}{n != null ? ` ${n}` : ''}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Progress({ value = 0, color = C.green }) {
  return (
    <View style={s.track}>
      <View style={[s.fill, { width: `${Math.max(2, Math.min(100, value))}%`, backgroundColor: color }]} />
    </View>
  );
}

export function Section({ title, right, children, style }) {
  return (
    <View style={[{ marginTop: 18 }, style]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
        <Label style={{ flex: 1 }}>{title}</Label>
        {right}
      </View>
      {children}
    </View>
  );
}

export const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12 },
  headTitle: { fontFamily: F.s, fontSize: 21, color: C.ink, letterSpacing: 0.1 },
  headSub: { fontFamily: F.r, fontSize: 13, color: C.muted, marginTop: -2 },
  card: { backgroundColor: C.card, borderRadius: 20, borderWidth: 1, borderColor: C.line, padding: 16, marginBottom: 12, overflow: 'hidden' },
  label: { fontFamily: F.m, fontSize: 11, color: C.muted, letterSpacing: 1.1, textTransform: 'uppercase' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, borderWidth: 1, alignSelf: 'flex-start' },
  chipText: { fontFamily: F.m, fontSize: 11.5 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  btn: { borderRadius: 14, overflow: 'hidden', minHeight: 46, justifyContent: 'center' },
  btnGhost: { backgroundColor: C.card2, borderWidth: 1, borderColor: C.line2 },
  btnInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, paddingHorizontal: 16 },
  btnText: { fontFamily: F.s, fontSize: 15, color: '#fff' },
  iconBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: C.card2, borderWidth: 1, borderColor: C.line },
  badge: { position: 'absolute', top: -3, right: -3, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.red, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  badgeText: { fontFamily: F.s, fontSize: 10, color: '#fff' },
  field: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: 14, borderWidth: 1, borderColor: C.line2, paddingHorizontal: 14 },
  input: { flex: 1, fontFamily: F.r, fontSize: 15, color: C.ink, paddingVertical: 12 },
  plate: { flexDirection: 'row', alignItems: 'stretch', backgroundColor: '#ffd21f', borderRadius: 7, borderWidth: 2, borderColor: '#111', overflow: 'hidden', alignSelf: 'flex-start' },
  plateInd: { backgroundColor: '#1f4fd1', justifyContent: 'flex-end', paddingHorizontal: 4, paddingBottom: 2 },
  plateIndText: { fontFamily: F.b, fontSize: 8, color: '#fff' },
  plateText: { fontFamily: F.b, color: '#111', letterSpacing: 1 },
  row: { flexDirection: 'row', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line, gap: 8 },
  emptyIcon: { width: 60, height: 60, borderRadius: 30, backgroundColor: C.primarySoft, alignItems: 'center', justifyContent: 'center' },
  seg: { flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 14, padding: 4, borderWidth: 1, borderColor: C.line, marginBottom: 14 },
  segItem: { flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center' },
  segOn: { backgroundColor: C.primary },
  segText: { fontFamily: F.m, fontSize: 13, color: C.ink2 },
  track: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
});
