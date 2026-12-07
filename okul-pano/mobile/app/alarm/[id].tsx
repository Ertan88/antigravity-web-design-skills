import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { DayRow } from '../../src/alarmParts.tsx';
import {
  daysText,
  fillOnceDates,
  dayWord,
  DAY_LONG,
  isoWeekday,
  localIso,
  newAlarmId,
  nextDateFor,
  occurrences,
  untilText,
  useAlarmPermission,
  useMyAlarms,
  type AlarmGroup,
  type MyAlarm,
} from '../../src/alarms.ts';
import { useUpcomingHolidays } from '../../src/data.ts';
import { dateOfIso, DatePickSheet, isoOfDate } from '../../src/datePick.tsx';
import { Sheet } from '../../src/sheet.tsx';
import { Text, TextInput } from '../../src/text.tsx';
import { colors } from '../../src/theme.ts';
import { TimeWheel } from '../../src/wheelPick.tsx';
import { Button, Card, confirm, Loading, Screen, ToggleRow } from '../../src/ui.tsx';

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

type Draft = { time: string; label: string; days: number[]; date: string | null; skipHolidays: boolean; groupId: string | null };

/**
 * Alarm ekle / düzenle (tasarım A): kaydırmalı sayaç, kısa adlı günler (hafta sonu kırmızı) ve en sağda takvim,
 * alarm adı, grup ve "Tatillerde çalmasın". Gün seçilmezse alarm bir kez çalar. Gruptaki alarmın günleri ve tatil
 * ayarı grubundur: burada değişince gruptaki bütün alarmlar için değişir.
 */
