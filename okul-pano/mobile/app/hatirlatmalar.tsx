import { useEffect, useState } from 'react';
import { useAuth } from '../src/auth.tsx';
import { AppState, Platform, Pressable, View } from 'react-native';
import { deviceToken, isMuted, mutePush, PUSH_TEXT, pushStatus, registerForPush, setMuted, type PushState } from '../src/push.ts';
import { deviceAccount } from '../src/api.ts';
import { AccountKind } from '../src/accountsSheet.tsx';
import { useReminderSettings, type ReminderSettings } from '../src/reminders.ts';
import { useInternshipAccess } from '../src/data.ts';
import { TimePickSheet } from '../src/timePick.tsx';
import { DutyAlarm } from '../modules/duty-alarm/index.ts';
import { Text } from '../src/text.tsx';
import { colors, tiles, type TileTone, font } from '../src/theme.ts';
import { Toggle, Badge, Card, Icon, Label, ListRow, Loading, Screen, T, type IconName } from '../src/ui.tsx';

/*
 * Bildirim ayarları: telefon bildirimleri (aç / kapat) ve nöbet hatırlatmaları tek sayfada.
 * Nöbet hatırlatmaları: her biri ayrı açılır, saatleri seçilir. Bildirimleri uygulama telefonun kendisinde kurar
 * (internet gerekmez); ayarlar bu telefonda saklanır.
 */

type Key = keyof ReminderSettings;
interface Row {
  key: Key;
  icon: IconName;
  tone: TileTone;
  title: string;
  text: string;
  /** Hazır seçenekler; sonunda her zaman "Özel saat" (saat kadranı açılır) */
  choices?: { label: string; patch: object; sel: (s: ReminderSettings) => boolean }[];
  /** Özel saatin yazıldığı alan ve şu anki özel saat (hazır seçenek seçiliyse null) */
  custom?: { field: string; value: (s: ReminderSettings) => string | null };
}

const PRESET_EVENING = ['19:00', '20:00', '21:00'];

const ROWS: Row[] = [
  {
    key: 'evening',
    icon: 'moon-outline',
    tone: 'sun',
    title: 'Akşamdan haber ver',
    text: '"Yarın nöbetçisiniz · 2. Kat"',
    choices: PRESET_EVENING.map((t) => ({ label: t, patch: { time: t }, sel: (s) => s.evening.time === t })),
    custom: { field: 'time', value: (s) => (PRESET_EVENING.includes(s.evening.time) ? null : s.evening.time) },
  },
  {
    key: 'morning',
    icon: 'sunny-outline',
    tone: 'peach',
    title: 'Nöbet sabahı',
    text: 'İlk dersten önce; nöbet yeri ve birlikte nöbetçiler',
    choices: ([30, 15] as const).map((n) => ({ label: `${n} dk önce`, patch: { before: n, at: null }, sel: (s) => !s.morning.at && s.morning.before === n })),
    custom: { field: 'at', value: (s) => s.morning.at },
  },
  { key: 'breaks', icon: 'notifications-outline', tone: 'mint', title: 'Teneffüs başında', text: 'Nöbet günü her teneffüste kısa bir bildirim' },
  { key: 'transport', icon: 'restaurant-outline', tone: 'lilac', title: 'Öğle ve taşımalı nöbeti', text: 'Taşımalı görev günü öğle arasından ve servis saatinden 10 dk önce' },
  {
    key: 'logbook',
    icon: 'signature',
    tone: 'rose',
    title: 'Gün sonu: nöbet defteri',
    text: 'Nöbet günü "Nöbet defterini imzalamayı unutmayın"',
    choices: [{ label: 'Son zilden 2 dk sonra', patch: { time: null }, sel: (s) => !s.logbook.time }],
    custom: { field: 'time', value: (s) => s.logbook.time },
  },
];

const INTERN_ROWS: Row[] = [
  {
    key: 'internship',
    icon: 'business-outline',
    tone: 'mint',
    title: 'İşletme günü',
    text: 'Öğrencileriniz işletmedeyken "Devam çizelgesini kontrol edin"',
    choices: [{ label: '15:00', patch: { time: '15:00' }, sel: (s) => s.internship.time === '15:00' }],
    custom: { field: 'time', value: (s) => (s.internship.time === '15:00' ? null : s.internship.time) },
  },
];

