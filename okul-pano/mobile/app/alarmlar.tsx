import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { DutyAlarm } from '../modules/duty-alarm/index.ts';
import { GroupBell, HeaderSquare } from '../src/alarmParts.tsx';
import {
  fillOnceDates,
  isPast,
  newAlarmId,
  nextAlarm,
  planOf,
  repeatText,
  turnOn,
  untilText,
  useAlarmPermission,
  useMyAlarms,
  whenText,
  type AlarmGroup,
  type AlarmStore,
  type MyAlarm,
} from '../src/alarms.ts';
import { useUpcomingHolidays } from '../src/data.ts';
import { Sheet } from '../src/sheet.tsx';
import { centeredText, Text, TextInput } from '../src/text.tsx';
import { colors, font } from '../src/theme.ts';
import { Toggle, Button, Card, confirm, Icon, Loading, Screen, T } from '../src/ui.tsx';

type Row = { kind: 'group'; group: AlarmGroup; items: MyAlarm[]; key: string } | { kind: 'alarm'; alarm: MyAlarm; key: string };

/**
 * Alarmlarım: üstte sıradaki alarm (kalan süre halkada), altında gruplar yan yana kutular (zil, ad, açık ve kapalı
 * alarm sayısı) ve tek alarmlar tek kartta liste. Sağ üstteki + alarm ekler. Bir alarma basılı tutunca seçim açılır: seçilen
 * alarmlar gruplanır ya da silinir.
 */
