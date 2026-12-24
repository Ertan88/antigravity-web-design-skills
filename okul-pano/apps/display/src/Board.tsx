import { MONTH_NAMES, WEEKDAY_NAMES } from '@okulpano/shared/trNames';
import {
  achievementDesign,
  announcementOnAir,
  addIsoDays,
  compareClassNames,
  formatClock,
  nextSchoolDay,
  boardBell,
  shortClassLabeler,
  classShift,
  bellClassDays,
  classSetLabel,
  lessonCounts,
  isInternshipSubject,
  lessonsNow,
  otherBells,
  schoolDay,
  isSleepTime,
  nextWake,
  zonedToEpoch,
  quoteOfDay,
  SPECIAL_THEMES,
  todayInHistory,
  resolveLayout,
  resolveScreenDisplay,
  isLiteMode,
  webViewVersion,
  type ScreenDisplay,
  specialThemeFor,
  type BoardModule,
  type DisplayAnnouncement,
  type LayoutItem,
  type ScreenLiveStatus,
  blockLabel,
  computeBellStatus,
  isBirthdayToday,
  isWithinWindow,
  periodLabel,
  zonedParts,
  labelOf,
  schoolFullName,
  splitSchoolName,
  type LabelKey,
  examGroupClasses,
  groupExams,
  type ExamSlideRow,
  isLessonFree,
  lessonFreeNotice,
} from '@okulpano/shared/client';
import type { CSSProperties, ReactNode } from 'react';
import type { DisplayAuth } from './api.ts';
import { EmergencyScreen } from './components/Emergency.tsx';
import { GroupCard } from './components/GroupCard.tsx';
import { Header } from './components/Header.tsx';
import { ClockScreen } from './components/Remote.tsx';
import { BrandMark, BrandName } from './components/Brand.tsx';
import { LabelsContext } from './components/Labels.tsx';
import { SpecialMark } from './components/SpecialMark.tsx';
import { BookIcon, CakeIcon, CalendarIcon, CapIcon, LibraryIcon, MonitorIcon, ShieldIcon, TrophyIcon, UserMinusIcon, WifiOffIcon } from './components/Icons.tsx';
import { AchievementsCard, BookCard, EventsCard } from './components/LifeCards.tsx';
import { BirthdayCard, DutyCard, EmptyCard, ExamCard, LeaveCard } from './components/LeftColumn.tsx';
import { BellCard, LessonsCard } from './components/RightColumn.tsx';
import { Screensaver } from './components/Screensaver.tsx';
import { Slideshow } from './components/Slideshow.tsx';
import { Stage, STAGE_H, STAGE_W } from './components/Stage.tsx';
import { Ticker, type TickerEntry } from './components/Ticker.tsx';
import { Safe } from './components/Safe.tsx';
import { useClock, useDisplayData, useNightlyReload, useStatusReport, useWeather } from './hooks.ts';
import { isValidElement, useCallback, useEffect, useState } from 'react';

const NATIONAL_DAYS = new Set(['10-29', '04-23', '05-19', '08-30']);
/** "Ekim 2026" */
const monthName = (iso: string, timeZone: string) => new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone }).format(new Date(iso));

/** Açılış ekranı en az bu kadar görünür; ilerleme çubuğu bu sürede dolar */
const SPLASH_MIN_MS = 2600;

/** Açılış ekranı: veri gelse de en az SPLASH_MIN_MS görünür, sonra çubuk tamamlanıp kapanır (önizlemelerde de) */
function useSplash(ready: boolean) {
  const [minDone, setMinDone] = useState(false);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setMinDone(true), SPLASH_MIN_MS);
    return () => clearTimeout(t);
  }, []);
  const finishing = ready && minDone;
  useEffect(() => {
    if (!finishing || hidden) return;
    const t = setTimeout(() => setHidden(true), 350);
    return () => clearTimeout(t);
  }, [finishing, hidden]);
  return { show: !ready || !hidden, finishing };
}

/** Sütunda kalan alanı dolduran kartlar (listeler) */
const GROW = new Set<BoardModule>(['duties', 'lessons']);

