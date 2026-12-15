import { router } from 'expo-router';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from './text.tsx';
import { membershipLabel, useAuth } from './auth.tsx';
import { useBoards } from './boards.tsx';
import { useEvents, useExamSchedule, useExams, useFeature, useInbox, useMeToday, useNow, useUpcomingHolidays, type MeToday } from './data.ts';
import { relativeDayWord } from '@okulpano/shared/coverText';
import { examRoles } from '@okulpano/shared/examCore';
import { zonedParts } from '@okulpano/shared/time';
import { isLessonFree } from '@okulpano/shared/academicCalendar';
import { classDayPeriods, classLabel, clock, dative, dayTitle, localIso, schoolDayEnded, teacherDay } from './day.ts';
import { colors, tiles, type TileTone, font } from './theme.ts';
import { CoverTag } from './lesson.tsx';
import { Banner, Card, HeaderButton, Icon, ListRow, Loading, Screen, SectionTitle, T, Tile, type IconName } from './ui.tsx';
import { WebAppStrips } from './webStrips.tsx';
import { HeroLesson, HomeHero, InfoCard, Lift, heroTop } from './hero.tsx';

/** Sağ üstteki bildirim zili (okunmamış sayısıyla) */
export function NotificationsButton({ glass }: { glass?: boolean }) {
  const notes = useInbox('unread');
  return <HeaderButton glass={glass} icon="notifications-outline" label="Bildirimler" badge={notes.data?.unread ?? 0} onPress={() => router.push('/bildirimler')} />;
}

/** Logo yerine okulun baş harfi (logo görseli yüklenmemişse de aynı görünür) */
export function SchoolBadge({ name, size = 44 }: { name: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: colors.onPrimary, fontWeight: '800', fontSize: size * 0.42 }}>{name.trim().charAt(0).toLocaleUpperCase('tr-TR')}</Text>
    </View>
  );
}


/** Bugünkü nöbetin başlığı ve alt satırı (nöbet kutusu ve ana sayfadaki nöbet kartı) */
function dutyInfo(data: MeToday) {
  const today = data.week.find((d) => d.date === data.today);
  const duty = today?.duties[0];
  const label = !duty ? 'Nöbet' : duty.coveredBy ? 'Nöbetiniz devredildi' : duty.substituteFor ? 'Bugün görevlisiniz' : 'Bugün nöbetçisiniz';
  const caption = !duty
    ? 'Haftalık nöbet listesi'
    : duty.coveredBy
      ? `İzniniz nedeniyle ${duty.coveredBy} tutuyor`
      : duty.substituteFor
        ? `${duty.substituteFor} yerine`
        : duty.partners.length
          ? `Birlikte: ${duty.partners.join(', ')}`
          : 'Nöbet listesi için dokunun';
  return { duty, active: Boolean(duty && !duty.coveredBy), label, caption };
}

/** Bugünkü nöbet kutusu: nöbet varsa turuncu, yoksa beyaz */
export function DutyTile({ data, style }: { data: MeToday; style?: StyleProp<ViewStyle> }) {
  const { duty, active, label, caption } = dutyInfo(data);
  const tone: TileTone = active ? 'peach' : 'paper';
  return (
    <Tile tone={tone} icon="shield-checkmark-outline" label={label} caption={caption} headline={duty ? duty.area : 'Bugün yok'} onPress={() => router.push('/nobet')} style={style} />
  );
}

/** Ana sayfadaki nöbet kartı: nöbet varsa turuncu zeminli, yoksa beyaz */
function DutyCard({ data }: { data: MeToday }) {
  const { duty, active, label, caption } = dutyInfo(data);
  return (
    <InfoCard
      icon="shield-checkmark-outline"
      chip={active ? { bg: colors.card, fg: colors.warning } : { bg: colors.primarySoft, fg: colors.muted }}
      title={duty ? (active ? label : `${label}: ${duty.area}`) : 'Bugün nöbetiniz yok'}
      titleColor={active ? colors.warning : undefined}
      sub={duty ? (active ? `${duty.area} · ${caption}` : caption) : caption}
      onPress={() => router.push('/nobet')}
      style={active ? { backgroundColor: colors.warningSoft, borderColor: 'transparent' } : undefined}
    />
  );
}

/** Bugünkü nöbet (öğretmen kaydı olan editörün ana sayfasında): tam genişlikte nöbet kutusu */
export function TodayDutyCard({ data }: { data: MeToday }) {
  if (!data.teacher || data.week.find((d) => d.date === data.today)?.holiday) return null;
  return <DutyTile data={data} />;
}

