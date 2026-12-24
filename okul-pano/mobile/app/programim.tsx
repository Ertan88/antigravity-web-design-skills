import { atClock } from '@okulpano/shared/time';
import { lunchBeforeNo, type Period } from '@okulpano/shared/bell';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../src/text.tsx';
import { useMeToday, useNow, type MeToday } from '../src/data.ts';
import { bellCalendar, classLabel, dateOfWeekday, lessonsOn, teacherDay, WEEKDAY_LONG, WEEKDAY_SHORT } from '../src/day.ts';
import { addIsoDays, isoWeekday, schoolDay } from '@okulpano/shared/schoolDay';
import { ACCENT, classTones, CoverTag, daySlots, LiveLesson, toMin, type Lesson } from '../src/lesson.tsx';
import { colors, font, tiles } from '../src/theme.ts';
import { Button, Card, Empty, ErrorNote, HolidayCard, Icon, Loading, Screen, T } from '../src/ui.tsx';
import { router } from 'expo-router';
import { useBoards } from '../src/boards.tsx';

/*
 * Ders programım: bugün üstte şu anki ders büyük kartta (kalan süre, ilerleme) ve sıradaki ders; altında günün
 * dersleri liste; biten saatler soluk, süren saat vurgulu. Dersler bitince altta bir sonraki okul günü. Başka bir gün seçilince o günün bütün saatleri listelenir.
 * Her ders saati ayrı satırdır; sınıflar renkli noktayla ayrılır, gün çiplerinde ders sayısı yazar.
 */

type Item = { kind: 'slot'; period: Period; lesson?: Lesson } | { kind: 'lunch'; from: string; to: string } | { kind: 'shift'; label: string };

export default function Programim() {
  return <ProgramimScreen back />;
}

