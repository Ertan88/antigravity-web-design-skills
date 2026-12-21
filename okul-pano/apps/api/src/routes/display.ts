import {
  compareClassNames,
  filterHeadlines,
  resolveLayout,
  resolveScreenDisplay,
  schoolSettingsSchema,
  trialStatus,
  screenLiveStatusSchema,
  upcomingMonthDays,
  zonedParts,
  type DisplayState,
} from '@okulpano/shared';
import { and, asc, desc, eq, gt, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { UUID_RE } from '../context.ts';
import type { DB } from '../db/client.ts';
import {
  achievements,
  announcements,
  books,
  schoolEvents,
  bellSchedules,
  classGroups,
  displayPairings,
  duties,
  dutySubstitutions,
  bellOverrides,
  dutySupervisors,
  exams,
  schools,
  screens,
  students,
  teacherLeaves,
  teachers,
  tickerItems,
  timetableEntries,
  transportDuties,
} from '../db/schema.ts';
import { pairingCode, randomToken, sha256 } from '../lib/crypto.ts';
import { forbidden, HttpError, notFound, parse, unauthorized } from '../lib/errors.ts';
import { feedTitlesNow } from '../lib/rss.ts';
import { getWeather } from '../lib/weather.ts';
import { addDays, holidaysAndHalfDays } from '../lib/dayinfo.ts';
import { DEVICE_TOKEN_PREFIX } from './screens.ts';
import { noteScreenSeen, noticeScreenPaired, revokedReason } from '../lib/screenSecurity.ts';
import { listExams } from '../lib/examSchedule.ts';
import { isQuietHour, QUIET_TOUCH_MS } from '../lib/quietHours.ts';
import { deviceHashOf } from '../lib/trialGuard.ts';
import { rosterSpelling } from '../lib/rosterNames.ts';
import { noteScreenAlive, touchScreen } from '../lib/screenOffline.ts';

const PAIRING_TTL_MS = 10 * 60 * 1000;
/** Sunucu her başlatıldığında (güncelleme yayınlanınca) değişir; panolar bunu görünce kendini yeniler */
const APP_VERSION = process.env.APP_VERSION ?? new Date().toISOString();

interface DisplayAuth {
  schoolId: string;
  screen: typeof screens.$inferSelect | null;
  /** Önizlemede ekran seçilmiş olsa bile cihaz sayılmaz (son görülme güncellenmez) */
  preview?: boolean;
}

/**
 * Pano anahtarı geçersiz: yanıt "device_invalid" koduyla döner. Pano yalnızca bu kodu görünce eşleştirme ekranına
 * geçer; okul ağı ya da vekil sunucunun kendi 401 yanıtı bağlantı sorunu sayılır (eşleşme silinmez).
 */
const deviceInvalid = (message: string) => new HttpError(401, message, 'device_invalid');

/** Ekranlar cihaz anahtarıyla, paneldeki önizleme kısa ömürlü JWT ile kimlik doğrular. */
async function resolveDisplay(app: FastifyInstance, req: FastifyRequest, queryToken?: string): Promise<DisplayAuth> {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : queryToken;
  if (!token) throw unauthorized('Ekran anahtarı gerekli.');

  if (token.startsWith(`${DEVICE_TOKEN_PREFIX}_`)) {
    const [screen] = await app.deps.db.select().from(screens).where(eq(screens.tokenHash, sha256(token)));
    if (!screen) {
      const r = await revokedReason(app.deps, sha256(token));
      throw deviceInvalid(
        r?.reason === 'rotated'
          ? `"${r.screenName}" panosunun anahtarı panelden yenilendi.`
          : r?.reason === 'deleted'
            ? `"${r.screenName}" panosu panelden silindi.`
            : r?.reason === 'idle'
              ? `"${r.screenName}" panosu uzun süre bağlanmadığı için anahtarı güvenlik amacıyla iptal edildi.`
              : 'Bu panonun anahtarı sunucuda bulunamadı (pano silinmiş ya da anahtarı yenilenmiş olabilir).',
      );
    }
    // Adres değiştiyse kaydedilir; kısa sürede iki farklı adres: anahtar kopyalanmış olabilir, yönetici uyarılır
    if (req.ip !== screen.lastIp) await noteScreenSeen(app.deps, screen, req.ip).catch(() => {});
    // Son görülme (en çok dakikada bir); kopma bildirimi gönderilmişse "yeniden bağlandı"
    await noteScreenAlive(app.deps, screen);
    return { schoolId: screen.schoolId, screen };
  }
  try {
    const payload = app.jwt.verify<{ typ?: string; sch?: string }>(token);
    if (payload.typ === 'preview' && payload.sch) {
      // Panelde belirli bir panonun önizlemesi (?screen=): o panonun düzeni ve ekran biçimiyle
      const screenId = (req.query as { screen?: string } | undefined)?.screen;
      if (screenId && UUID_RE.test(screenId)) {
        const [screen] = await app.deps.db
          .select()
          .from(screens)
          .where(and(eq(screens.id, screenId), eq(screens.schoolId, payload.sch)));
        if (screen) return { schoolId: payload.sch, screen, preview: true };
      }
      return { schoolId: payload.sch, screen: null };
    }
  } catch {
    /* geçersiz */
  }
  throw deviceInvalid('Ekran anahtarı geçersiz.');
}

function groupTransport(rows: { date: string; teacherName: string }[]) {
  const byDate = new Map<string, string[]>();
  for (const r of rows) byDate.set(r.date, [...(byDate.get(r.date) ?? []), r.teacherName]);
  return [...byDate].map(([date, teacherNames]) => ({ date, teacherNames }));
}

export async function buildDisplayState(db: DB, auth: DisplayAuth, now = new Date()): Promise<DisplayState> {
  const [school] = await db.select().from(schools).where(eq(schools.id, auth.schoolId));
  if (!school) throw notFound('Okul bulunamadı.');
  if (!school.isActive) throw forbidden('Okul hesabı askıya alınmış.');

  const id = school.id;
  const tz = school.timezone;
  const today = zonedParts(now, tz).isoDate;
  const weekAhead = new Date(now.getTime() + 7 * 86400_000);
  const weekAheadDate = zonedParts(weekAhead, tz).isoDate;
  const monthDays = upcomingMonthDays(now, tz, 8);
  if (monthDays.includes('02-28')) monthDays.push('02-29');

  // Önümüzdeki haftaya planlanmış içerik de gönderilir; pano zamanı gelince kendisi gösterir.
  const windowed = (startsAt: PgColumn, endsAt: PgColumn) =>
    and(or(isNull(endsAt), gt(endsAt, now)), or(isNull(startsAt), lte(startsAt, weekAhead)));

  const settingsEarly = schoolSettingsSchema.parse(school.settings ?? {});

  const spell = await rosterSpelling(db, id);
  const [examRows, dutyRows, holidayRows, supervisorRows, transportRows, leaveRows, birthdayRows, annRows, tickerRows, bellRows, ttRows, achievementRows, eventRows, bookRows, rssRows, subRows, overrideRows] = await Promise.all([
    db
      .select({ id: exams.id, title: exams.title, examAt: exams.examAt })
      .from(exams)
      .where(and(eq(exams.schoolId, id), eq(exams.isActive, true), gt(exams.examAt, new Date(now.getTime() - 12 * 3600_000))))
      .orderBy(asc(exams.examAt), asc(exams.sortOrder))
      .limit(5),
    db
      .select({ id: duties.id, weekday: duties.weekday, area: duties.area, teacherName: teachers.fullName, teacherId: duties.teacherId })
      .from(duties)
      .innerJoin(teachers, eq(teachers.id, duties.teacherId))
      // Bu ayın çizelgesi; yoksa en son yüklenen ayınki (yeni ay listesi gelene kadar pano boş kalmasın)
      .where(
        and(
          eq(duties.schoolId, id),
          eq(
            duties.month,
            sql`coalesce((select max(d2.month) from duties d2 where d2.school_id = ${id} and d2.month <= ${today.slice(0, 7)}), (select min(d3.month) from duties d3 where d3.school_id = ${id}))`,
          ),
        ),
      )
      .orderBy(asc(duties.weekday), asc(duties.sortOrder), asc(duties.area)),
    // Sonraki ders gününü bulmak için üç hafta (uzun bayram tatili + köprü günleri)
    holidaysAndHalfDays(db, id, today, addDays(today, 21)),
    db
      .select({ date: dutySupervisors.date, name: dutySupervisors.name })
      .from(dutySupervisors)
      .where(and(eq(dutySupervisors.schoolId, id), gte(dutySupervisors.date, today), lte(dutySupervisors.date, weekAheadDate)))
      .orderBy(asc(dutySupervisors.date)),
    db
      .select({ date: transportDuties.date, teacherName: teachers.fullName })
      .from(transportDuties)
      .innerJoin(teachers, eq(teachers.id, transportDuties.teacherId))
      .where(and(eq(transportDuties.schoolId, id), gte(transportDuties.date, today), lte(transportDuties.date, weekAheadDate)))
      .orderBy(asc(transportDuties.date), asc(transportDuties.sortOrder)),
    db
      .select({ id: teacherLeaves.id, teacherId: teacherLeaves.teacherId, teacherName: teachers.fullName, startDate: teacherLeaves.startDate, endDate: teacherLeaves.endDate })
      .from(teacherLeaves)
      .innerJoin(teachers, eq(teachers.id, teacherLeaves.teacherId))
      // Onay bekleyen izin bildirimleri panoda görünmez
      .where(
        and(
          eq(teacherLeaves.schoolId, id),
          eq(teacherLeaves.approvalStatus, 'approved'),
          gte(teacherLeaves.endDate, today),
          lte(teacherLeaves.startDate, weekAheadDate),
        ),
      )
      .orderBy(asc(teachers.fullName)),
    db
      .select({
        id: students.id,
        name: students.fullName,
        className: classGroups.name,
        monthDay: sql<string>`to_char(${students.birthDate}, 'MM-DD')`,
      })
      .from(students)
      .leftJoin(classGroups, eq(classGroups.id, students.classGroupId))
      // Okuldan ayrılan öğrencinin doğum günü panoda çıkmaz
      .where(and(eq(students.schoolId, id), ne(students.status, 'left'), inArray(sql`to_char(${students.birthDate}, 'MM-DD')`, monthDays)))
      .orderBy(asc(classGroups.name), asc(students.fullName)),
    db
      .select()
      .from(announcements)
      .where(
        and(
          eq(announcements.schoolId, id),
          eq(announcements.isActive, true),
          // Onay akışı: onay bekleyen ya da reddedilen duyuru panoya gitmez
          eq(announcements.approvalStatus, 'approved'),
          // Yalnızca akıllı tahtalara gönderilen duyuru panoda çıkmaz
          eq(announcements.showOnScreens, true),
          windowed(announcements.startsAt, announcements.endsAt),
        ),
      )
      // Paneldeki listeyle birebir aynı sıra: önce elle verilen sıra, eşitse en yeni üstte
      .orderBy(asc(announcements.sortOrder), desc(announcements.createdAt)),
    db
      .select()
      .from(tickerItems)
      .where(and(eq(tickerItems.schoolId, id), eq(tickerItems.isActive, true), windowed(tickerItems.startsAt, tickerItems.endsAt)))
      .orderBy(asc(tickerItems.sortOrder), asc(tickerItems.createdAt)),
    db.select().from(bellSchedules).where(eq(bellSchedules.schoolId, id)).orderBy(asc(bellSchedules.sortOrder)),
    db
      .select({
        weekday: timetableEntries.weekday,
        periodNo: timetableEntries.periodNo,
        className: classGroups.name,
        classId: classGroups.id,
        classOrder: classGroups.sortOrder,
        subject: timetableEntries.subject,
        teacherName: teachers.fullName,
      })
      .from(timetableEntries)
      .innerJoin(classGroups, eq(classGroups.id, timetableEntries.classGroupId))
      .leftJoin(teachers, eq(teachers.id, timetableEntries.teacherId))
      .where(eq(timetableEntries.schoolId, id))
      .orderBy(asc(timetableEntries.weekday), asc(timetableEntries.periodNo), asc(classGroups.sortOrder), asc(classGroups.name)),
    db
      .select()
      .from(achievements)
      .where(and(eq(achievements.schoolId, id), eq(achievements.isActive, true), windowed(achievements.startsAt, achievements.endsAt)))
      .orderBy(asc(achievements.sortOrder), desc(achievements.createdAt))
      .limit(20),
    db
      .select()
      .from(schoolEvents)
      // Yaklaşan bütün etkinlikler (uzak tarihliler de); geçmiş olanlar gösterilmez
      .where(and(eq(schoolEvents.schoolId, id), eq(schoolEvents.isActive, true), gte(schoolEvents.date, today)))
      .orderBy(asc(schoolEvents.date), asc(schoolEvents.time))
      .limit(100),
    db
      .select()
      .from(books)
      .where(and(eq(books.schoolId, id), eq(books.isActive, true), windowed(books.startsAt, books.endsAt)))
      .orderBy(asc(books.sortOrder), desc(books.createdAt))
      .limit(5),
    Promise.resolve(
      settingsEarly.rssFeeds.flatMap((f) =>
        filterHeadlines(feedTitlesNow(f.url), { audience: f.audience, keywords: f.keywords }).map((title) => ({ source: f.label, title })),
      ),
    ),
    db
      .select({ date: dutySubstitutions.date, dutyId: dutySubstitutions.dutyId, teacherName: teachers.fullName })
      .from(dutySubstitutions)
      .innerJoin(teachers, eq(teachers.id, dutySubstitutions.teacherId))
      .where(and(eq(dutySubstitutions.schoolId, id), gte(dutySubstitutions.date, today), lte(dutySubstitutions.date, weekAheadDate))),
    // Zil saatlerine elle müdahaleler (bugünden bir hafta)
    db
      .select({ date: bellOverrides.date, target: bellOverrides.target, periods: bellOverrides.periods, note: bellOverrides.note })
      .from(bellOverrides)
      .where(and(eq(bellOverrides.schoolId, id), gte(bellOverrides.date, today), lte(bellOverrides.date, weekAheadDate))),
  ]);

  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  const classRows = await db
    .select({ id: classGroups.id, name: classGroups.name, bellExempt: classGroups.bellExempt, shift: classGroups.shift })
    .from(classGroups)
    .where(eq(classGroups.schoolId, id));
  const settings = schoolSettingsSchema.parse(school.settings ?? {});
  // Arife günleri yarım gündür (sabah ders var): tatil sayılmaz, ayrı listede gider
  const holidays = new Map(holidayRows.holidays.map((h) => [h.date, h.name] as const));

  // Sınav takvimi: bugün ve yarın (pano gece yarısından sonra da doğru günü gösterir)
  const scheduled = await listExams(db, school, today, addDays(today, 1));

  return {
    serverTime: now.toISOString(),
    appVersion: APP_VERSION,
    screen: auth.screen ? { id: auth.screen.id, name: auth.screen.name } : null,
    school: {
      id,
      name: school.name,
      logoUrl: school.logoUrl,
      timezone: tz,
      city: school.city,
      hasLocation: school.latitude != null && school.longitude != null,
      settings,
      subscriptionEnded: Boolean(trialStatus(school)?.expired),
    },
    layout: resolveLayout(settings, auth.screen?.layout ?? null),
    display: resolveScreenDisplay(auth.screen?.display),
    emergency: school.emergency ? { type: school.emergency.type, message: school.emergency.message, sound: school.emergency.sound, startedAt: school.emergency.startedAt } : null,
    exams: examRows.map((e) => ({ ...e, examAt: e.examAt.toISOString() })),
    scheduledExams: scheduled.map((e) => ({ id: e.id, date: e.date, periodNo: e.periodNo, classId: e.classGroupId, className: e.className, classLabel: e.classLabel, subject: e.subject, kind: e.kind, start: e.start, end: e.end })),
    // Öğretmen kimliği panoya gönderilmez; yalnızca izinli olduğu günler
    duties: dutyRows.map(({ teacherId, ...d }) => {
      const mine = leaveRows.filter((l) => l.teacherId === teacherId);
      const leaveDates: string[] = [];
      if (mine.length) for (let d = today; d <= weekAheadDate; d = addDays(d, 1)) if (mine.some((l) => l.startDate <= d && l.endDate >= d)) leaveDates.push(d);
      return leaveDates.length ? { ...d, leaveDates } : d;
    }),
    // Müdür yardımcısının adı kadrodaki yazımla
    dutySupervisors: supervisorRows.map((r) => ({ ...r, name: spell(r.name) })),
    holidays: holidayRows.holidays,
    halfDays: holidayRows.halfDays,
    // Tatil günlerinde taşımalı görevli gösterilmez (eskiden kalmış kayıt olsa da)
    transportDuties: settings.hasTransport ? groupTransport(transportRows).filter((d) => !holidays.has(d.date)) : [],
    leaves: leaveRows.map(({ teacherId: _t, ...l }) => l),
    birthdays: birthdayRows,
    announcements: annRows
      // Panoya özel duyurular: yalnızca seçilen panolarda (önizlemede pano seçilmemişse hepsi)
      .filter((a) => !a.screenIds?.length || !auth.screen || a.screenIds.includes(auth.screen.id))
      .map((a) => ({
      id: a.id,
      kind: a.kind,
      title: a.title,
      body: a.body,
      imageUrl: a.imageUrl,
      youtubeUrl: a.youtubeUrl,
      design: a.design ?? null,
      schedule: a.schedule ?? null,
      durationSec: a.durationSec,
      startsAt: iso(a.startsAt),
      endsAt: iso(a.endsAt),
    })),
    ticker: tickerRows.map((t) => ({ id: t.id, text: t.text, startsAt: iso(t.startsAt), endsAt: iso(t.endsAt) })),
    bellSchedules: bellRows.map((b) => ({ id: b.id, name: b.name, weekdays: b.weekdays, periods: b.periods, sortOrder: b.sortOrder, lessonCount: b.lessonCount, shift: b.shift, classIds: b.classIds ?? null })),
    bellOverrides: overrideRows,
    timetable: mergeCells(ttRows),
    classes: [...classRows].sort((a, b) => compareClassNames(a.name, b.name)),
    achievements: achievementRows.map((a) => ({
      id: a.id,
      kind: a.kind,
      name: a.name,
      className: a.className,
      title: a.title,
      description: a.description,
      photoUrl: a.photoUrl,
      startsAt: iso(a.startsAt),
      endsAt: iso(a.endsAt),
      showCard: a.showCard,
      showSlide: a.showSlide,
    })),
    events: eventRows.map((e) => ({ id: e.id, title: e.title, organizer: e.organizer, date: e.date, time: e.time, place: e.place })),
    books: bookRows.map((b) => ({ id: b.id, title: b.title, author: b.author, coverUrl: b.coverUrl, note: b.note, startsAt: iso(b.startsAt), endsAt: iso(b.endsAt) })),
    rss: rssRows,
    dutySubstitutions: subRows,
  };
}

export async function displayRoutes(app: FastifyInstance) {
  const { db, bus } = app.deps;

  /** 1) Ekran açılır, kod ister ve kodu büyük puntoyla gösterir. */
  app.post('/api/display/pairings', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    await db.delete(displayPairings).where(lte(displayPairings.expiresAt, new Date()));
    const pollSecret = randomToken('ps', 24);
    // TV uygulaması cihaz kimliğini gönderir (deneme kötüye kullanımı denetimi); tarayıcıda yoktur
    const deviceHash = deviceHashOf(app.deps, (req.body as { deviceId?: unknown } | undefined)?.deviceId);
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = pairingCode();
      const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
      const inserted = await db
        .insert(displayPairings)
        .values({ code, pollSecretHash: sha256(pollSecret), expiresAt, deviceHash })
        .onConflictDoNothing()
        .returning({ id: displayPairings.id });
      if (inserted[0]) return reply.status(201).send({ id: inserted[0].id, code, pollSecret, expiresAt: expiresAt.toISOString() });
    }
    throw new Error('Eşleştirme kodu üretilemedi');
  });

  /** 2) Ekran, yönetici kodu girene kadar bu adresi yoklar; eşleşince kalıcı anahtarını bir kez alır. */
  app.get('/api/display/pairings/:id', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const { id } = req.params as { id: string };
    const secret = req.headers['x-poll-secret'];
    if (!UUID_RE.test(id) || typeof secret !== 'string') throw notFound();
    const [p] = await db
      .select()
      .from(displayPairings)
      .where(and(eq(displayPairings.id, id), eq(displayPairings.pollSecretHash, sha256(secret))));
    if (!p || (p.expiresAt < new Date() && !p.screenId)) throw notFound('Kodun süresi doldu.');
    if (!p.screenId) return { status: 'pending' as const };

    const token = randomToken(DEVICE_TOKEN_PREFIX);
    const [paired] = await db
      .update(screens)
      .set({ tokenHash: sha256(token), lastSeenAt: new Date(), lastIp: req.ip ?? null, ipAlertAt: null })
      .where(eq(screens.id, p.screenId))
      .returning({ schoolId: screens.schoolId, name: screens.name });
    await db.delete(displayPairings).where(eq(displayPairings.id, p.id));
    // Yeni cihaz bağlandı: ekranları yönetenlere bildirim (eşleştirmeyi onlar yapmadıysa hemen kaldırabilirler)
    if (paired) void noticeScreenPaired(app.deps, paired).catch(() => {});
    return { status: 'paired' as const, token };
  });

  app.get('/api/display/state', async (req, reply) => {
    const auth = await resolveDisplay(app, req);
    reply.header('Cache-Control', 'no-store');
    return buildDisplayState(db, auth);
  });

  app.get('/api/display/weather', async (req) => {
    const auth = await resolveDisplay(app, req);
    const [school] = await db.select().from(schools).where(eq(schools.id, auth.schoolId));
    if (!school || school.latitude == null || school.longitude == null) return null;
    return getWeather(school.latitude, school.longitude, school.timezone, school.city);
  });

  /** Pano anlık durumunu bildirir (gösterilen içerik, duraklatma, uyku): mobil uzaktan kumandada görünür */
  // Okuldaki bütün panolar aynı IP'den gelebilir: sınır pano başına değil, adres başınadır
  app.post('/api/display/status', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req, reply) => {
    const auth = await resolveDisplay(app, req);
    if (auth.screen && !auth.preview) {
      const status = parse(screenLiveStatusSchema, req.body);
      bus.setLiveStatus(auth.screen.id, status);
      // O panonun açık önizlemeleri (mobil uzaktan kumanda) TV'de gösterilen slayda geçer
      bus.publish(auth.schoolId, { type: 'live', screenId: auth.screen.id, slideId: status.slideId ?? null, slideIndex: status.slideIndex, paused: status.paused });
    }
    return reply.status(204).send();
  });

  /** Canlı yayın (Server-Sent Events): içerik değişince ve uzaktan komutlarda ekran anında haberdar olur. */
  app.get('/api/display/stream', async (req, reply) => {
    const { token } = req.query as { token?: string };
    const auth = await resolveDisplay(app, req, token);
    const screenId = auth.preview ? null : (auth.screen?.id ?? null);
    // Belirli bir panonun önizlemesi: TV'nin anlık durumu buna iletilir
    const followId = auth.preview ? (auth.screen?.id ?? null) : null;

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (event: string, data: unknown) => raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    raw.write('retry: 5000\n\n');
    send('hello', { serverTime: new Date().toISOString(), screenId });
    if (followId) {
      const now = bus.liveStatus(followId);
      if (now) send('live', { type: 'live', screenId: followId, slideId: now.slideId ?? null, slideIndex: now.slideIndex, paused: now.paused });
    }

    const unsubscribe = bus.subscribe(auth.schoolId, (e) => {
      // Önizleme, izlediği panonun ileri / geri / durdur komutlarını TV'yle aynı anda alır (beklemeden tepki verir;
      // TV'nin bildirdiği durum ardından gelir ve gerekirse düzeltir). Yenileme, uyku gibi komutlar önizlemeye gitmez.
      const forPreview = e.type === 'command' && followId !== null && e.screenId === followId && ['next', 'prev', 'pause', 'resume'].includes(e.command);
      if (e.type === 'command' && e.screenId && e.screenId !== screenId && !forPreview) return;
      if (e.type === 'live') {
        if (e.screenId === followId) send('live', e);
        return;
      }
      send(e.type, e);
    });
    const offline = screenId ? bus.screenConnected(screenId) : () => {};
    // Bağlantı açık kaldıkça son görülme dakikada bir yazılır (kopma bildirimi veritabanındaki bu zamana bakar).
    // Gece sessiz saatlerde 10 dakikada bir: ders olmadığından bildirim gitmez, veritabanı boşta kalır.
    let touched = Date.now();
    // Sinyal adlı olay olarak gider: pano bağlantının yaşadığını görür (yorum satırını tarayıcı panoya iletmez).
    // 20 saniye: okul ağlarındaki filtreler sessiz bağlantıları çoğunlukla 30–60 saniyede keser.
    const ping = setInterval(() => {
      raw.write(`event: ping\ndata: ${Date.now()}\n\n`);
      if (screenId && Date.now() - touched >= (isQuietHour(new Date()) ? QUIET_TOUCH_MS : 60_000)) {
        touched = Date.now();
        void touchScreen(app.deps, screenId).catch(() => {});
      }
    }, 20_000);

    req.raw.on('close', () => {
      clearInterval(ping);
      unsubscribe();
      offline();
    });
  });
}