export function IconTile({ name, tone = 'primary', size = 48 }: { name: IconName; tone?: 'primary' | 'warning' | 'muted' | 'danger' | 'gold'; size?: number }) {
  const t = {
    primary: [colors.primarySoft, colors.primary],
    warning: [colors.warningSoft, colors.warning],
    muted: [colors.primarySoft, colors.muted],
    danger: [colors.dangerSoft, colors.danger],
    gold: [colors.goldSoft, colors.gold],
  }[tone];
  return (
    <View style={{ width: size, height: size, borderRadius: size / 3, backgroundColor: t[0], alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={size / 2} color={t[1]} />
    </View>
  );
}



/** Öğretmenin ana ekranı (tasarım B): renkli başlıkta şu an kartı; üstüne binen hızlı işlemler, nöbet, sınav, gözlem, yaklaşanlar */
export function TeacherHome() {
  const { me, school, can, role } = useAuth();
  const today = useMeToday();
  const now = useNow(60_000);
  const day = today.data ? teacherDay(today.data, now) : null;
  const linked = Boolean(today.data?.teacher);
  const boards = useBoards();
  const hasBoards = (boards.data?.length ?? 0) > 0;
  const exam = useExamToday(today.data?.teacher?.id ?? null);
  const observing = day && !day.holiday ? day.lessons.find((l) => l.state === 'now')?.className : undefined;
  // Kadroda olmayan kişide (ör. memur) gözlem ve izin bildirme yok; rehber öğretmen gözlemi yine görür
  const quick: { label: string; icon: IconName; tone: TileTone; to: string }[] = [
    // Müdür izin bildirmez
    ...(linked && role !== 'owner' ? [{ label: 'İzin bildir', icon: 'calendar-plus' as IconName, tone: 'peach' as TileTone, to: '/izin' }] : []),
    // Duyurular: yetkisi olan yönetir, olmayan yayındakileri görür
    { label: 'Duyurular', icon: 'megaphone-outline', tone: 'sky', to: '/duyurular' },
    ...(linked ? [{ label: 'Hatırlatma', icon: 'alarm' as IconName, tone: 'sun' as TileTone, to: '/hatirlatmalar' }] : []),
    // Gözlem alt menüde; yerine sorun bildirme (12)
    { label: 'Okula bildir', icon: 'alert-triangle', tone: 'mint', to: '/sorun-bildir' },
    // Akıllı tahta: açtığı tahtanın kontrolü (sınav sayacı, dosya, uzat, kilitle); yoksa karekod okutma
    ...(hasBoards ? [{ label: 'Akıllı tahta', icon: 'qr-code-outline' as IconName, tone: 'lilac' as TileTone, to: '/tahta/benim' }] : []),
  ];
  const examCard = !day?.holiday && exam;
  // Gözlem paketinde değilse "gözlem ekle" kartı çıkmaz
  const conductOn = useFeature('conduct');
  const observeCard = observing && conductOn ? { title: `${dative(classLabel(observing))} gözlem ekle`, name: classLabel(observing) } : null;
  return (
    <Screen topColor={heroTop()} refreshing={today.isRefetching} onRefresh={() => void today.refetch()}>
      <HomeHero name={me?.user.fullName} school={school?.name} schoolType={school?.schoolType} role={school ? membershipLabel(school) : 'Öğretmen'} right={<NotificationsButton glass />}>
        {today.data && <HeroLesson data={today.data} />}
      </HomeHero>
      <Lift>
        <QuickCard items={quick} />
      </Lift>
      <WebAppStrips />
      {today.isLoading || !today.data || !day ? (
        <Loading />
      ) : (
        <>
          <AssignmentNotice data={today.data} />
          {!linked && can('conduct.counsel') ? null : !linked ? (
            <Card tone="warning">
              <T weight="700">Hesabınız bir öğretmen kaydına bağlı değil</T>
              <T size={font.md} color={colors.muted}>
                Öğretmenseniz, kendi nöbetlerinizi ve ders programınızı görmek için okul yöneticiniz Kişiler ve Yetkiler sayfasında hesabınızı öğretmen kaydınızla eşleştirsin.
              </T>
            </Card>
          ) : !day.holiday ? (
            <DutyCard data={today.data} />
          ) : null}
          {(examCard || observeCard) && (
            <View style={{ flexDirection: examCard && observeCard ? 'row' : 'column', gap: 10 }}>
              {examCard && (
                <InfoCard
                  compact={Boolean(observeCard)}
                  icon="clipboard-check"
                  chip={{ bg: colors.goldSoft, fg: colors.gold }}
                  title={examCard.title}
                  sub={observeCard ? examCard.short : examCard.sub}
                  onPress={() => router.push('/sinav-takvimi')}
                />
              )}
              {observeCard && (
                <InfoCard
                  compact={Boolean(examCard)}
                  icon="clipboard-text"
                  chip={{ bg: colors.successSoft, fg: colors.success }}
                  title={examCard ? `${observeCard.name} gözlem` : observeCard.title}
                  sub={examCard ? 'Şu anki dersiniz' : 'Şu anki dersiniz · artı / eksi tek dokunuş'}
                  onPress={() => router.push('/gozlem')}
                />
              )}
            </View>
          )}
          <UpcomingCard />
        </>
      )}
    </Screen>
  );
}

/** Sınav günü: öğretmenin gözetmen olduğu ya da dersinin bugünkü sınavları (bitmemiş olanlar) */
function useExamToday(teacherId: string | null) {
  const q = useExamSchedule();
  const now = useNow(30_000);
  if (!teacherId || !q.data) return null;
  const clockNow = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const mine = q.data.exams.filter((e) => {
    const r = examRoles(e, teacherId);
    return e.date === q.data.today && (r.proctor || r.subject) && !(e.end && e.end <= clockNow);
  });
  if (!mine.length) return null;
  const first = mine[0]!;
  const role = examRoles(first, teacherId).proctor ? 'gözetmen sizsiniz' : 'dersinizin sınavı';
  const what = `${first.classLabel || first.className} ${first.subject} · ${first.periodNo}. ders`;
  return {
    title: mine.length === 1 ? 'Bugün sınavınız var' : `Bugün ${mine.length} sınavınız var`,
    sub: `${what}${first.start ? ` · ${first.start}` : ''} · ${role}`,
    short: what,
  };
}

/** Hızlı işlemler: renkli alanın üstüne binen beyaz kartta tek satır simgeler */
function QuickCard({ items }: { items: { label: string; icon: IconName; tone: TileTone; to: string }[] }) {
  return (
    <Card style={{ flexDirection: 'row', paddingHorizontal: 6, paddingVertical: 14, gap: 0 }}>
      {items.map((q) => (
        <Pressable
          key={q.to}
          accessibilityRole="button"
          accessibilityLabel={q.label}
          onPress={() => router.push(q.to as never)}
          style={({ pressed }) => ({ flex: 1, alignItems: 'center', gap: 7, paddingHorizontal: 2, opacity: pressed ? 0.7 : 1 })}
        >
          <View style={{ width: 50, height: 50, borderRadius: 16, backgroundColor: tiles[q.tone].bg, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={q.icon} size={22} color={tiles[q.tone].fg} />
          </View>
          <Text numberOfLines={2} style={{ fontSize: font.xs, lineHeight: 14, fontWeight: '700', color: colors.ink, textAlign: 'center' }}>
            {q.label}
          </Text>
        </Pressable>
      ))}
    </Card>
  );
}

const DAY = 86400_000;
const isoMs = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
const shortDay = (iso: string) => dayTitle(iso, { day: 'numeric', month: 'long' });

/** Yaklaşanlar: önümüzdeki 30 günün en yakın 3 sınavı, etkinliği ya da tatili */
function UpcomingCard() {
  const exams = useExams();
  const events = useEvents();
  const holidays = useUpcomingHolidays();
  const now = useNow(60_000);
  const today = localIso(now);
  const until = new Date(isoMs(today) + 30 * DAY).toISOString().slice(0, 10);

  const rows: { key: string; date: string; icon: IconName; tone: TileTone; title: string; when: string }[] = [];
  for (const e of exams.data ?? []) {
    const d = localIso(new Date(e.examAt));
    if (e.isActive && Date.parse(e.examAt) >= now.getTime() && d <= until)
      rows.push({ key: `x${e.id}`, date: d, icon: 'hourglass-outline', tone: 'lilac', title: e.title, when: `${dayTitle(d)} · ${clock(e.examAt)}` });
  }
  for (const e of events.data ?? []) {
    if (e.isActive && e.date >= today && e.date <= until)
      rows.push({ key: `e${e.id}`, date: e.date, icon: 'calendar-event', tone: 'sky', title: e.title, when: [dayTitle(e.date), e.time, e.place].filter(Boolean).join(' · ') });
  }
  // Ardışık (hafta sonu arada olsa da) aynı adlı tatil günleri tek satır: "16 – 20 Kasım"
  const hs = [...(holidays.data?.holidays ?? [])].filter((h) => h.date >= today && h.date <= until).sort((a, b) => a.date.localeCompare(b.date));
  const groups: { name: string; from: string; to: string }[] = [];
  for (const h of hs) {
    const g = groups[groups.length - 1];
    if (g && g.name === h.name && isoMs(h.date) - isoMs(g.to) <= 3 * DAY) g.to = h.date;
    else groups.push({ name: h.name, from: h.date, to: h.date });
  }
  for (const g of groups) {
    const sameMonth = g.from.slice(0, 7) === g.to.slice(0, 7);
    const when = g.from === g.to ? dayTitle(g.from) : sameMonth ? `${Number(g.from.slice(8))} – ${shortDay(g.to)}` : `${shortDay(g.from)} – ${shortDay(g.to)}`;
    rows.push({ key: `h${g.from}`, date: g.from, icon: 'beach', tone: 'sun', title: g.name, when });
  }
  const list = rows.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 3);
  if (!list.length) return null;

  return (
    <>
      <SectionTitle
        right={
          <Pressable accessibilityRole="link" onPress={() => router.push('/yaklasanlar')} hitSlop={8}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
              <T size={font.md} weight="700" color={colors.faint}>
                Tümü
              </T>
              <Icon name="chevron-forward" size={14} color={colors.faint} />
            </View>
          </Pressable>
        }
      >
        Yaklaşanlar
      </SectionTitle>
      <Card style={{ padding: 0, gap: 0, overflow: 'hidden' }}>
        {list.map((r, i) => {
          const n = Math.round((isoMs(r.date) - isoMs(today)) / DAY);
          return (
            <View key={r.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 14, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}>
              <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: tiles[r.tone].bg, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={r.icon} size={19} color={tiles[r.tone].fg} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ fontSize: font.base, fontWeight: '700', color: colors.ink }}>
                  {r.title}
                </Text>
                <Text numberOfLines={1} style={{ fontSize: font.sm, color: colors.faint, marginTop: 1 }}>
                  {r.when}
                </Text>
              </View>
              <View style={{ paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, backgroundColor: tiles[r.tone].bg }}>
                <Text style={{ fontSize: font.sm, fontWeight: '800', color: tiles[r.tone].fg }}>{n <= 0 ? 'Bugün' : n === 1 ? 'Yarın' : `${n} gün`}</Text>
              </View>
            </View>
          );
        })}
      </Card>
    </>
  );
}

/**
 * İzinli öğretmen yerine görevler. Okul günü sürerken: bugünün henüz bitmemiş görev dersleri ("GÖREV" satırı).
 * Gün bitince (son zilden sonra, tatil ve hafta sonunda) bugünün görevi kalkar; sonraki okul gününde görev dersi ya da
 * başkasının yerine nöbeti varsa "Yarın" (ya da gün adı) bilgisi görünür. Görev yoksa hiçbir şey görünmez.
 */
export function AssignmentNotice({ data }: { data: MeToday }) {
  const now = useNow(60_000);
  if (!data.teacher) return null;
  const todayIso = zonedParts(now, data.timezone).isoDate;
  if (!schoolDayEnded(data, now)) {
    const left = teacherDay(data, now).lessons.filter((l) => l.coverFor && l.state !== 'past');
    if (!left.length) return null;
    return (
      <Pressable accessibilityRole="button" accessibilityLabel="Ders programım" onPress={() => router.push('/programim')}>
        <Card style={{ gap: 8, backgroundColor: colors.warningSoft }}>
          {left.map((l) => (
            <View key={l.period.no} style={{ gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <CoverTag />
                <Text style={{ fontSize: font.base, fontWeight: '800', color: colors.ink }}>
                  Bugün: {l.period.no}. ders ({l.period.start}) {classLabel(l.className)} {l.subject}
                </Text>
              </View>
              <Text style={{ fontSize: font.md, fontWeight: '600', color: colors.muted }}>{l.coverFor} yerine</Text>
            </View>
          ))}
        </Card>
      </Pressable>
    );
  }
  const next = data.nextSchoolDay;
  if (!next || next <= todayIso) return null;
  const word = relativeDayWord(next, todayIso);
  const lessons = (data.covers ?? []).filter((c) => c.date === next);
  const duties = (data.week.find((d) => d.date === next)?.duties ?? []).filter((d) => d.substituteFor);
  const shift = (c: { shift: 'morning' | 'afternoon' | null }) => (data.dualShift && c.shift === 'afternoon' ? 'afternoon' : 'morning');
  return (
    <>
      {lessons.length > 0 && (
        <Pressable accessibilityRole="button" accessibilityLabel="Ders programım" onPress={() => router.push('/programim')}>
          <Banner
            icon="school-outline"
            tone="warning"
            title={`${word} ${lessons.length} ek dersiniz var.`}
            text={lessons
              .map((c) => {
                const start = classDayPeriods(data, next, c.classId, shift(c)).find((p) => p.no === c.periodNo)?.start;
                return `${c.periodNo}. ders${start ? ` (${start})` : ''} ${classLabel(c.className)} ${c.subject}: ${c.absentName} yerine.`;
              })
              .join('\n')}
          />
        </Pressable>
      )}
      {duties.length > 0 && (
        <Pressable accessibilityRole="button" accessibilityLabel="Nöbetlerim" onPress={() => router.push('/nobet')}>
          <Banner
            icon="shield-checkmark-outline"
            tone="primary"
            title={`${word} nöbetiniz var: ${duties.map((d) => d.area).join(', ')}`}
            text={`${duties.map((d) => d.substituteFor).join(', ')} yerine görevlendirildiniz.`}
          />
        </Pressable>
      )}
    </>
  );
}

/** Günün durumu bandı: tam gün tatil ya da arife (yarım gün); normal günde görünmez */
export function DayBanner({ data }: { data: MeToday }) {
  const now = useNow(60_000);
  const day = teacherDay(data, now);
  if (isLessonFree(day.holiday)) return <Banner icon="school-outline" tone="gold" title="Bugün ders yok" text={`${day.holiday} · zil çalmıyor, nöbet tutulmuyor`} />;
  if (day.holiday) return <Banner icon="sunny" tone="gold" title="Bugün tatil" text={`${day.holiday} · zil çalmıyor, panolar tatil görünümünde`} />;
  if (day.halfDay) return <Banner icon="partly-sunny" tone="warning" title={`Yarım gün · ${day.halfDay}`} text={`Dersler ${day.endsAt} saatinde biter; öğleden sonra tatil`} />;
  return null;
}

/** Öğretmen kaydı olan yöneticinin günü: sıradaki ders ve bugünkü nöbet (tatilde kısa bilgi) */
export function MyDayCard({ data }: { data: MeToday }) {
  const now = useNow(60_000);
  const day = teacherDay(data, now);
  if (!data.teacher) return null;
  const current = day.lessons.find((l) => l.state === 'now');
  const next = day.lessons.find((l) => l.state === 'next');
  const duty = data.week.find((d) => d.date === data.today)?.duties.find((d) => !d.coveredBy);
  const lesson = day.holiday
    ? { title: 'Bugün ders yok', subtitle: day.holiday }
    : current
      ? { title: `Şu an: ${classLabel(current.className)} · ${current.subject}`, subtitle: `${current.period.start} – ${current.period.end}` }
      : next
        ? { title: `Sıradaki: ${classLabel(next.className)} · ${next.subject}`, subtitle: `${next.period.start} – ${next.period.end}` }
        : { title: day.lessons.length ? 'Bugünkü dersleriniz bitti' : 'Bugün dersiniz yok', subtitle: 'Haftalık program için dokunun' };
  return (
    <Card style={{ paddingVertical: 4, gap: 0 }}>
      <ListRow icon="time-outline" title={lesson.title} subtitle={lesson.subtitle} onPress={() => router.push('/programim')} />
      <ListRow
        icon="shield-checkmark-outline"
        iconTone={duty && !day.holiday ? 'warning' : 'muted'}
        title={day.holiday ? 'Bugün nöbet yok' : duty ? `Bugün nöbet: ${duty.area}` : 'Bugün nöbetiniz yok'}
        subtitle={duty && !day.holiday ? (duty.partners.length ? `Birlikte: ${duty.partners.join(', ')}` : 'Nöbet listesi için dokunun') : 'Haftanın nöbetleri için dokunun'}
        onPress={() => router.push('/nobet')}
        last
      />
    </Card>
  );
}