export function Board({ auth, onUnauthorized }: { auth: DisplayAuth; onUnauthorized: (reason: string) => void }) {
  const { state, connection, lastUpdated, offsetMs, identifying, remote, power } = useDisplayData(auth, onUnauthorized);
  const now = useClock(offsetMs);
  const weather = useWeather(auth.token);
  useNightlyReload(!auth.preview);
  // Mobil uzaktan kumanda için: şu an gösterilen slayt ve panonun durumu sunucuya bildirilir
  const [shown, setShown] = useState<{ index: number; count: number; title: string | null; id: string | null }>({ index: 0, count: 0, title: null, id: null });
  const onShow = useCallback((v: { index: number; count: number; title: string | null; id: string | null }) => setShown(v), []);
  const splash = useSplash(Boolean(state));
  // Okul Yayın Pano TV uygulamasında: gizli ayarlar şifresi uygulamaya iletilir (tarayıcıda bu nesne yoktur)
  const tvPin = state?.school.settings.tvExitPin ?? null;
  const hasState = Boolean(state);
  useEffect(() => {
    if (!hasState || auth.preview) return;
    const w = window as { OkulYayinTV?: { setConfig(json: string): void }; __okulYayinTvKey?: string };
    if (!w.OkulYayinTV) return;
    // Uygulama, köprü anahtarını sayfa yüklenince verir; anahtar gelene kadar kısa aralıklarla yeniden denenir
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = () => {
      if (!w.__okulYayinTvKey && tries++ < 20) {
        timer = setTimeout(send, 500);
        return;
      }
      try {
        w.OkulYayinTV?.setConfig(JSON.stringify({ pin: tvPin, key: w.__okulYayinTvKey ?? null }));
      } catch {
        /* eski uygulama sürümü */
      }
    };
    send();
    return () => clearTimeout(timer);
  }, [tvPin, hasState, auth.preview]);

  if (!state || splash.show) {
    return (
      <Stage className="theme-dark">
        <div className="splash">
          <BrandMark size={120} className="splash-mark" />
          <BrandName className="splash-title" />
          <div className="splash-slogan">Okulunuzun Her Anı, Tek Ekranda</div>
          <div className="splash-sub">
            {connection === 'offline' ? (
              <>
                <WifiOffIcon size={24} /> Sunucuya bağlanılamıyor, yeniden deneniyor…
              </>
            ) : connection === 'unauthorized' ? (
              'Önizleme süresi doldu. TV için panoyu eşleştirin.'
            ) : (
              'Yükleniyor…'
            )}
          </div>
          {connection !== 'unauthorized' && (
            <div className={`splash-progress${splash.finishing ? ' is-done' : ''}`} role="progressbar" aria-label="Yükleniyor">
              <span />
            </div>
          )}
        </div>
      </Stage>
    );
  }

  const { school } = state;
  const s = school.settings;
  const today = zonedParts(now, school.timezone);
  const nowMs = now.getTime();

  // Nöbet yerine görevlendirme: o gün nöbeti başka öğretmen tutuyorsa onun adı görünür
  const substitutes = new Map((state.dutySubstitutions ?? []).filter((x) => x.date === today.isoDate).map((x) => [x.dutyId, x.teacherName]));
  // Yerine atanan varsa onun adı; öğretmen onaylı izinliyse ve kimse atanmadıysa yer adı kalır, ad boş kalır
  const duties = state.duties
    .filter((d) => d.weekday === today.weekday)
    .map((d) => (substitutes.has(d.id) ? { ...d, teacherName: substitutes.get(d.id)! } : d.leaveDates?.includes(today.isoDate) ? { ...d, teacherName: '' } : d));
  const leaves = state.leaves.filter((l) => l.startDate <= today.isoDate && l.endDate >= today.isoDate);
  // Panoda kısa sınıf adı: "9/B"; okulda başka program varsa onunkiler önekiyle ("ATP 9/A")
  const shortClass = shortClassLabeler(
    state.classes?.length ? state.classes.map((c) => c.name) : [...new Set(state.timetable.map((e) => e.className))],
  );
  const withShort = <T extends { className: string | null }>(x: T): T => (x.className ? { ...x, className: shortClass(x.className) } : x);
  const birthdays = state.birthdays.filter((b) => isBirthdayToday(b.monthDay, today)).map(withShort);

  // Okul günü: tam gün tatilde zil çalmaz; arifede (yarım gün) dersler halfDayEnd saatinde biter.
  // Tek zil, günün ders sayısına göre (o gün en geç biten sınıfın son dersi); ikili öğretimde her vardiyanın kendi zili
  const dual = Boolean(s.dualShift);
  const classInfo = state.classes ?? [];
  const calendar = {
    schedules: state.bellSchedules,
    holidays: state.holidays ?? [],
    halfDays: state.halfDays ?? [],
    halfDayEnd: s.halfDayEnd,
    lessonCounts: state.timetable.length ? lessonCounts(state.timetable, classInfo, dual) : null,
    // Sınıfa özel ziller (ör. 12. sınıfların 11 dersli günü) ve o güne elle müdahaleler
    bellClasses: state.timetable.length ? bellClassDays(state.timetable, classInfo) : null,
    overrides: state.bellOverrides ?? [],
    dualShift: dual,
  };
  const day = schoolDay(today.isoDate, calendar);
  // Bu panoda gösterilen sınıflar (ekran ayarı; boşsa bütün okul)
  const screenClasses = new Set(resolveScreenDisplay(state.display).classIds);
  const timetable = screenClasses.size ? state.timetable.filter((e) => e.classId && screenClasses.has(e.classId)) : state.timetable;
  const mainBell = day.holiday ? { shift: 'morning' as const, periods: [] } : boardBell(today.isoDate, calendar, dual, today.secondsOfDay);
  const schoolBellStatus = mainBell.periods.length ? computeBellStatus(mainBell.periods, today.secondsOfDay, s.lunchThresholdMin) : ({ kind: 'off' } as const);
  // Aynı gün başka zil çalan sınıflar (sınıfa özel düzen): okul zili bittiyse ve onların dersi sürüyorsa kart onların
  // zilini gösterir; ikisi birden sürüyorsa diğeri kartın altında tek satır
  const allNames = classInfo.map((c) => c.name);
  const nameOf = new Map(classInfo.map((c) => [c.id, c.name]));
  const others = day.holiday
    ? []
    : otherBells(today.isoDate, calendar, mainBell.shift).map((b) => ({
        label: classSetLabel(
          (b.classIds ?? []).map((id) => nameOf.get(id) ?? '').filter(Boolean),
          allNames,
        ),
        status: computeBellStatus(b.periods, today.secondsOfDay, s.lunchThresholdMin),
      }));
  const running = (k: string) => k === 'lesson' || k === 'break';
  const takeover = !running(schoolBellStatus.kind) && schoolBellStatus.kind !== 'before' ? others.find((o) => running(o.status.kind)) : undefined;
  const bell = takeover ? takeover.status : schoolBellStatus;
  const bellExtras = (takeover ? [] : others)
    .filter((o) => running(o.status.kind) && JSON.stringify(o.status) !== JSON.stringify(schoolBellStatus))
    .map((o) => ({ label: o.label, text: bellLine(o.status) }));
  const bellOwner = takeover?.label ?? null;
  const periods = mainBell.periods.length ? mainBell.periods : null;
  const lessonPeriod = bell.kind === 'lesson' ? bell.period : bell.kind === 'break' || bell.kind === 'before' ? bell.next : null;
  // O ders saatinde dersi olan sınıflar (dersleri bitmiş sınıflar listelenmez)
  // Doğal sınıf sırası (9-A, 9-B, 10-A…); kısa ada çevirmeden önce sıralanır
  const byClass = (x: { className: string }, y: { className: string }) => compareClassNames(x.className, y.className);
  // İşletmelerde mesleki eğitim dersi listelenmez: o sınıfın öğrencileri okulda değil işletmede
  const atSchool = (e: { subject: string }) => !isInternshipSubject(e.subject);
  const lessons = (day.holiday ? [] : lessonsNow(timetable, today.isoDate, calendar, classInfo, dual, today.secondsOfDay, s.lunchThresholdMin))
    .filter(atSchool)
    .sort(byClass)
    .map(withShort);
  // Dersler bitince ya da tatilde: sonraki ders günü (bayram, hafta sonu ve köprü tatili atlanır)
  const nextDay = bell.kind === 'after' || bell.kind === 'off' ? nextSchoolDay(today.isoDate, calendar) : null;
  const nextFirst = nextDay?.periods[0] ?? null;
  const shiftOf = new Map(classInfo.map((c) => [c.id, classShift(c, dual)]));
  const nextLessons =
    nextDay && nextFirst
      ? timetable.filter((e) => e.weekday === nextDay.weekday && e.periodNo === nextFirst.no && (shiftOf.get(e.classId ?? '') ?? 'morning') === 'morning' && atSchool(e)).sort(byClass).map(withShort)
      : [];
  const tomorrow = schoolDay(addIsoDays(today.isoDate, 1), calendar);
  const nextLabel = nextDay ? (nextDay.date === tomorrow.date ? 'Yarın' : dayLabel(nextDay.date)) : '';
  // Kart başlığının yanına kısa ad: bir hafta içindeyse yalnızca gün adı
  const nextShort = nextDay ? (nextDay.date === tomorrow.date ? 'Yarın' : nextDay.date <= addIsoDays(today.isoDate, 6) ? DAY_NAMES[nextDay.weekday]! : dayLabel(nextDay.date)) : '';
  const upcoming =
    bell.kind === 'after' && tomorrow.holiday
      ? isLessonFree(tomorrow.holiday)
        ? 'Yarın ders yok'
        : `Yarın tatil · ${tomorrow.holiday}`
      : bell.kind === 'after' && tomorrow.halfDay
        ? `Yarın ${tomorrow.halfDay} · yarım gün`
        : nextDay && nextFirst
          ? `${nextDay.date === tomorrow.date ? 'Yarın ilk ders' : `Sonraki ders günü: ${nextLabel}`} · ${nextFirst.start}`
          : null;
  const bellDay = { holiday: day.holiday, halfDay: day.halfDay, endsAt: day.endsAt, upcoming, extras: bellExtras, owner: bellOwner, shift: dual && !day.holiday ? mainBell.shift : null };

  // Yayın akışı: duyurunun günü, saat aralığı ve zilin durumu (ör. yalnızca teneffüste)
  const phase = bell.kind === 'lesson' ? 'lesson' : bell.kind === 'break' ? 'break' : 'other';
  const onAir = state.announcements.filter((a) => announcementOnAir(a.schedule, { weekday: today.weekday, secondsOfDay: today.secondsOfDay, phase }));


  // Okul hayatı kartları
  const achievementsLive = (state.achievements ?? []).filter((a) => isWithinWindow(nowMs, a.startsAt, a.endsAt)).map(withShort);
  // Her başarı için ayrı seçim: Başarılar kartında ve / veya duyuru alanında
  const achievementsNow = achievementsLive.filter((a) => a.showCard !== false);
  const book = (state.books ?? []).find((b) => isWithinWindow(nowMs, b.startsAt, b.endsAt)) ?? null;
  const events = (state.events ?? []).filter((e) => e.date >= today.isoDate);
  // Başarılar ve ayın öğrencisi duyurularda da hazır şablonla döner (motive edici, büyük ve fotoğraflı)
  const achievementSlides: DisplayAnnouncement[] = s.achievementSlides
    ? achievementsLive.filter((a) => a.showSlide !== false).map((a) => ({
        id: `achievement-${a.id}`,
        kind: 'design',
        title: a.name,
        body: null,
        imageUrl: null,
        youtubeUrl: null,
        durationSec: null,
        startsAt: a.startsAt,
        endsAt: a.endsAt,
        design: achievementDesign(a, monthName(a.startsAt ?? now.toISOString(), school.timezone)),
      }))
    : [];

  // Kayan yazı: okulun metinleri + hava durumu uyarısı, bugün tarihte, günün sözü, RSS başlıkları
  const quote = quoteOfDay(today.isoDate);
  const ticker: TickerEntry[] = [
    ...(s.tickerWeatherAlerts ? (weather?.alerts ?? []).map((a) => ({ kind: 'weather' as const, tag: 'Hava uyarısı', text: a.text })) : []),
    ...state.ticker.filter((t) => isWithinWindow(nowMs, t.startsAt, t.endsAt)).map((t) => t.text),
    ...(s.tickerHistory ? todayInHistory(today.monthDay).map((x) => ({ kind: 'history' as const, tag: 'Bugün tarihte', text: x })) : []),
    ...(s.tickerQuote ? [{ kind: 'quote' as const, tag: 'Günün sözü', text: `“${quote.text}” — ${quote.by}` }] : []),
    ...(state.rss ?? []).map((r) => ({ kind: 'rss' as const, tag: r.source, text: r.title })),
  ];

  // Sınav takvimi: bugünün bitmemiş sınavları (bu panonun sınıfları) ve "Şu an derste" kartındaki SINAV etiketi
  const nowClock = formatClock(today.secondsOfDay);
  const todayExams = day.holiday
    ? []
    : (state.scheduledExams ?? [])
        .filter((e) => e.date === today.isoDate && (!screenClasses.size || screenClasses.has(e.classId)) && !(e.end && e.end <= nowClock))
        .sort((a, b) => a.periodNo - b.periodNo || compareClassNames(a.className, b.className));
  // Günün ilk sınavı başladı mı (bitenler dahil): kartın altındaki başlık buna göre değişir
  const examsStartedToday =
    !day.holiday &&
    (state.scheduledExams ?? []).some(
      (e) => e.date === today.isoDate && (!screenClasses.size || screenClasses.has(e.classId)) && Boolean(e.start && e.start <= nowClock),
    );
  // Panoda kısa sınıf adıyla; "Şu an derste" kartında sınıf + ders saatine göre bulunur
  const examsShown = todayExams.map((e) => ({ ...e, classLabel: shortClass(e.className) }));
  const examsBySlot = new Map(examsShown.map((e) => [`${e.classId}|${e.periodNo}`, e]));
  // Kartın altında: henüz başlamamış, kartta gösterilen ders saatinden sonraki sınavlar
  const laterExams = examsShown.filter((e) => !(e.start && e.start <= nowClock) && e.periodNo !== lessonPeriod?.no);

  // İsteğe bağlı "Bugünkü sınavlar" slaytı: ders saati satırları, her satırda aynı kademenin aynı sınavı tek çip
  const examRows: ExamSlideRow[] = [...new Set(examsShown.map((e) => e.periodNo))]
    .sort((a, b) => a - b)
    .map((periodNo) => {
      const items = examsShown.filter((e) => e.periodNo === periodNo);
      return {
        periodNo,
        start: items[0]!.start,
        end: items[0]!.end,
        now: items.some((e) => Boolean(e.start && e.end && e.start <= nowClock && nowClock < e.end)),
        groups: groupExams(items).map((g) => ({
          key: g.key,
          label: g.label,
          subject: g.items[0]!.subject,
          kind: g.items[0]!.kind,
          classes: g.items.length > 1 ? examGroupClasses(g) : null,
        })),
      };
    });
  const examSlide: DisplayAnnouncement[] =
    s.examSlide && examRows.length
      ? [
          {
            id: 'exam-slide',
            kind: 'exams',
            title: labelOf(s.labels, 'todayExams'),
            body: null,
            imageUrl: null,
            youtubeUrl: null,
            durationSec: null,
            startsAt: null,
            endsAt: null,
            examRows,
          },
        ]
      : [];
  // Mesleki çalışma günü (ders yok): ortadaki alanda "Dersler 14 Eylül Pazartesi başlıyor" / "Ders yılı sona erdi"
  const lessonFreeSlide: DisplayAnnouncement[] = isLessonFree(day.holiday)
    ? [
        {
          id: 'lesson-free',
          kind: 'text',
          ...lessonFreeNotice(today.isoDate, new Set((state.holidays ?? []).map((h) => h.date))),
          imageUrl: null,
          youtubeUrl: null,
          durationSec: null,
          startsAt: null,
          endsAt: null,
        },
      ]
    : [];
  const slides = [...lessonFreeSlide, ...onAir, ...examSlide, ...achievementSlides];

  // Kartlar panonun düzenine göre (panoya özel ya da okulun) sol / sağ sütuna yerleşir
  const layout = state.layout ?? resolveLayout(s);
  // Düzende olup o gün içeriği olmayan kartlar kısa bir notla görünür (ayar kapalıysa hiç görünmez)
  const empty = (m: BoardModule, icon: ReactNode, title: string, message: string, className: string) =>
    s.showEmptyCards ? <EmptyCard key={m} icon={icon} title={title} message={message} className={className} /> : null;
  const label = (key: LabelKey) => labelOf(s.labels, key);
  // Kartlar okulun başlıklarını kullanır (Panel › Başlıklar)
  const renderModule = (m: BoardModule): ReactNode => {
    const node = renderCard(m);
    return node ? (
      <LabelsContext.Provider key={m} value={s.labels}>
        {node}
      </LabelsContext.Provider>
    ) : null;
  };
  const renderCard = (m: BoardModule): ReactNode => {
    switch (m) {
      case 'exams':
        return state.exams.length > 0 ? (
          <ExamCard key={m} exams={state.exams} now={now} timezone={school.timezone} />
        ) : (
          empty(m, <CapIcon size={22} />, label('exams'), 'Yaklaşan sınav yok', 'exam-card')
        );
      case 'duties':
        return !hasContent(m) ? (
          empty(m, <ShieldIcon size={22} />, label('dutyCard'), 'Bugün nöbet çizelgesi yok', 'duty-card')
        ) : (
          <DutyCard
            key={m}
            duties={duties}
            supervisor={(state.dutySupervisors ?? []).find((x) => x.date === today.isoDate)?.name ?? null}
            transport={(state.transportDuties ?? []).find((x) => x.date === today.isoDate)?.teacherNames ?? []}
            holiday={(state.holidays ?? []).find((x) => x.date === today.isoDate)?.name ?? null}
          />
        );
      case 'leaves':
        return leaves.length > 0 ? <LeaveCard key={m} leaves={leaves} /> : empty(m, <UserMinusIcon size={22} />, label('leaves'), 'Bugün izinli öğretmen yok', 'leave-card');
      case 'birthdays':
        return birthdays.length > 0 ? (
          <BirthdayCard key={m} birthdays={birthdays} nameFormat={s.birthdayNameFormat} />
        ) : (
          empty(m, <CakeIcon size={22} />, 'Doğum Günleri', 'Bugün doğum günü olan yok', 'birthday-card')
        );
      case 'bell':
        return <BellCard key={m} status={bell} day={bellDay} />;
      case 'lessons':
        return lessonPeriod || lessons.length ? (
          <LessonsCard
            key={m}
            entries={lessons}
            examsBySlot={examsBySlot}
            laterExams={laterExams}
            nowClock={nowClock}
            examsStarted={examsStartedToday}
            heading={bell.kind === 'lesson' || !lessonPeriod ? 'Şu An Derste' : 'Sıradaki Ders'}
            periodTitle={
              !lessonPeriod ? 'Ek ders saati' : bell.kind === 'lesson' ? periodLabel(lessonPeriod) : `${periodLabel(lessonPeriod)} · ${lessonPeriod.start}`
            }
          />
        ) : nextFirst && nextLessons.length ? (
          // Dersler bitti ya da tatil: sonraki ders gününün ilk dersi (tarihiyle)
          <LessonsCard key={m} entries={nextLessons} heading="Sıradaki Ders" periodTitle={`${nextShort} · ${nextFirst.start}`} />
        ) : (
          empty(m, <BookIcon size={22} />, 'Şu An Derste', 'Şu an ders yok', 'lessons-card')
        );
      // Eski düzenlerde kalmış olabilir: sınavlar artık "Şu an derste" kartında (ve isteğe bağlı slaytta)
      case 'todayExams':
        return null;
      case 'achievements':
        return achievementsNow.length ? (
          <AchievementsCard key={m} items={achievementsNow} />
        ) : (
          empty(m, <TrophyIcon size={22} />, 'Başarılarımız', 'Henüz eklenmiş başarı yok', 'achievements-card')
        );
      case 'events':
        return events.length ? (
          <EventsCard key={m} items={events} todayIso={today.isoDate} />
        ) : (
          empty(m, <CalendarIcon size={22} />, label('events'), 'Yaklaşan etkinlik yok', 'events-card')
        );
      case 'book':
        return book ? <BookCard key={m} book={book} /> : empty(m, <LibraryIcon size={22} />, label('book'), 'Bu hafta kitap seçilmedi', 'book-card');
    }
  };
  // Birleşik kart: içindekilerden içeriği olanlar aynı yerde sırayla döner; hiçbirinde içerik yoksa
  // (boş kartlar açıksa) ilkinin kısa notu görünür
  const renderItem = (item: LayoutItem): ReactNode => {
    if (!Array.isArray(item)) return renderModule(item);
    const withContent = item.filter(hasContent);
    if (!withContent.length) return renderModule(item[0]!);
    if (withContent.length === 1) return renderModule(withContent[0]!);
    return <GroupCard key={item.join('+')} members={withContent.map((m) => ({ id: m, node: renderModule(m) }))} grow={item.some((m) => GROW.has(m))} />;
  };
  const hasContent = (m: BoardModule): boolean => {
    switch (m) {
      case 'exams':
        return state.exams.length > 0;
      case 'duties':
        return (
          duties.length > 0 ||
          (state.dutySupervisors ?? []).some((x) => x.date === today.isoDate) ||
          (state.transportDuties ?? []).some((x) => x.date === today.isoDate && x.teacherNames.length > 0) ||
          (state.holidays ?? []).some((x) => x.date === today.isoDate)
        );
      case 'leaves':
        return leaves.length > 0;
      case 'birthdays':
        return birthdays.length > 0;
      case 'bell':
        return true;
      case 'lessons':
        return Boolean(lessonPeriod) || lessons.length > 0 || nextLessons.length > 0;
      case 'todayExams':
        return false;
      case 'achievements':
        return achievementsNow.length > 0;
      case 'events':
        return events.length > 0;
      case 'book':
        return Boolean(book);
      default:
        return true;
    }
  };
  // Bozulan kart yalnızca kendisi kaybolur; sütun ve diğer kartlar çalışmaya devam eder
  const safeCard = (node: ReactNode, i: number) => (
    <Safe key={isValidElement(node) && node.key != null ? node.key : i}>{node}</Safe>
  );
  const leftCards = layout.left.map(renderItem).filter(Boolean).map(safeCard);
  const rightCards = layout.right.map(renderItem).filter(Boolean).map(safeCard);

  const mourning = today.monthDay === '11-10';
  const silenceMinute = mourning && today.hour === 9 && (today.minute === 5 || today.minute === 6);

  // Özel günlerde (millî bayram, 10 Kasım, bayramlar…) hazır tema kendiliğinden uygulanır
  // Elle "Şimdi uygula" ile seçilen tema da filigranıyla gelir
  const special =
    (s.autoSpecialThemes ? specialThemeFor(today.isoDate) : null) ?? (s.specialTheme ? (SPECIAL_THEMES.find((t) => t.id === s.specialTheme) ?? null) : null);
  const display = resolveScreenDisplay(state.display);
  const portrait = display.orientation === 'portrait';
  const [stageW, stageH] = portrait ? [STAGE_H, STAGE_W] : [STAGE_W, STAGE_H];
  const classes = [
    'theme-' + s.theme,
    s.boardStyle && s.boardStyle !== 'classic' ? 'style-' + s.boardStyle : '',
    portrait ? 'orientation-portrait' : '',
    s.highContrast ? 'contrast-high' : '',
    s.textSize === 'large' ? 'text-large' : '',
    s.animations ? 'motion' : 'no-motion',
    NATIONAL_DAYS.has(today.monthDay) ? 'day-national' : '',
    mourning ? 'day-mourning' : '',
    special?.decor === 'festive' ? 'day-festive' : '',
    // Zeminde özel gün süslemesi var: kartlar opak olur, süsleme yalnızca kartların arasında görünür
    special ? 'has-decor' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const themeVars = { '--primary': special?.primary ?? s.primaryColor, '--accent': special?.accent ?? s.accentColor } as CSSProperties;

  // Gece / hafta sonu modu: ders dışı saatlerde ekran koruyucu ya da karartma. Uzaktan "Uyut" her zaman
  // ekran koruyucuya geçirir; "Uyandır" uyku saatinde de panoyu açık tutar.
  const offDay = today.weekday >= 6 || (state.holidays ?? []).some((h) => h.date === today.isoDate);
  const scheduledSleep = !identifying && isSleepTime({ settings: s, periods, secondsOfDay: today.secondsOfDay, offDay });
  const forcedSleep = power === 'sleep' && !identifying;
  const sleeping = forcedSleep || (scheduledSleep && power !== 'wake');
  // Uyku saatinde TV'yi kapat ve uyanma saatinde aç (Pano TV uygulaması; okul ayarı açıksa)
  const wakeAt =
    scheduledSleep && !forcedSleep && power !== 'wake' && s.sleepPowerOff
      ? cachedWake(`${today.isoDate}|${Math.floor(today.secondsOfDay / 60)}|${s.sleepBeforeMin}|${s.sleepAfterMin}|${s.sleepOffDays}|${s.sleepHoursMode}|${s.sleepWakeAt}|${s.sleepAt}|${Math.round(offsetMs / 60000)}`, () => {
          const w = nextWake({
            settings: s,
            fromIsoDate: today.isoDate,
            fromSecondsOfDay: today.secondsOfDay,
            addDays: addIsoDays,
            dayAt: (d) => {
              const sd = schoolDay(d, calendar);
              return { periods: sd.periods.length ? sd.periods : null, offDay: sd.weekday >= 6 || Boolean(sd.holiday) };
            },
          });
          return w ? zonedToEpoch(w.isoDate, w.secondsOfDay, school.timezone) - offsetMs : null;
        })
      : null;
  const powerKick = <TvPower wakeAt={wakeAt} />;
  const reporter = (
    <StatusReporter
      auth={auth}
      status={{
        slideIndex: shown.index,
        slideCount: shown.count,
        slideTitle: shown.title,
        slideId: shown.id,
        paused: remote.paused,
        sleeping,
        mode: state.emergency ? 'emergency' : display.mode,
      }}
      animations={display.animations}
    />
  );

  // Acil durum her şeyin önündedir: gece modu, yalnızca duyurular ve tam pano fark etmez
  if (state.emergency) {
    return (
      <Stage className={`${classes} mode-emergency`} style={themeVars} width={stageW} height={stageH}>
        {reporter}
        {powerKick}
        <EmergencyScreen
          emergency={state.emergency}
          now={now}
          timezone={school.timezone}
          schoolName={school.name}
          schoolType={s.schoolType}
          logoUrl={school.logoUrl}
          // Yalnızca paneldeki küçük önizleme (iframe) sessizdir; "Tam ekran aç" ile açılan sekmede siren çalar
          muted={window.self !== window.top}
        />
      </Stage>
    );
  }

  // Deneme ya da paket süresi doldu: içerik gösterilmez, okul yönetimine ne yapacağı söylenir
  if (school.subscriptionEnded) {
    return (
      <Stage className="theme-dark" width={stageW} height={stageH}>
        {reporter}
        {powerKick}
        <div className="splash">
          <BrandMark size={120} className="splash-mark" />
          <div className="splash-title">{splitSchoolName(school.name, s.schoolType).name}</div>
          {splitSchoolName(school.name, s.schoolType).type && <div className="splash-slogan">{splitSchoolName(school.name, s.schoolType).type}</div>}
          <div className="splash-sub">Okulyayın üyeliği sona erdi. Abonelik için okul yönetimi bizimle iletişime geçebilir.</div>
        </div>
      </Stage>
    );
  }

  if (sleeping && (s.sleepMode === 'screensaver' || forcedSleep)) {
    return (
      <Stage className={classes} style={themeVars} width={stageW} height={stageH}>
        {reporter}
        {powerKick}
        <Screensaver now={now} timezone={school.timezone} schoolName={school.name} schoolType={s.schoolType} logoUrl={school.logoUrl} />
      </Stage>
    );
  }

  const slideshow = (full: boolean) => (
    <Safe fallback={<section className={`card slideshow ${full ? 'slideshow-full' : ''}`} />}>
      <Slideshow
      announcements={slides}
      now={now}
      defaultDurationSec={s.slideDurationSec}
      maxDurationSec={s.slideMaxDurationSec ?? 60}
      videoSound={s.videoSound}
      schoolName={school.name}
      schoolType={s.schoolType}
      logoUrl={school.logoUrl}
      full={full}
      nav={remote.nav}
      paused={remote.paused}
      follow={remote.follow}
      onShow={onShow}
      />
    </Safe>
  );
  const time = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: school.timezone }).format(now);
  const overlays = (
    <>
      {remote.paused && <div className="paused-badge">Duraklatıldı</div>}
      {sleeping && <div className="sleep-dim" />}
      {identifying && (
        <div className="identify">
          <MonitorIcon size={120} />
          <div className="identify-name">{state.screen?.name ?? 'Önizleme'}</div>
          <div className="identify-sub">Bu ekran panelden tanımlandı</div>
        </div>
      )}
    </>
  );

  // Tam ekran saat: büyük saat, tarih ve zil durumu (ör. spor salonu, konferans salonu girişi)
  if (display.mode === 'clock') {
    return (
      <Stage className={`${classes} mode-clock`} style={themeVars} width={stageW} height={stageH}>
        {reporter}
        {powerKick}
        <ClockScreen now={now} timezone={school.timezone} bell={bell} day={bellDay} schoolName={school.name} schoolType={s.schoolType} logoUrl={school.logoUrl} />
        {overlays}
      </Stage>
    );
  }

  // Yalnızca duyurular: ek TV'ler için tam ekran slayt, köşede küçük saat
  if (display.mode === 'slides') {
    return (
      <Stage className={`${classes} mode-slides`} style={themeVars} width={stageW} height={stageH}>
        {reporter}
        {powerKick}
        {slideshow(true)}
        <div className="corner-clock">{time}</div>
        {overlays}
      </Stage>
    );
  }

  return (
    <Stage className={classes} style={themeVars} width={stageW} height={stageH}>
      {reporter}
      {powerKick}
      <Safe fallback={<header className="header" />}>
      <Header
        schoolName={school.name}
        schoolType={s.schoolType}
        logoUrl={school.logoUrl}
        timezone={school.timezone}
        now={now}
        weather={weather}
        city={school.city}
        hasLocation={school.hasLocation}
        connection={connection}
        lastUpdated={lastUpdated}
        specialId={special?.id}
        showWeatherAlert={s.showWeatherAlert}
      />
      </Safe>
      {special && <SpecialMark id={special.id} className="special-mark-bg" />}

      <main className="body">
        {leftCards.length > 0 && <aside className="col col-left">{leftCards}</aside>}

        {slideshow(false)}

        {rightCards.length > 0 && <aside className="col col-right">{rightCards}</aside>}
      </main>

      <Safe fallback={<footer className="footer" />}>
        <Ticker items={ticker.length ? ticker : [`${schoolFullName(school.name, s.schoolType)} · İyi dersler dileriz`]} speed={s.tickerSpeed} />
      </Safe>

      {overlays}

      {silenceMinute && (
        <div className="silence">
          <div className="silence-date">10 Kasım 1938 · 09.05</div>
          <div className="silence-text">
            Cumhuriyetimizin kurucusu Gazi Mustafa Kemal Atatürk'ü
            <br />
            saygı, sevgi ve özlemle anıyoruz.
          </div>
        </div>
      )}
    </Stage>
  );
}