export default function Hatirlatmalar() {
  const [s, save] = useReminderSettings();
  // İşletme günü hatırlatması yalnızca koordinatör öğretmene
  const access = useInternshipAccess();
  const coordinator = Boolean(access.data?.enabled && access.data.coordinator);
  const { isTeacher, me, accounts } = useAuth();
  // Bu telefonda kayıtlı diğer hesaplar: her birinin bildirimi ayrı açılır / kapanır
  const others = accounts.filter((a) => a.userId !== me?.user.id);
  const [otherOn, setOtherOn] = useState<Record<string, boolean>>({});
  const [otherError, setOtherError] = useState<string | null>(null);
  useEffect(() => {
    void Promise.all(others.map(async (a) => [a.userId, !(await isMuted(a.userId))] as const)).then((rows) => setOtherOn(Object.fromEntries(rows)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts.length, me?.user.id]);
  const toggleOther = async (userId: string, on: boolean) => {
    const a = others.find((x) => x.userId === userId);
    if (!a) return;
    setOtherError(null);
    setOtherOn((m) => ({ ...m, [userId]: on }));
    try {
      const token = await deviceToken();
      if (a.refresh && token) await deviceAccount(a.server, a.refresh, on ? 'link' : 'unlink', token);
      await setMuted(userId, !on);
    } catch {
      setOtherOn((m) => ({ ...m, [userId]: !on }));
      setOtherError('Kaydedilemedi: internet bağlantınızı kontrol edip yeniden deneyin.');
    }
  };
  const [push, setPush] = useState<PushState | 'error' | null>(null);
  // Sayfaya her girişte telefonun gerçek izin durumu okunur
  useEffect(() => {
    void pushStatus().then(setPush).catch(() => undefined);
  }, []);
  // Tam ekran alarm izinleri (Android 12+: kesin alarm, 14+: tam ekran bildirim); ayarlardan dönünce yeniden bakılır
  // Özel saat seçilen satır (saat kadranı açık)
  const [picking, setPicking] = useState<Row | null>(null);
  const [alarmPerm, setAlarmPerm] = useState<{ exact: boolean; full: boolean } | null>(null);
  const readAlarmPerm = () => {
    try {
      if (DutyAlarm) setAlarmPerm({ exact: DutyAlarm.canExact(), full: DutyAlarm.canFullScreen() });
    } catch {
      setAlarmPerm(null);
    }
  };
  useEffect(() => {
    readAlarmPerm();
    const sub = AppState.addEventListener('change', (st) => st === 'active' && readAlarmPerm());
    return () => sub.remove();
  }, []);
  if (!s) {
    return (
      <Screen back title="Bildirim ayarları">
        <Loading />
      </Screen>
    );
  }
  const set = <K extends Key>(key: K, patch: Partial<ReminderSettings[K]>) => save({ ...s, [key]: { ...s[key], ...patch } });
  const setAlarm = async (v: boolean) => {
    set('morning', { alarm: v });
    if (!v || !DutyAlarm) return;
    if (!DutyAlarm.canExact()) DutyAlarm.openExactSettings();
    else if (!DutyAlarm.canFullScreen()) DutyAlarm.openFullScreenSettings();
  };

  const renderRows = (rows: Row[]) =>
    rows.map((r, i) => {
          const on = s[r.key].on;
          const customValue = r.custom?.value(s) ?? null;
          const chip = (key: string, label: string, sel: boolean, press: () => void) => (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityState={{ selected: sel }}
              onPress={press}
              style={{ paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: sel ? colors.ink : colors.border, backgroundColor: sel ? colors.ink : colors.card }}
            >
              <Text style={{ fontSize: font.sm, fontWeight: '700', color: sel ? colors.onPrimary : colors.muted }}>{label}</Text>
            </Pressable>
          );
          return (
            <View key={r.key} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider, paddingVertical: 13, paddingHorizontal: 14, gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: tiles[r.tone].bg, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={r.icon} size={21} color={tiles[r.tone].fg} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontSize: font.base, fontWeight: '700', color: colors.ink }}>{r.title}</Text>
                  <Text style={{ fontSize: font.sm, color: colors.faint, marginTop: 1, lineHeight: 17 }}>{r.text}</Text>
                </View>
                <Toggle
                  accessibilityLabel={r.title}
                  value={on}
                  onValueChange={(v) => set(r.key, { on: v } as never)}
                />
              </View>
              {on && r.choices && (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingLeft: 54 }}>
                  {r.choices.map((c) => chip(c.label, c.label, c.sel(s), () => set(r.key, c.patch as never)))}
                  {r.custom && chip('custom', customValue ? `Özel saat: ${customValue}` : 'Özel saat', Boolean(customValue), () => setPicking(r))}
                </View>
              )}
              {on && r.key === 'morning' && DutyAlarm && (
                <View style={{ paddingLeft: 54, gap: 6 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.ink }}>Alarm gibi çalsın</Text>
                      <Text style={{ fontSize: font.sm, color: colors.faint, lineHeight: 16 }}>Kilit ekranında tam ekran açılır, sessizde de 1 dakika çalar</Text>
                    </View>
                    <Toggle accessibilityLabel="Alarm gibi çalsın" value={s.morning.alarm} onValueChange={(v) => void setAlarm(v)} />
                  </View>
                  {s.morning.alarm && alarmPerm && (!alarmPerm.exact || !alarmPerm.full) && (
                    <Pressable accessibilityRole="button" onPress={() => (alarmPerm.exact ? DutyAlarm!.openFullScreenSettings() : DutyAlarm!.openExactSettings())}>
                      <Text style={{ fontSize: font.sm, fontWeight: '700', color: colors.warning, lineHeight: 17 }}>
                        {alarmPerm.exact ? 'Tam ekran için izin verin: "Tam ekran bildirimler" › Okul Yayın' : 'Saatinde çalması için izin verin: "Alarmlar ve hatırlatıcılar" › Okul Yayın'}
                      </Text>
                    </Pressable>
                  )}
                </View>
              )}
            </View>
          );
    });

  return (
    <Screen back title="Bildirim ayarları">
      {Platform.OS !== 'web' && (
        <Card style={{ paddingVertical: 4, gap: 0 }}>
          <ListRow
            tile={{ icon: 'phone-portrait-outline', tone: 'sky' }}
            title="Telefon bildirimleri"
            subtitle={push === 'error' ? 'Kaydedilemedi: internet bağlantınızı kontrol edip yeniden deneyin.' : push ? PUSH_TEXT[push] : undefined}
            right={push === 'ok' || push === 'local' ? <Badge tone="success">Açık</Badge> : push === 'off' || push === 'denied' ? <Badge tone="warning">Kapalı</Badge> : undefined}
            // Açıkken dokunmak kapatır, kapalıyken açar
            onPress={() =>
              void (push === 'ok' || push === 'local' ? mutePush().then(() => setPush('off')) : registerForPush().then((r) => setPush(r === 'denied' ? 'denied' : r))).catch(() =>
                setPush('error'),
              )
            }
            last
          />
        </Card>
      )}
      {Platform.OS !== 'web' && others.length > 0 && (
        <>
          <Label>Bu telefondaki diğer hesaplar</Label>
          <Card style={{ paddingVertical: 4, gap: 0 }}>
            {others.map((a, i) => (
              <View key={a.userId} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={{ fontSize: font.base, fontWeight: '700', color: colors.ink, flexShrink: 1 }} numberOfLines={1}>
                      {a.fullName}
                    </Text>
                    <AccountKind kind={a.kind} />
                  </View>
                  <T size={font.sm} color={colors.muted} lines={1}>
                    {!a.refresh ? 'Oturum kapalı: bildirim için bu hesaba bir kez şifreyle girin' : otherOn[a.userId] === false ? 'Bildirimleri bu telefona gelmiyor' : 'Bildirimleri bu telefona da gelir'}
                  </T>
                </View>
                <Toggle
                  accessibilityLabel={`${a.fullName} bildirimleri`}
                  value={Boolean(a.refresh) && otherOn[a.userId] !== false}
                  disabled={!a.refresh}
                  onValueChange={(v) => void toggleOther(a.userId, v)}
                />
              </View>
            ))}
          </Card>
          {otherError && (
            <T size={font.md} color={colors.danger}>
              {otherError}
            </T>
          )}
        </>
      )}
      {isTeacher && <Label>Nöbet hatırlatmaları</Label>}
      {isTeacher && (
      <Card style={{ padding: 0, gap: 0, overflow: 'hidden' }}>
        {renderRows(ROWS)}
      </Card>
      )}
      {coordinator && <Label>Mesleki eğitim</Label>}
      {coordinator && <Card style={{ padding: 0, gap: 0, overflow: 'hidden' }}>{renderRows(INTERN_ROWS)}</Card>}
      <TimePickSheet
        open={picking !== null}
        title={picking ? `${picking.title} · özel saat` : ''}
        value={picking?.custom?.value(s) ?? null}
        bells={false}
        onClose={() => setPicking(null)}
        onPick={(t) => {
          if (picking?.custom) set(picking.key, { [picking.custom.field]: t } as never);
          setPicking(null);
        }}
      />
      <T size={font.sm} color={colors.faint} style={{ lineHeight: 18 }}>
        Değişiklik bildirimleri her zaman açıktır: yerinize birisi görevlendirildiğinde, size yeni görev verildiğinde ya da nöbet çizelgesi değiştiğinde haber verilir.
        Hatırlatmalar bu telefonda kurulur; internet olmasa da gelir.
      </T>
      {Platform.OS === 'web' && (
        <T size={font.md} color={colors.muted}>
          Hatırlatmalar telefondaki Okul Yayın uygulamasında çalışır.
        </T>
      )}
    </Screen>
  );
}