export default function AlarmEdit() {
  const { id, grup } = useLocalSearchParams<{ id: string; grup?: string }>();
  const [store, save] = useMyAlarms();
  const holidays = useUpcomingHolidays();
  const alarmPerm = useAlarmPermission();
  const existing = store?.alarms.find((a) => a.id === id) ?? null;
  const isNew = !existing;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [newGroups, setNewGroups] = useState<AlarmGroup[]>([]);
  const [calendar, setCalendar] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  // Taslak, kayıtlar okununca bir kez kurulur (gruptaysa günleri grubun ayarından)
  useEffect(() => {
    if (!store || draft) return;
    const g = store.groups.find((x) => x.id === (existing?.groupId ?? grup));
    const base: Draft = existing
      ? { time: existing.time, label: existing.label, days: existing.days, date: existing.date, skipHolidays: existing.skipHolidays, groupId: existing.groupId }
      : { time: '07:00', label: '', days: [], date: null, skipHolidays: true, groupId: g?.id ?? null };
    setDraft(g ? { ...base, groupId: g.id, days: g.days, date: g.days.length ? null : (g.date ?? (existing ? base.date : null)), skipHolidays: g.skipHolidays } : base);
  }, [store, draft, existing, grup]);

  const groups = useMemo(() => [...(store?.groups ?? []), ...newGroups], [store, newGroups]);
  if (!store || !draft) {
    return (
      <Screen back title={isNew ? 'Alarm ekle' : 'Alarmı düzenle'}>
        <Loading />
      </Screen>
    );
  }
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  // Özel gün: takvimden seçilen gün (gün seçilmemiş ve gün saatin en yakın geldiği gün değilse)
  const special = !draft.days.length && draft.date !== null && draft.date !== nextDateFor(draft.time, now);
  const onceDate = draft.date && (special || draft.date >= localIso(now)) ? draft.date : nextDateFor(draft.time, now);
  const plan = { days: draft.days, date: draft.days.length ? null : onceDate, skipHolidays: draft.skipHolidays };
  const off = new Set((holidays.data?.holidays ?? []).map((h) => h.date));
  const probe: MyAlarm = { id: '', label: '', groupId: null, ...plan, date: plan.date, time: draft.time, on: true };
  const at = occurrences(probe, plan, off, now, 370, true)[0];

  const summary = draft.days.length ? daysText(draft.days) : special && draft.date ? dayWord(draft.date, now) : `Bir kez · ${dayWord(onceDate, now)}`;
  const dayLabel = (d: Date) => {
    const w = dayWord(localIso(d), now);
    if (w === 'Bugün' || w === 'Yarın') return w;
    if (!special && d.getTime() - now.getTime() < 6 * 86400000) return DAY_LONG[isoWeekday(d)];
    return `${DAY_LONG[isoWeekday(d)]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  };

  const store2 = () => {
    const groupsOut = groups.map((g) =>
      g.id === draft.groupId ? { ...g, days: draft.days, date: draft.days.length || !special ? null : draft.date, skipHolidays: draft.skipHolidays } : g,
    );
    const alarm: MyAlarm = {
      id: existing?.id ?? newAlarmId(),
      time: draft.time,
      label: draft.label.trim(),
      days: draft.days,
      date: draft.days.length ? null : onceDate,
      skipHolidays: draft.skipHolidays,
      groupId: draft.groupId,
      on: true,
    };
    const alarms = existing ? store.alarms.map((a) => (a.id === alarm.id ? alarm : a)) : [...store.alarms, alarm];
    // Hiç alarmı kalmayan yeni grup kaydedilmez
    return fillOnceDates({ alarms, groups: groupsOut.filter((g) => !newGroups.some((n) => n.id === g.id) || alarms.some((a) => a.groupId === g.id)) });
  };
  const onSave = () => {
    save(store2());
    router.back();
    // İzin eksikse alarm kurulurken ayar sayfası açılır (yoksa ekran kapalıyken alarm ekranı açılmaz)
    if (alarmPerm.missing) alarmPerm.fix();
  };
  const onDelete = async () => {
    if (!existing) return;
    if (!(await confirm('Alarmı sil', `${existing.time}${existing.label ? ` · ${existing.label}` : ''} alarmı silinsin mi?`, 'Sil'))) return;
    save({ ...store, alarms: store.alarms.filter((a) => a.id !== existing.id) });
    router.back();
  };
  const pickGroup = (g: AlarmGroup | null) => {
    if (!g) return set({ groupId: null });
    // Grubun günleri varsa alarm onları alır; günü olmayan grupta alarmın kendi seçimi grubun olur
    if (g.days.length || g.date) set({ groupId: g.id, days: g.days, date: g.days.length ? null : g.date, skipHolidays: g.skipHolidays });
    else set({ groupId: g.id });
  };

  return (
    <Screen
      back
      title={isNew ? 'Alarm ekle' : 'Alarmı düzenle'}
      right={
        <Button size="sm" onPress={onSave} style={{ paddingHorizontal: 16 }}>
          Kaydet
        </Button>
      }
    >
      <Card style={{ gap: 8, paddingVertical: 16 }}>
        <TimeWheel value={draft.time} onChange={(time) => set({ time, ...(!draft.days.length && !special ? { date: null } : {}) })} />
        <Text style={{ textAlign: 'center', fontSize: 14, fontWeight: '700', color: colors.ink }}>{at ? `${dayLabel(at)} · ${untilText(at, now)} sonra` : 'Önümüzdeki bir yıl içinde çalmıyor'}</Text>
      </Card>

      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ flex: 1, fontSize: 13.5, fontWeight: '700', color: colors.muted }}>Günler</Text>
          <Text style={{ fontSize: 13.5, fontWeight: '800', color: colors.brand }}>{summary}</Text>
        </View>
        <DayRow
          days={draft.days}
          onToggle={(d) => set({ days: draft.days.includes(d) ? draft.days.filter((x) => x !== d) : [...draft.days, d].sort(), date: null })}
          calendar={{ on: special, onPress: () => setCalendar(true) }}
        />
      </View>

      <View style={{ gap: 8 }}>
        <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.muted }}>Alarm adı</Text>
        <TextInput
          value={draft.label}
          onChangeText={(v) => set({ label: v.slice(0, 60) })}
          placeholder="Ör. Servise yetiş"
          placeholderTextColor={colors.subtle}
          style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15.5, color: colors.ink, backgroundColor: colors.card }}
        />
      </View>

      <View style={{ gap: 8 }}>
        <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.muted }}>Grup</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <GroupChip label="Yok" on={!draft.groupId} onPress={() => pickGroup(null)} />
          {groups.map((g) => (
            <GroupChip key={g.id} label={g.name} on={draft.groupId === g.id} onPress={() => pickGroup(g)} />
          ))}
          <GroupChip label="+ Yeni" on={false} onPress={() => setNaming('')} />
        </View>
      </View>

      <ToggleRow label="Tatillerde çalmasın" description="Okulun takvimindeki tatil ve ara tatiller" value={draft.skipHolidays} onChange={(v) => set({ skipHolidays: v })} />

      {!isNew && (
        <Button variant="delete" icon="trash-outline" onPress={() => void onDelete()}>
          Alarmı sil
        </Button>
      )}

      <DatePickSheet
        open={calendar}
        title=""
        value={special && draft.date ? dateOfIso(draft.date) : null}
        min={new Date(now.getFullYear(), now.getMonth(), now.getDate())}
        hint="Özel gün seçilince günler bırakılır; alarm yalnızca o gün çalar."
        pickLabel="Seç"
        onClose={() => setCalendar(false)}
        onPick={(d) => {
          set({ days: [], date: isoOfDate(d) });
          setCalendar(false);
        }}
      />
      <Sheet open={naming !== null} onClose={() => setNaming(null)}>
        <View style={{ gap: 12 }}>
          <Text style={{ fontSize: 18, fontWeight: '800', color: colors.ink }}>Yeni grup</Text>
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
              const g: AlarmGroup = { id: newAlarmId(), name: naming!.trim(), days: draft.days, date: null, skipHolidays: draft.skipHolidays };
              setNewGroups([...newGroups, g]);
              set({ groupId: g.id });
              setNaming(null);
            }}
          >
            Oluştur
          </Button>
        </View>
      </Sheet>
    </Screen>
  );
}

/** Grup seçim hapı: seçili olan marka renginin yumuşak zemininde */
function GroupChip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      onPress={onPress}
      style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 99, backgroundColor: on ? colors.brandSoft : colors.primarySoft }}
    >
      <Text style={{ fontSize: 14, fontWeight: '700', color: on ? colors.brand : colors.muted }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}
