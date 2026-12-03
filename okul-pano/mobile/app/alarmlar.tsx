import { useState } from 'react';
import { Platform, Pressable, Switch, TextInput, View } from 'react-native';
import { DutyAlarm } from '../modules/duty-alarm/index.ts';
import { DAY_SHORT, isPast, nextDateFor, REPEAT_LABELS, repeatText, useAlarmPermission, useMyAlarms, type AlarmRepeat, type MyAlarm } from '../src/alarms.ts';
import { DateField } from '../src/datePick.tsx';
import { Sheet, SheetScroll } from '../src/sheet.tsx';
import { Text } from '../src/text.tsx';
import { colors } from '../src/theme.ts';
import { TimeField } from '../src/timePick.tsx';
import { Button, Card, Chip, confirm, Icon, Loading, Screen, switchColors, T } from '../src/ui.tsx';

const REPEATS: AlarmRepeat[] = ['once', 'weekdays', 'school', 'daily', 'days'];
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Alarmlarım: kişinin kendi alarmları (tasarım: liste + "Alarm ekle"); okul günleri tatilde çalmaz */
export default function Alarmlar() {
  const [list, save] = useMyAlarms();
  const [edit, setEdit] = useState<MyAlarm | null>(null);
  const alarmPerm = useAlarmPermission();
  if (!list) {
    return (
      <Screen back title="Alarmlarım">
        <Loading />
      </Screen>
    );
  }
  const sorted = [...list].sort((a, b) => a.time.localeCompare(b.time));
  const put = (a: MyAlarm) => save(list.some((x) => x.id === a.id) ? list.map((x) => (x.id === a.id ? a : x)) : [...list, a]);
  const add = () => setEdit({ id: newId(), time: '07:00', label: '', repeat: 'school', days: [1, 2, 3, 4, 5], date: null, on: true });
  return (
    <Screen back title="Alarmlarım">
      {alarmPerm.missing && (
        <Pressable accessibilityRole="button" onPress={alarmPerm.fix}>
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.warningSoft, borderColor: colors.warningBorder }}>
            <Icon name="warning-outline" size={22} color={colors.warning} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 14.5, fontWeight: '800', color: colors.ink }}>
                {alarmPerm.perm?.exact ? 'Ekran kapalıyken alarm açılmıyor' : 'Alarm saatinde çalmayabilir'}
              </Text>
              <T size={12.5} color={colors.muted} style={{ lineHeight: 17 }}>
                {alarmPerm.perm?.exact
                  ? 'İzin verin: açılan sayfada "Tam ekran bildirimler" › Okul Yayın'
                  : 'İzin verin: açılan sayfada "Alarmlar ve hatırlatıcılar" › Okul Yayın'}
              </T>
            </View>
            <Icon name="chevron-forward" size={18} color={colors.muted} />
          </Card>
        </Pressable>
      )}
      {sorted.length === 0 && (
        <Card style={{ alignItems: 'center', gap: 8, paddingVertical: 26 }}>
          <Icon name="alarm" size={28} color={colors.muted} />
          <Text style={{ fontSize: 16, fontWeight: '800', color: colors.ink }}>Henüz alarm yok</Text>
          <T size={13} color={colors.muted} style={{ textAlign: 'center' }}>
            İstediğiniz saate istediğiniz kadar alarm kurabilirsiniz.
          </T>
        </Card>
      )}
      {sorted.map((a) => {
        const past = isPast(a);
        const active = a.on && !past;
        return (
          <Pressable key={a.id} accessibilityRole="button" accessibilityLabel={`${a.time} ${a.label}`} onPress={() => setEdit(a)}>
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 34, fontWeight: '800', color: active ? colors.ink : colors.subtle, fontVariant: ['tabular-nums'] }}>{a.time}</Text>
                <T size={13} color={colors.muted} lines={1}>
                  {[a.label || 'Alarm', past ? 'Geçti' : repeatText(a)].join(' · ')}
                </T>
              </View>
              <Switch
                accessibilityLabel={`${a.time} alarmı`}
                value={active}
                onValueChange={(v) => put({ ...a, on: v, ...(v && past ? { date: nextDateFor(a.time) } : {}) })}
                {...switchColors()}
              />
            </Card>
          </Pressable>
        );
      })}
      <Button icon="add" onPress={add}>
        Alarm ekle
      </Button>
      <T size={12.5} color={colors.faint} style={{ lineHeight: 18 }}>
        {[
          '"Okul günleri" hafta sonu, tatil ve ara tatilde çalmaz (okulun takviminden).',
          DutyAlarm ? 'Alarm kilit ekranında tam ekran açılır, 1 dakika çalar; 10 dakika ertelenebilir.' : Platform.OS === 'ios' ? "iPhone'da alarm bildirim olarak gelir." : null,
          'Alarmlar yalnızca bu telefonda saklanır.',
        ]
          .filter(Boolean)
          .join(' ')}
      </T>
      <AlarmSheet
        alarm={edit}
        isNew={Boolean(edit && !list.some((x) => x.id === edit.id))}
        onClose={() => setEdit(null)}
        onSave={(a) => {
          put(a);
          setEdit(null);
          // İzin eksikse alarm kurulurken ayar sayfası açılır (yoksa ekran kapalıyken alarm ekranı açılmaz)
          if (alarmPerm.missing) alarmPerm.fix();
        }}
        onDelete={async (a) => {
          if (!(await confirm('Alarmı sil', `${a.time}${a.label ? ` · ${a.label}` : ''} alarmı silinsin mi?`, 'Sil'))) return;
          save(list.filter((x) => x.id !== a.id));
          setEdit(null);
        }}
      />
    </Screen>
  );
}