/** Panonun anlık durumunu bildiren görünmez bileşen (her görünümde aynı kanca çalışsın diye) */
/** Uyanma saati dakikada bir hesaplanır (her saniye yeniden taranmasın) */
let wakeCache: { key: string; value: number | null } | null = null;
function cachedWake(key: string, compute: () => number | null): number | null {
  if (wakeCache?.key !== key) wakeCache = { key, value: compute() };
  return wakeCache.value;
}

type TvBridge = { power?(json: string): void; powerStatus?(key: string): string };

/** TV uygulamasının kapatıp açma durumu (tarayıcıda ya da eski uygulama sürümünde null) */
function tvPowerStatus(): ScreenLiveStatus['power'] {
  const w = window as { OkulYayinTV?: TvBridge; __okulYayinTvKey?: string };
  try {
    const v = w.OkulYayinTV?.powerStatus && w.__okulYayinTvKey ? w.OkulYayinTV.powerStatus(w.__okulYayinTvKey) : '';
    return v === 'noadmin' || v === 'untested' || v === 'ok' || v === 'failed' ? v : null;
  } catch {
    return null;
  }
}

/** Uyku başlayınca TV uygulamasına "kapat, şu saatte aç" der (bir kez; uyanma saati değişirse yeniden) */
function TvPower({ wakeAt }: { wakeAt: number | null }) {
  useEffect(() => {
    if (!wakeAt) return;
    const w = window as { OkulYayinTV?: TvBridge; __okulYayinTvKey?: string };
    if (!w.OkulYayinTV?.power || !w.__okulYayinTvKey) return;
    // Uyku ekranı bir an görünsün diye kısa bekleme; o arada uyku biterse gönderilmez
    const t = setTimeout(() => {
      try {
        w.OkulYayinTV?.power?.(JSON.stringify({ key: w.__okulYayinTvKey, off: true, wakeAt }));
      } catch {
        /* eski uygulama sürümü */
      }
    }, 15_000);
    return () => clearTimeout(t);
  }, [wakeAt]);
  return null;
}