/** Ders programım: Menü'den geri düğmeli, öğretmenin alt menüsünde (Program sekmesi) geri düğmesiz */
export function ProgramimScreen({ back }: { back?: boolean }) {
  const q = useMeToday();
  // Okulda akıllı tahta varsa derslere önceden içerik eklenir
  const hasBoards = (useBoards().data?.length ?? 0) > 0;
  const now = useNow(30_000);
  const data = q.data;
  const today = data ? teacherDay(data, now) : null;
  const [weekday, setWeekday] = useState<number | null>(null);
  const day = weekday ?? (today && today.now.weekday <= 5 ? today.now.weekday : 1);

  if (!data) {
    return (
      <Screen back={back} title="Ders programım">
        <ErrorNote error={q.error} />
        <Loading />
      </Screen>
    );
  }

  const lessons = data.lessons;
  const toneOf = classTones(lessons);
  const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => d <= 5 || lessons.some((l) => l.weekday === d));
  const isToday = today?.now.weekday === day;
  const nowMin = today ? Math.floor(today.now.secondsOfDay / 60) : 0;

  // Günün satırları: son dersten sonraki boş saatler yazılmaz; teneffüsten uzun ara (öğle arası) ayrı satır
  // Seçili günün bu haftaki tarihi (telefonun bugününe göre): o güne elle müdahale ve sınıfa özel zil ona göre
  const sections = daySlots(data, day, isToday ? today?.endsAt : null, today ? dateOfWeekday(today.now.isoDate, day) : undefined);
  const items = buildItems(sections, data.lunchThresholdMin);
  const slots = items.filter((i): i is Extract<Item, { kind: 'slot' }> => i.kind === 'slot');
  const count = slots.filter((s) => s.lesson).length;
  const first = slots.find((s) => s.lesson)?.period;
  const lastSlot = slots[slots.length - 1]?.period;

  // Bugün (tasarım 2A): biten saatler sırasında soluk, süren saat vurgulu; katlanan kutu yok
  const ended = (it: Item) => isToday && it.kind === 'slot' && toMin(it.period.end) <= nowMin;
  const isPast = (it: Item, i: number) => ended(it) || (isToday && it.kind !== 'slot' && items.slice(i + 1).some(ended));
  const isNow = (it: Item) => isToday && it.kind === 'slot' && toMin(it.period.start) <= nowMin && nowMin < toMin(it.period.end);
  // "Bitti" yalnızca son ders saati bitince; altında bir sonraki okul gününün dersleri
  const allDone = isToday && count > 0 && Boolean(lastSlot) && toMin(lastSlot!.end) <= nowMin;
  const next = allDone && today ? nextSchoolDay(data, today.now.isoDate) : null;

  return (
    <Screen
      back={back}
      title="Ders programım"
      subtitle={lessons.length ? `Haftalık ${lessons.length} ders saati` : undefined}
      refreshing={q.isRefetching}
      onRefresh={() => void q.refetch()}
    >
      {!data.teacher && (
        <Card tone="warning">
          <T weight="700">Hesabınız bir öğretmen kaydına bağlı değil</T>
          <T size={font.md} color={colors.muted}>
            Okul yöneticiniz hesabınızı öğretmen kaydınızla eşleştirince ders programınız burada görünür.
          </T>
        </Card>
      )}

      {data.teacher && hasBoards && (
        <Button variant="secondary" icon="paperclip" onPress={() => router.push('/tahta/hazirla')}>
          Derslerimi tahtaya hazırla
        </Button>
      )}
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {days.map((d) => {
          const on = d === day;
          // Haftalık dersler ve bu haftaki o güne verilen görev dersleri
          const n = today ? lessonsOn(data, dateOfWeekday(today.now.isoDate, d), d).length : lessons.filter((l) => l.weekday === d).length;
          return (
            <Pressable
              key={d}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${WEEKDAY_LONG[d]}, ${n} ders`}
              onPress={() => setWeekday(d)}
              style={{
                flex: 1,
                alignItems: 'center',
                paddingVertical: 8,
                borderRadius: 16,
                borderWidth: on ? 0 : 1,
                borderColor: today?.now.weekday === d ? colors.brand : colors.border,
                backgroundColor: on ? colors.primary : colors.card,
              }}
            >
              <Text style={{ fontSize: font.md, fontWeight: '800', color: on ? colors.onPrimary : colors.ink }}>{WEEKDAY_SHORT[d]}</Text>
              <Text style={{ fontSize: font.xs, fontWeight: '600', color: on ? colors.onPrimary : colors.faint, opacity: on ? 0.7 : 1 }}>{n ? `${n} ders` : 'boş'}</Text>
            </Pressable>
          );
        })}
      </View>

      {isToday && <LiveLesson data={data} />}

      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 4 }}>
        <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink, letterSpacing: -0.2 }}>
          {isToday ? 'Bugün' : WEEKDAY_LONG[day]}
        </Text>
        {first && lastSlot && (
          <T size={font.sm} color={colors.faint} weight="600">
            {isToday && allDone ? `${atClock(lastSlot.end)} bitti` : `${count} ders · ${first.start} – ${lastSlot.end}`}
          </T>
        )}
      </View>

      {isToday && today?.holiday ? (
        <HolidayCard label="Bugün" name={today.holiday} />
      ) : !count ? (
        <Card>
          <Empty icon="cafe-outline" title="Bu gün dersiniz yok" />
        </Card>
      ) : (
        <Card style={{ padding: 0, gap: 0, overflow: 'hidden' }}>
          {items.map((it, i) => (
            <ItemRow key={i} it={it} first={i === 0} past={isPast(it, i)} now={isNow(it)} tone={it.kind === 'slot' && it.lesson ? ACCENT[toneOf(it.lesson.className)] : null} />
          ))}
          {allDone && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16, borderTopWidth: 1, borderTopColor: colors.divider }}>
              <Icon name="checkmark-circle-outline" size={20} color={colors.success} />
              <T weight="700">Bugünkü dersleriniz bitti</T>
            </View>
          )}
        </Card>
      )}
      {next && (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 4 }}>
            <Text style={{ fontSize: font.lg, fontWeight: '800', color: colors.ink, letterSpacing: -0.2 }}>{next.label}</Text>
            <T size={font.sm} color={colors.faint} weight="600">
              {next.summary}
            </T>
          </View>
          <Card style={{ padding: 0, gap: 0, overflow: 'hidden' }}>
            {next.items.map((it, i) => (
              <ItemRow key={i} it={it} first={i === 0} tone={it.kind === 'slot' && it.lesson ? ACCENT[toneOf(it.lesson.className)] : null} />
            ))}
          </Card>
        </>
      )}
      {isToday && today?.halfDay && (
        <T size={font.md} color={colors.warning} weight="600" style={{ textAlign: 'center' }}>
          {today.halfDay} · yarım gün, son zil {today.endsAt}
        </T>
      )}
    </Screen>
  );
}

/** Günün satırları: son dersten sonraki boş saatler yazılmaz; teneffüsten uzun ara (öğle arası) ayrı satır */
function buildItems(sections: ReturnType<typeof daySlots>, lunchThresholdMin: MeToday['lunchThresholdMin']): Item[] {
  const items: Item[] = [];
  for (const s of sections) {
    const last = s.slots.reduce((m, x, i) => (x.lesson ? i : m), -1);
    if (last < 0) continue;
    if (sections.length > 1) items.push({ kind: 'shift', label: s.shift === 'morning' ? 'Sabahçı' : 'Öğlenci' });
    // Öğle arası: günün en uzun arası (panodaki hesapla aynı); öteki aralar teneffüs, satır olarak yazılmaz
    const lunchNo = lunchBeforeNo(s.slots.map((x) => x.period), lunchThresholdMin);
    s.slots.slice(0, last + 1).forEach((x, i, arr) => {
      const prev = arr[i - 1];
      if (prev && x.period.no === lunchNo) items.push({ kind: 'lunch', from: prev.period.end, to: x.period.start });
      items.push({ kind: 'slot', period: x.period, lesson: x.lesson });
    });
  }
  return items;
}

/** Bugünkü dersler bitince gösterilen bir sonraki okul günü: tatiller ve dersi olmayan günler atlanır (en çok 14 gün) */
function nextSchoolDay(data: MeToday, todayIso: string): { label: string; summary: string; items: Item[] } | null {
  const cal = bellCalendar(data);
  for (let k = 1; k <= 14; k++) {
    const date = addIsoDays(todayIso, k);
    const wd = isoWeekday(date);
    const sd = schoolDay(date, cal);
    if (sd.holiday || !lessonsOn(data, date, wd).length) continue;
    const items = buildItems(daySlots(data, wd, sd.endsAt, date), data.lunchThresholdMin);
    const slots = items.filter((i): i is Extract<Item, { kind: 'slot' }> => i.kind === 'slot');
    const n = slots.filter((x) => x.lesson).length;
    if (!n) continue;
    const when = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long' }).format(new Date(`${date}T12:00:00`));
    return { label: k === 1 ? `Yarın · ${WEEKDAY_LONG[wd]}` : `${WEEKDAY_LONG[wd]} · ${when}`, summary: `${n} ders · ${slots[0]!.period.start} – ${slots.at(-1)!.period.end}`, items };
  }
  return null;
}

/** Kısa liste satırı: "1. Ders" ve altında başlangıç – bitiş saati, sınıf · ders (renkli nokta); boş saat soluk; öğle arası ince satır */
function ItemRow({ it, first, past, now, tone }: { it: Item; first: boolean; past?: boolean; now?: boolean; tone: string | null }) {
  const border = { borderTopWidth: first ? 0 : 1, borderTopColor: colors.divider };
  if (it.kind === 'shift')
    return (
      <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4, ...border }}>
        <Text style={{ fontSize: font.md, fontWeight: '800', color: colors.muted }}>{it.label}</Text>
      </View>
    );
  if (it.kind === 'lunch')
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 16, backgroundColor: colors.bg, opacity: past ? 0.55 : 1, ...border }}>
        <Icon name="restaurant-outline" size={14} color={colors.subtle} />
        <Text style={{ fontSize: font.sm, fontWeight: '600', color: colors.faint }}>
          Öğle arası {it.from} – {it.to}
        </Text>
      </View>
    );
  const { period, lesson } = it;
  // İzinli öğretmen yerine girilen ders: turuncu zemin, "GÖREV" etiketi ve kimin yerine
  const cover = lesson?.coverFor;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: lesson ? 12 : 9,
        paddingHorizontal: 16,
        opacity: past ? 0.55 : 1,
        backgroundColor: now ? tiles.lilac.bg : cover ? colors.warningSoft : undefined,
        ...border,
      }}
    >
      <View style={{ width: 96 }}>
        <Text style={{ fontSize: font.sm, fontWeight: '800', color: colors.muted }}>{period.no}. Ders</Text>
        <Text style={{ fontSize: font.md, fontWeight: '600', color: colors.faint, fontVariant: ['tabular-nums'] }}>
          {period.start} – {period.end}
        </Text>
      </View>
      {lesson && cover ? (
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Text style={{ fontSize: font.base, fontWeight: '700', color: colors.ink, lineHeight: 20 }}>
              {classLabel(lesson.className)} · {lesson.subject}
            </Text>
            <CoverTag />
          </View>
          <Text style={{ fontSize: font.sm, fontWeight: '600', color: colors.muted }}>{cover} yerine</Text>
        </View>
      ) : lesson ? (
        <Text style={{ flex: 1, fontSize: font.base, fontWeight: '700', color: colors.ink, lineHeight: 20 }}>
          {classLabel(lesson.className)} · {lesson.subject}
        </Text>
      ) : (
        <Text style={{ flex: 1, fontSize: font.md, fontWeight: '500', color: colors.faint }}>Boş</Text>
      )}
      {tone && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: tone }} />}
    </View>
  );
}