/**
 * Panoda sınıf başına bir satır: hücrede birden çok kayıt varsa (bölünmüş sınıfta iki öğretmen, dalların farklı
 * dersleri, birden çok seçmeli) dersler "/" ile, öğretmenler virgülle birleştirilir.
 */
function mergeCells(rows: { weekday: number; periodNo: number; className: string; classId: string; classOrder: number; subject: string; teacherName: string | null }[]) {
  const cells = new Map<string, { weekday: number; periodNo: number; className: string; classId: string; subjects: string[]; teachers: string[] }>();
  for (const r of rows) {
    const key = `${r.weekday}|${r.periodNo}|${r.className}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { weekday: r.weekday, periodNo: r.periodNo, className: r.className, classId: r.classId, subjects: [], teachers: [] }));
    if (!cell.subjects.includes(r.subject)) cell.subjects.push(r.subject);
    if (r.teacherName && !cell.teachers.includes(r.teacherName)) cell.teachers.push(r.teacherName);
  }
  // Sınıf sırası: oluşturulma sırası (sortOrder) değil doğal sıra (9-A, 9-B, 10-A…)
  return [...cells.values()].sort((a, b) => a.weekday - b.weekday || a.periodNo - b.periodNo || compareClassNames(a.className, b.className)).map((c) => ({
    weekday: c.weekday,
    periodNo: c.periodNo,
    className: c.className,
    classId: c.classId,
    subject: c.subjects.join(' / '),
    teacherName: c.teachers.length ? c.teachers.join(', ') : null,
  }));
}