function StatusReporter({ auth, status, animations }: { auth: DisplayAuth; status: Omit<ScreenLiveStatus, 'at' | 'webview' | 'lite' | 'power'>; animations: ScreenDisplay['animations'] }) {
  // Hafif mod pano ayarına ve TV'nin WebView sürümüne göre (adreste ?hafif=1 her zaman hafif)
  const forced = new URLSearchParams(location.search).get('hafif') === '1';
  const lite = forced || isLiteMode(animations, navigator.userAgent);
  useEffect(() => {
    document.documentElement.classList.toggle('tv-lite', lite);
  }, [lite]);
  useStatusReport(auth, { ...status, webview: webViewVersion(navigator.userAgent), lite, power: tvPowerStatus() });
  return null;
}

const DAY_MONTHS = MONTH_NAMES;
const DAY_NAMES = WEEKDAY_NAMES;

/** "2026-11-02" -> "2 Kasım Pazartesi" */
function dayLabel(iso: string): string {
  const weekday = ((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
  return `${Number(iso.slice(8))} ${DAY_MONTHS[Number(iso.slice(5, 7)) - 1]} ${DAY_NAMES[weekday]}`;
}

/** Panoda ikinci zilin tek satırı: "7. Ders · 7 dk" / "Teneffüs · 3 dk" */
function bellLine(b: ReturnType<typeof computeBellStatus>): string {
  const min = 'remainingSec' in b ? Math.max(1, Math.ceil(b.remainingSec / 60)) : 0;
  if (b.kind === 'lesson' && b.block) return `${blockLabel(b.block.first, b.block.last)} · ${Math.max(1, Math.ceil(b.block.remainingSec / 60))} dk`;
  if (b.kind === 'lesson') return `${periodLabel(b.period)} · ${min} dk`;
  if (b.kind === 'break') return `${b.isLunch ? 'Öğle arası' : 'Teneffüs'} · ${min} dk`;
  return '';
}