function AlarmSheet({ alarm, isNew, onClose, onSave, onDelete }: { alarm: MyAlarm | null; isNew: boolean; onClose: () => void; onSave: (a: MyAlarm) => void; onDelete: (a: MyAlarm) => void }) {
  const [draft, setDraft] = useState<MyAlarm | null>(alarm);
  const [shown, setShown] = useState<string | null>(null);
  // Başka bir alarm açılınca taslak yenilenir
  if (alarm && alarm.id !== shown) {
    setShown(alarm.id);
    setDraft(alarm);
  }
  const a = draft;
  const set = (patch: Partial<MyAlarm>) => {
    if (a) setDraft({ ...a, ...patch });
  };
  const valid = Boolean(a && (a.repeat !== 'days' || a.days.length) && (a.repeat !== 'once' || a.date));
  return (
    <Sheet open={Boolean(alarm)} onClose={onClose}>
      {a && (
        <SheetScroll contentContainerStyle={{ gap: 14 }}>
          <Text style={{ fontSize: 19, fontWeight: '800', color: colors.ink }}>{isNew ? 'Alarm ekle' : 'Alarmı düzenle'}</Text>
          <TimeField label="Saat" value={a.time} bells={false} onChange={(v) => v && set({ time: v, ...(a.repeat === 'once' ? { date: nextDateFor(v) } : {}) })} />
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.ink }}>Ad</Text>
            <TextInput
              value={a.label}
              onChangeText={(v) => set({ label: v.slice(0, 60) })}
              placeholder="Ör. Servise yetiş"
              placeholderTextColor={colors.subtle}
              style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11, fontSize: 15, color: colors.ink, backgroundColor: colors.card }}
            />
          </View>
          <View style={{ gap: 8 }}>
            <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.ink }}>Tekrar</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {REPEATS.map((r) => (
                <Chip key={r} label={REPEAT_LABELS[r]} selected={a.repeat === r} onPress={() => set({ repeat: r, ...(r === 'once' && !a.date ? { date: nextDateFor(a.time) } : {}) })} />
              ))}
            </View>
            {a.repeat === 'days' && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                  <Chip key={d} label={DAY_SHORT[d]!} selected={a.days.includes(d)} onPress={() => set({ days: a.days.includes(d) ? a.days.filter((x) => x !== d) : [...a.days, d] })} />
                ))}
              </View>
            )}
            {a.repeat === 'once' && <DateField label="Gün" value={a.date} min={nextDateFor('00:00')} onChange={(v) => set({ date: v })} />}
            {a.repeat === 'school' && (
              <T size={12.5} color={colors.faint}>
                Hafta sonu, tatil ve ara tatilde çalmaz.
              </T>
            )}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Text style={{ flex: 1, fontSize: 15, fontWeight: '700', color: colors.ink }}>Açık</Text>
            <Switch accessibilityLabel="Alarm açık" value={a.on} onValueChange={(v) => set({ on: v })} {...switchColors()} />
          </View>
          <Button disabled={!valid} onPress={() => onSave(a)}>
            Kaydet
          </Button>
          {!isNew && (
            <Button variant="delete" icon="trash-outline" onPress={() => onDelete(a)}>
              Sil
            </Button>
          )}
        </SheetScroll>
      )}
    </Sheet>
  );
}