export default function Alarmlar() {
  const [store, save] = useMyAlarms();
  const holidays = useUpcomingHolidays();
  const alarmPerm = useAlarmPermission();
  const [selected, setSelected] = useState<string[] | null>(null);
  const [grouping, setGrouping] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);
  if (!store) {
    return (
      <Screen back title="Alarmlarım">
        <Loading />
      </Screen>
    );
  }
  const put = (next: AlarmStore) => save(fillOnceDates(next));
  const off = new Set((holidays.data?.holidays ?? []).map((h) => h.date));
  const next = nextAlarm(store, off, now);
  const singles = store.alarms.filter((a) => !a.groupId || !store.groups.some((g) => g.id === a.groupId));

  // Gruplar ve tek alarmlar ilk saatlerine göre sıralanır
  const rows: Row[] = [
    ...store.groups
      .map((g) => ({ kind: 'group' as const, group: g, items: store.alarms.filter((a) => a.groupId === g.id).sort((a, b) => a.time.localeCompare(b.time)), key: `g${g.id}` }))
      .filter((r) => r.items.length),
    ...singles.map((a) => ({ kind: 'alarm' as const, alarm: a, key: a.id })),
  ].sort((x, y) => (x.kind === 'group' ? x.items[0]!.time : x.alarm.time).localeCompare(y.kind === 'group' ? y.items[0]!.time : y.alarm.time));
  const groupRows = rows.filter((r): r is Extract<Row, { kind: 'group' }> => r.kind === 'group');
  const alarmRows = rows.filter((r): r is Extract<Row, { kind: 'alarm' }> => r.kind === 'alarm');

  const setOn = (ids: string[], on: boolean) =>
    put({ ...store, alarms: store.alarms.map((a) => (!ids.includes(a.id) ? a : on ? turnOn(a, store.groups) : { ...a, on: false })) });
  const toggle = (id: string) => selected && setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const removeSelected = async () => {
    if (!selected?.length) return;
    const ok = await confirm({
      title: 'Alarmları sil',
      message: `Seçilen ${selected.length} alarm silinir.`,
      tone: 'danger',
      icon: 'trash-outline',
      ...(selected.length > 1 ? { hold: true, holdLabel: 'Silmek için basılı tutun' } : { confirmLabel: 'Sil' }),
    });
    if (!ok) return;
    save({ ...store, alarms: store.alarms.filter((a) => !selected.includes(a.id)) });
    setSelected(null);
  };

  if (selected) {
    const all = singles.length > 0 && selected.length === singles.length;
    return (
      <Screen
        back
        backIcon="close"
        onBack={() => setSelected(null)}
        title={selected.length ? `${selected.length} alarm seçildi` : 'Alarm seçin'}
        right={
          <Pressable accessibilityRole="button" onPress={() => setSelected(all ? [] : singles.map((a) => a.id))} hitSlop={8}>
            <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.muted }}>{all ? 'Seçimi kaldır' : 'Tümünü seç'}</Text>
          </Pressable>
        }
        footer={
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button variant="secondary" style={{ flex: 1 }} onPress={() => setSelected(null)}>
              Kapat
            </Button>
            <Button variant="delete" style={{ flex: 1 }} disabled={!selected.length} onPress={() => void removeSelected()}>
              Sil
            </Button>
            <Button style={{ flex: 1 }} disabled={!selected.length} onPress={() => setGrouping(true)}>
              Grupla
            </Button>
          </View>
        }
      >
        {singles
          .slice()
          .sort((a, b) => a.time.localeCompare(b.time))
          .map((a) => {
            const on = selected.includes(a.id);
            const plan = planOf(a, store.groups);
            return (
              <Pressable key={a.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${a.time} ${a.label}`} onPress={() => toggle(a.id)}>
                <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: on ? 2 : 1, borderColor: on ? colors.brand : colors.border }}>
                  <Icon name={on ? 'checkbox' : 'square-outline'} size={26} color={on ? colors.brand : colors.subtle} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    {a.label ? <T size={font.md} weight="700" lines={1}>{a.label}</T> : null}
                    <Text style={{ fontSize: 30, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] }}>{a.time}</Text>
                    <T size={font.md} color={colors.muted} lines={1}>
                      {repeatText(plan, now)}
                    </T>
                  </View>
                </Card>
              </Pressable>
            );
          })}
        <GroupSheet
          open={grouping}
          count={selected.length}
          groups={store.groups}
          onClose={() => setGrouping(false)}
          onDone={(target) => {
            // Yeni grup ilk seçilen alarmın günlerini alır; var olan grupta alarmlar grubun günlerine uyar
            const first = store.alarms.find((a) => a.id === selected[0]);
            const group: AlarmGroup =
              typeof target === 'string'
                ? { id: newAlarmId(), name: target, days: first?.days ?? [], date: null, skipHolidays: first?.skipHolidays ?? true }
                : target;
            put({
              groups: typeof target === 'string' ? [...store.groups, group] : store.groups,
              alarms: store.alarms.map((a) => (selected.includes(a.id) ? { ...a, groupId: group.id } : a)),
            });
            setGrouping(false);
            setSelected(null);
            router.push({ pathname: '/alarm-grubu/[id]', params: { id: group.id } });
          }}
        />
      </Screen>
    );
  }

  return (
    <Screen back title="Alarmlarım" right={<HeaderSquare icon="add" label="Alarm ekle" onPress={() => router.push({ pathname: '/alarm/[id]', params: { id: 'yeni' } })} />}>
      {alarmPerm.missing && (
        <Pressable accessibilityRole="button" onPress={alarmPerm.fix}>
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.warningSoft, borderColor: colors.warningBorder }}>
            <Icon name="warning-outline" size={22} color={colors.warning} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }}>
                {alarmPerm.perm?.exact ? 'Ekran kapalıyken alarm açılmıyor' : 'Alarm saatinde çalmayabilir'}
              </Text>
              <T size={font.sm} color={colors.muted} style={{ lineHeight: 17 }}>
                {alarmPerm.perm?.exact
                  ? 'İzin verin: açılan sayfada "Tam ekran bildirimler" › Okul Yayın'
                  : 'İzin verin: açılan sayfada "Alarmlar ve hatırlatıcılar" › Okul Yayın'}
              </T>
            </View>
            <Icon name="chevron-forward" size={18} color={colors.muted} />
          </Card>
        </Pressable>
      )}

      {rows.length === 0 ? (
        <Card style={{ alignItems: 'center', gap: 8, paddingVertical: 26 }}>
          <Icon name="alarm" size={28} color={colors.muted} />
          <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>Henüz alarm yok</Text>
          <T size={font.md} color={colors.muted} style={{ textAlign: 'center' }}>
            Sağ üstteki + ile istediğiniz kadar alarm kurabilirsiniz.
          </T>
        </Card>
      ) : (
        <NextCard next={next} store={store} now={now} />
      )}

      {/* Gruplar üstte yan yana kutular (zil = grubun bütün alarmlarını aç/kapat, kutu = grubu aç);
          tek alarmlar altta tek kartta liste */}
      {groupRows.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {groupRows.map((r) => {
            const onCount = r.items.filter((a) => a.on).length;
            const on = onCount > 0;
            return (
              <Pressable
                key={r.key}
                accessibilityRole="button"
                accessibilityLabel={`${r.group.name} grubu, ${onCount} açık, ${r.items.length - onCount} kapalı`}
                onPress={() => router.push({ pathname: '/alarm-grubu/[id]', params: { id: r.group.id } })}
                style={({ pressed }) => ({ flexBasis: '30%', flexGrow: 1, maxWidth: '32%', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 22, paddingVertical: 14, paddingHorizontal: 8, alignItems: 'center', gap: 8, opacity: pressed ? 0.85 : 1 })}
              >
                <GroupBell on={on} name={r.group.name} size={46} round onPress={() => setOn(r.items.map((a) => a.id), !on)} />
                <Text style={{ fontSize: font.base, fontWeight: '800', color: on ? colors.brand : colors.ink }} numberOfLines={1}>
                  {r.group.name}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                    <Icon name="alarm" size={15} color={on ? colors.brand : colors.muted} />
                    <Text style={{ fontSize: font.md, fontWeight: '700', color: on ? colors.brand : colors.muted }}>{onCount}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                    <Icon name="notifications-off-outline" size={15} color={colors.muted} />
                    <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.muted }}>{r.items.length - onCount}</Text>
                  </View>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      {alarmRows.length > 0 && (
        <Card style={{ paddingVertical: 0, gap: 0 }}>
          {alarmRows.map((r, i) => {
            const a = r.alarm;
            const plan = planOf(a, store.groups);
            const past = isPast(a, plan, now);
            const active = a.on && !past;
            return (
              <Pressable
                key={r.key}
                accessibilityRole="button"
                accessibilityLabel={`${a.time} ${a.label}`}
                onPress={() => router.push({ pathname: '/alarm/[id]', params: { id: a.id } })}
                onLongPress={() => setSelected([a.id])}
                delayLongPress={350}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  {a.label ? (
                    <T size={font.md} weight="700" color={active ? colors.ink : colors.subtle} lines={1}>
                      {a.label}
                    </T>
                  ) : null}
                  <Text style={{ fontSize: 34, fontWeight: '800', color: active ? colors.ink : colors.subtle, fontVariant: ['tabular-nums'] }}>{a.time}</Text>
                  <T size={font.md} color={colors.muted} lines={1}>
                    {past ? 'Geçti' : repeatText(plan, now)}
                  </T>
                </View>
                <Toggle accessibilityLabel={`${a.time} alarmı`} value={active} onValueChange={(v) => setOn([a.id], v)} />
              </Pressable>
            );
          })}
        </Card>
      )}

      {singles.length > 1 && (
        <T size={font.sm} color={colors.faint} style={{ textAlign: 'center' }}>
          Gruplamak için bir alarma basılı tutun.
        </T>
      )}
      <T size={font.sm} color={colors.faint} style={{ lineHeight: 18 }}>
        {[
          '"Tatillerde çalmasın" seçilen alarm tatil ve ara tatilde çalmaz (okulun takviminden).',
          DutyAlarm ? 'Alarm kilit ekranında tam ekran açılır, 1 dakika çalar; 10 dakika ertelenebilir.' : Platform.OS === 'ios' ? "iPhone'da alarm bildirim olarak gelir." : null,
          'Alarmlar yalnızca bu telefonda saklanır.',
        ]
          .filter(Boolean)
          .join(' ')}
      </T>
    </Screen>
  );
}

/** Sıradaki alarm: kalan süre halkada, yanında adı, kalan süre ve günü; hepsi kapalıysa "Tüm alarmlar kapalı" */
function NextCard({ next, store, now }: { next: { alarm: MyAlarm; at: Date } | null; store: AlarmStore; now: Date }) {
  const size = 86;
  const stroke = 7;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const left = next ? next.at.getTime() - now.getTime() : 0;
  const day = 86400000;
  // Halka, son 24 saatte alarm yaklaştıkça dolar
  const fill = next ? Math.max(0.04, Math.min(1, 1 - left / day)) : 0;
  const mins = Math.ceil(left / 60000);
  const center = !next ? null : left < day ? { big: `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`, small: 'sa:dk' } : { big: String(Math.floor(left / day)), small: 'gün' };
  const name = next ? next.alarm.label || store.groups.find((g) => g.id === next.alarm.groupId)?.name || 'Alarm' : '';
  return (
    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Svg width={size} height={size} style={{ position: 'absolute' }}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.primarySoft} strokeWidth={stroke} fill="none" />
          {next && (
            <Circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              stroke={colors.brand}
              strokeWidth={stroke}
              fill="none"
              strokeLinecap="round"
              strokeDasharray={`${circ * fill} ${circ}`}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
          )}
        </Svg>
        {center ? (
          <>
            <Text style={{ ...centeredText(20), fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] }}>{center.big}</Text>
            <Text style={{ fontSize: font.xs, fontWeight: '600', color: colors.muted }}>{center.small}</Text>
          </>
        ) : (
          <Icon name="notifications-off-outline" size={28} color={colors.subtle} />
        )}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.muted }}>Sıradaki alarm</Text>
        {next ? (
          <>
            <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }} numberOfLines={1}>
              {name}
            </Text>
            <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.brand }}>{`${untilText(next.at, now)} sonra`}</Text>
            <T size={font.md} color={colors.muted} lines={1}>
              {whenText(next.at, now)}
            </T>
          </>
        ) : (
          <>
            <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink }}>Tüm alarmlar kapalı</Text>
            <T size={font.md} color={colors.muted}>
              Bir alarmı ya da grubu açınca burada görünür.
            </T>
          </>
        )}
      </View>
    </Card>
  );
}

/** "Grupla": yeni grubun adı ya da var olan bir grup */
function GroupSheet({ open, count, groups, onClose, onDone }: { open: boolean; count: number; groups: AlarmGroup[]; onClose: () => void; onDone: (target: string | AlarmGroup) => void }) {
  const [name, setName] = useState('');
  useEffect(() => {
    if (open) setName('');
  }, [open]);
  return (
    <Sheet open={open} onClose={onClose}>
      <View style={{ gap: 12 }}>
        <View>
          <Text style={{ fontSize: font.xl, fontWeight: '800', color: colors.ink }}>Grup oluştur</Text>
          <T size={font.md} color={colors.muted}>
            {`${count} alarm bu grupta toplanır.`}
          </T>
        </View>
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.muted }}>Grup adı</Text>
          <TextInput
            autoFocus
            value={name}
            onChangeText={(v) => setName(v.slice(0, 40))}
            placeholder="Ör. Nöbet günü"
            placeholderTextColor={colors.subtle}
            style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, fontSize: font.base, color: colors.ink, backgroundColor: colors.card }}
          />
        </View>
        {groups.length > 0 && (
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.muted }}>Ya da var olan gruba ekle</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {groups.map((g) => (
                <Pressable key={g.id} accessibilityRole="button" onPress={() => onDone(g)} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 99, backgroundColor: colors.primarySoft }}>
                  <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.muted }}>{g.name}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
        <Button disabled={!name.trim()} onPress={() => onDone(name.trim())}>
          Grupla
        </Button>
      </View>
    </Sheet>
  );
}
