import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { DayRow, GroupBell } from '../../src/alarmParts.tsx';
import { fillOnceDates, nextAlarm, planOf, turnOn, useMyAlarms, whenText, type AlarmStore } from '../../src/alarms.ts';
import { useUpcomingHolidays } from '../../src/data.ts';
import { Sheet } from '../../src/sheet.tsx';
import { Text, TextInput } from '../../src/text.tsx';
import { colors } from '../../src/theme.ts';
import { Button, Card, confirm, EditIconButton, Empty, Loading, Screen, switchColors, T } from '../../src/ui.tsx';

/**
 * Alarm grubu (tasarım 3B): grubun günleri üstte bir kez seçilir, bütün alarmlara uygulanır. Zil gruptaki bütün
 * alarmları birlikte açar ya da kapatır; alarmlar iki sütunlu kutulardadır, kutuya dokununca alarm düzenlenir.
 */
export default function AlarmGroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [store, save] = useMyAlarms();
  const holidays = useUpcomingHolidays();
  const [naming, setNaming] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);
  if (!store) {
    return (
      <Screen back title="Alarm grubu">
        <Loading />
      </Screen>
    );
  }
  const group = store.groups.find((g) => g.id === id);
  if (!group) {
    return (
      <Screen back title="Alarm grubu">
        <Empty icon="alarm" title="Grup bulunamadı" text="Grup silinmiş ya da dağıtılmış olabilir." />
      </Screen>
    );
  }
  const items = store.alarms.filter((a) => a.groupId === group.id).sort((a, b) => a.time.localeCompare(b.time));
  const onCount = items.filter((a) => a.on).length;
  const anyOn = onCount > 0;
  const off = new Set((holidays.data?.holidays ?? []).map((h) => h.date));
  const next = nextAlarm({ alarms: items, groups: store.groups }, off, now);
  const put = (next: AlarmStore) => save(fillOnceDates(next));
  const setAll = (on: boolean) =>
    put({ ...store, alarms: store.alarms.map((a) => (a.groupId !== group.id ? a : on ? turnOn(a, store.groups) : { ...a, on: false })) });

  const scatter = async () => {
    const ok = await confirm({
      title: 'Grubu dağıt',
      message: `"${group.name}" grubu kalkar; ${items.length} alarm tek tek listede kalır.`,
      confirmLabel: 'Dağıt',
      tone: 'warning',
    });
    if (!ok) return;
    put({
      alarms: store.alarms.map((a) => (a.groupId === group.id ? { ...a, ...planOf(a, store.groups), groupId: null } : a)),
      groups: store.groups.filter((g) => g.id !== group.id),
    });
    router.back();
  };
  const remove = async () => {
    const ok = await confirm({
      title: 'Grubu sil',
      message: `"${group.name}" grubu ve içindeki ${items.length} alarm silinir.`,
      tone: 'danger',
      icon: 'trash-outline',
      hold: true,
      holdLabel: 'Silmek için basılı tutun',
    });
    if (!ok) return;
    save({ alarms: store.alarms.filter((a) => a.groupId !== group.id), groups: store.groups.filter((g) => g.id !== group.id) });
    router.back();
  };

  return (
    <Screen back title={group.name} right={<EditIconButton label="Grubun adını değiştir" size={40} onPress={() => setNaming(group.name)} />}>
      <DayRow
        days={group.days}
        onToggle={(d) => {
          const days = group.days.includes(d) ? group.days.filter((x) => x !== d) : [...group.days, d].sort();
          put({ ...store, groups: store.groups.map((g) => (g.id === group.id ? { ...g, days, date: null } : g)) });
        }}
      />

      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <GroupBell on={anyOn} name={group.name} onPress={() => setAll(!anyOn)} size={46} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 17, fontWeight: '800', color: colors.ink }}>{anyOn ? 'Grup açık' : 'Grup kapalı'}</Text>
          <T size={13} color={colors.muted} lines={1}>
            {next ? `Sıradaki: ${whenText(next.at, now)}` : 'Zile dokunun: hepsi açılır'}
          </T>
        </View>
        <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 99, backgroundColor: anyOn ? colors.brandSoft : colors.primarySoft }}>
          <Text style={{ fontSize: 13, fontWeight: '800', color: anyOn ? colors.brand : colors.subtle }}>
            {onCount}/{items.length}
          </Text>
        </View>
      </Card>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {items.map((a) => (
          <Pressable
            key={a.id}
            accessibilityRole="button"
            accessibilityLabel={`${a.time} ${a.label}`}
            onPress={() => router.push({ pathname: '/alarm/[id]', params: { id: a.id } })}
            style={{ width: '48%', flexGrow: 1, minHeight: 104, borderRadius: 18, padding: 14, gap: 2, backgroundColor: a.on ? colors.brandSoft : colors.primarySoft, borderWidth: 1, borderColor: a.on ? 'transparent' : colors.border }}
          >
            <Text style={{ fontSize: 27, fontWeight: '800', color: a.on ? colors.brand : colors.subtle, fontVariant: ['tabular-nums'] }}>{a.time}</Text>
            <T size={12.5} weight="700" color={a.on ? colors.brand : colors.subtle} lines={1}>
              {a.label || ' '}
            </T>
            <View style={{ flex: 1 }} />
            <View style={{ alignItems: 'flex-end' }}>
              <Switch
                accessibilityLabel={`${a.time} alarmı`}
                value={a.on}
                onValueChange={(v) => put({ ...store, alarms: store.alarms.map((x) => (x.id !== a.id ? x : v ? turnOn(x, store.groups) : { ...x, on: false })) })}
                {...switchColors()}
              />
            </View>
          </Pressable>
        ))}
      </View>

      <Button variant="secondary" icon="add" onPress={() => router.push({ pathname: '/alarm/[id]', params: { id: 'yeni', grup: group.id } })}>
        Gruba alarm ekle
      </Button>
      <T size={12.5} color={colors.faint}>
        Grubun günü bir kez seçilir; bütün alarmlara uygulanır.
      </T>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button variant="secondary" style={{ flex: 1 }} onPress={() => void scatter()}>
          Grubu dağıt
        </Button>
        <Button variant="delete" style={{ flex: 1 }} onPress={() => void remove()}>
          Grubu sil
        </Button>
      </View>

      <Sheet open={naming !== null} onClose={() => setNaming(null)}>
        <View style={{ gap: 12 }}>
          <Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink }}>Grubun adı</Text>
          <TextInput
            autoFocus
            value={naming ?? ''}
            onChangeText={(v) => setNaming(v.slice(0, 40))}
            placeholder="Grup adı"
            placeholderTextColor={colors.subtle}
            style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15.5, color: colors.ink, backgroundColor: colors.card }}
          />
          <Button
            disabled={!naming?.trim()}
            onPress={() => {
              save({ ...store, groups: store.groups.map((g) => (g.id === group.id ? { ...g, name: naming!.trim() } : g)) });
              setNaming(null);
            }}
          >
            Kaydet
          </Button>
        </View>
      </Sheet>
    </Screen>
  );
}
