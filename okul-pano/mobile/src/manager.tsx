import { EMERGENCY_INFO } from '@okulpano/shared/emergency';
import { isLessonFree } from '@okulpano/shared/academicCalendar';
import { router } from 'expo-router';
import { relativeDayWord } from '@okulpano/shared/coverText';
import { Pressable, View } from 'react-native';
import { membershipLabel, useAuth } from './auth.tsx';
import { useControlCenter, useDutyDay, useMeToday, useNow, useSchoolQuery, type ControlCenter, type DutyDay } from './data.ts';
import { BoardSummaryCard } from './boardCard.tsx';
import { clock, teacherDay } from './day.ts';
import { HeroBell, HomeHero, InfoCard, Lift, heroTop } from './hero.tsx';
import { Text } from './text.tsx';
import { colors, font } from './theme.ts';
import { QuickAdd } from './quick.tsx';
import { AssignmentNotice, MyDayCard, NotificationsButton } from './teacher.tsx';
import { Banner, Card, ErrorNote, Icon, ListRow, Loading, Screen, SectionTitle, type IconName } from './ui.tsx';
import type { TileTone } from './theme.ts';

interface StatusCard {
  key: string;
  tone: TileTone;
  icon: IconName;
  label: string;
  value: string | number;
  caption: string;
  to: string;
}
import { WebAppStrips } from './webStrips.tsx';
import { DpaBanner } from './dpaBanner.tsx';
import { PlanEndNotice } from './planEnd.tsx';

/** Yöneticinin ana ekranı (tasarım B): renkli başlıkta zil şeridi; üstüne binen dört durum kartı, uyarılar, tahta, hızlı ekle */
/** Gösterilen günün boşlukları (yalnızca bant için gereken alanlar); gün bitince sonraki okul günü */
interface CoverSummary {
  date: string;
  today: string;
  holiday: string | null;
  absent: { fullName: string }[];
  lessons: { cover: unknown; periodNo: number; className: string }[];
  duties: { substitute: unknown }[];
}

export function ManagerHome() {
  const { me: account, school, isTeacher, can } = useAuth();
  const center = useControlCenter();
  // İzinli öğretmenin boş dersleri ve nöbet yeri: tek satır uyarı; atama Ders görevlendirme ekranında
  const cover = useSchoolQuery<CoverSummary>('cover-day', { enabled: can('duties.manage'), refetchInterval: 60_000 });
  const openLessons = cover.data && !cover.data.holiday ? cover.data.lessons.filter((l) => !l.cover).length : 0;
  const me = useMeToday();
  // Nöbet alt menüde değil: bugünkü nöbetçi sayısı ve boş yer Merkez'deki Nöbet kutusunda
  const duty = useDutyDay();
  const c = center.data;

  // Pano durumu kutuda, onaylar alt menüde; listede yalnızca kutulara sığmayan işler kalır
  const attention = c
    ? [
        // Boş nöbet yerleri üstteki uyarı bandında (nöbet yetkisi olana); yetkisi yoksa burada bilgi olarak
        ...(can('duties.manage')
          ? []
          : c.dutyGaps.map((g) => ({
              key: `gap-${g.dutyId}`,
              icon: 'shield-checkmark-outline' as const,
              tone: 'warning' as const,
              title: `${g.area} nöbeti boş`,
              subtitle: `${g.teacherName} bugün izinli`,
              to: '/nobet',
            }))),
      ]
    : [];

  // Boş dersler: görevlendirme yetkisi olana uyarı kartı (İzinli sayısının altında ayrıntı)
  const coverWarn =
    can('duties.manage') && cover.data && openLessons > 0
      ? {
          title: `${openLessons} ders öğretmensiz`,
          sub: `${absentNames(cover.data.absent.map((a) => a.fullName))} ${relativeDayWord(cover.data.date, cover.data.today).toLocaleLowerCase('tr-TR')} izinli`,
        }
      : null;

  return (
    <Screen topColor={heroTop()} refreshing={center.isRefetching} onRefresh={() => void center.refetch()}>
      <HomeHero
        name={account?.user.fullName}
        school={school?.name}
        schoolType={school?.schoolType}
        role={school?.support ? 'Destek erişimi' : school ? membershipLabel(school) : 'Yönetici'}
        right={<NotificationsButton glass />}
      >
        {c?.emergency && (
          <Pressable accessibilityRole="button" onPress={() => router.push('/acil')}>
            <Banner tone="danger" icon="warning" title={`Acil durum sürüyor: ${EMERGENCY_INFO[c.emergency.type].label}`} text={[clock(c.emergency.startedAt), c.emergency.startedBy].filter(Boolean).join(' · ')} />
          </Pressable>
        )}
        {me.data ? <HeroBell data={me.data} /> : null}
      </HomeHero>
      <Lift>{c ? <KpiGrid cards={statusCards(c, cover.data, duty.data, can('duties.manage'), openLessons)} /> : <Card><Loading /></Card>}</Lift>
      <WebAppStrips />
      <DpaBanner />
      <PlanEndNotice />
      <ErrorNote error={center.error} />
      {c && (
        <>
          {me.data ? <HalfDayBanner data={me.data} /> : c.holiday ? <Banner icon="sunny" title={isLessonFree(c.holiday) ? 'Bugün ders yok' : 'Bugün tatil'} text={`${c.holiday}. Zil çalmıyor.`} /> : null}
          {me.data && <AssignmentNotice data={me.data} />}
          {coverWarn && (
            <InfoCard
              icon="warning-outline"
              chip={{ bg: colors.warningSoft, fg: colors.warning }}
              title={coverWarn.title}
              sub={coverWarn.sub}
              onPress={() => router.push('/gorevlendirme')}
              style={{ borderColor: colors.warning }}
            />
          )}
          <BoardSummaryCard />
          {attention.length > 0 && (
            <>
              <SectionTitle>İlgilenmeniz gerekenler</SectionTitle>
              <Card style={{ paddingVertical: 4 }}>
                {attention.map((a, i) => (
                  <ListRow key={a.key} icon={a.icon} iconTone={a.tone} title={a.title} subtitle={a.subtitle} onPress={() => router.push(a.to as never)} last={i === attention.length - 1} />
                ))}
              </Card>
            </>
          )}

          <QuickAdd only={['Duyuru', 'Kayan yazı']} title="" fill />

          {isTeacher && me.data?.teacher && (
            <>
              <SectionTitle>Benim günüm</SectionTitle>
              <MyDayCard data={me.data} />
            </>
          )}
        </>
      )}
    </Screen>
  );
}

/** İzinli öğretmenlerin adları: bir ya da iki kişide adlar, daha çoğunda sayı */
function absentNames(names: string[]) {
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} ve ${names[1]}`;
  return `${names.length} öğretmen`;
}

/** Yarım gün bandı (tatil renkli alanda gösterilir) */
function HalfDayBanner({ data }: { data: NonNullable<ReturnType<typeof useMeToday>['data']> }) {
  const now = useNow(60_000);
  const day = teacherDay(data, now);
  if (day.holiday || !day.halfDay) return null;
  return <Banner icon="partly-sunny" tone="warning" title={`Yarım gün · ${day.halfDay}`} text={`Dersler ${day.endsAt} saatinde biter; öğleden sonra tatil`} />;
}

/** Dört durum kartı (2 × 2): renkli alanın üstüne biner; alt satırın rengi durumu söyler */
function KpiGrid({ cards }: { cards: StatusCard[] }) {
  const accent = (c: StatusCard) => (c.key === 'air' ? colors.brand : c.tone === 'peach' ? colors.warning : c.tone === 'sun' ? colors.gold : c.tone === 'mint' ? colors.success : colors.muted);
  const rows = [cards.slice(0, 2), cards.slice(2, 4)];
  return (
    <View style={{ gap: 10 }}>
      {rows.map((row, r) => (
        <View key={r} style={{ flexDirection: 'row', gap: 10 }}>
          {row.map((c) => (
            <Pressable
              key={c.key}
              accessibilityRole="button"
              accessibilityLabel={`${c.label}: ${c.value}, ${c.caption}`}
              onPress={() => router.push(c.to as never)}
              style={({ pressed }) => ({ flex: 1, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 20, paddingVertical: 12, paddingHorizontal: 14, opacity: pressed ? 0.85 : 1 })}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: font.md, fontWeight: '700', color: colors.muted }}>{c.label}</Text>
                <Icon name={c.icon} size={18} color={accent(c)} />
              </View>
              <Text style={{ fontSize: font.xxl, lineHeight: 34, fontWeight: '800', letterSpacing: -0.6, color: colors.ink, fontVariant: ['tabular-nums'] }}>{c.value}</Text>
              <Text style={{ fontSize: font.sm, fontWeight: '700', color: accent(c) }} numberOfLines={1}>
                {c.caption}
              </Text>
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

/** Durum kartları: İzinli (boş ders varsa uyarı renginde), Nöbet, Panolar, Yayında */
function statusCards(c: ControlCenter, cover: CoverSummary | undefined, duty: DutyDay | undefined, canCover: boolean, openLessons: number): StatusCard[] {
  const open = duty ? duty.entries.filter((e) => e.onLeave && !e.substitute).length : 0;
  const people = duty ? new Set(duty.entries.map((e) => (e.onLeave ? e.substitute?.teacherId : e.teacherId)).filter(Boolean)).size : 0;
  const off = c.screens.offline;
  // Son zilden sonra sunucu yarını verir; hangi gün olduğu kutuda yazar (yanındaki Nöbet kutusu bugünü gösterir)
  const dayWord = cover && cover.date !== cover.today ? relativeDayWord(cover.date, cover.today) : '';
  const absentText = !cover
    ? ''
    : cover.holiday
      ? `${dayWord ? '' : 'Bugün '}${isLessonFree(cover.holiday) ? 'ders yok' : 'tatil'}`
      : openLessons
        ? `${openLessons} ders boş`
        : cover.absent.length
          ? dayWord
            ? 'Görevlendirildi'
            : 'Dersler görevlendirildi'
          : 'İzinli yok';
  return [
    {
      key: 'absent',
      tone: openLessons ? 'peach' : cover?.absent.length ? 'sun' : 'paper',
      icon: 'people-outline',
      label: 'İzinli',
      value: cover?.holiday ? '–' : (cover?.absent.length ?? '–'),
      caption: !cover ? '' : `${dayWord ? `${dayWord} · ` : ''}${absentText}`,
      to: canCover ? '/gorevlendirme' : '/nobet',
    },
    {
      key: 'duty',
      tone: open ? 'peach' : 'mint',
      icon: 'shield-checkmark-outline',
      label: 'Nöbet',
      value: !duty || duty.holiday ? '–' : people,
      caption: !duty ? '' : duty.holiday ? (isLessonFree(duty.holiday) ? 'Bugün ders yok' : 'Bugün tatil') : !duty.entries.length ? 'Nöbet girilmemiş' : open ? `${open} yer boş` : 'Bütün yerler dolu',
      to: '/nobet',
    },
    {
      key: 'screens',
      tone: 'ink',
      icon: 'tv-outline',
      label: 'Panolar',
      value: `${c.screens.online}/${c.screens.total}`,
      caption: c.screens.total === 0 ? 'Pano eklenmedi' : off.length ? (off.length === 1 ? `${off[0]!.name} kapalı` : `${off.length} pano kapalı`) : 'Hepsi çevrimiçi',
      to: '/panolar',
    },
    { key: 'air', tone: 'mint', icon: 'radio-outline', label: 'Yayında', value: c.onAir, caption: 'içerik', to: '/duyurular' },
  ];
}
