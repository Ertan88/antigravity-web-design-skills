import {
  compareClassNames,
  achievementSchema,
  announcementSchema,
  bellScheduleSchema,
  bookSchema,
  classGroupSchema,
  examSchema,
  leaveSchema,
  responsibleFor,
  reviewSchema,
  schoolEventSchema,
  schoolSettingsSchema,
  tickerSchema,
  zonedParts,
} from '@okulpano/shared';
import { and, asc, desc, eq, getTableColumns, inArray } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { audit, schoolGuard, UUID_RE } from '../context.ts';
import {
  achievements,
  announcements,
  bellSchedules,
  books,
  classGroups,
  exams,
  schoolEvents,
  screens,
  teacherLeaves,
  teachers,
  tickerItems,
  users,
} from '../db/schema.ts';
import { badRequest, forbidden, notFound, parse } from '../lib/errors.ts';
import { releaseTransportForLeave } from '../lib/transportLeave.ts';
import { notifyUsers, tell as tellUser, usersWithPermission } from '../lib/push.ts';
import { registerResource } from './crud.ts';
import { tell } from './issues.ts';
import { notifyCoverNeed } from '../lib/responsibility.ts';
import { droppedText, notifyDutiesDropped } from '../lib/dutyLeave.ts';

/**
 * Onay akışı açıksa onay yetkisi olmayanın eklediği / değiştirdiği duyuru onay bekler. Onay akışı kapalı olsa da
 * okulun üst sınırından (varsayılan 60 sn) uzun ekranda kalma süresi girilen duyuru onaylayıcının onayına düşer.
 */
function approvalFor(req: FastifyRequest, durationSec?: number | null) {
  const settings = schoolSettingsSchema.parse(req.ctx.school.settings ?? {});
  const approver = req.ctx.permissions.includes('announcements.approve');
  const tooLong = durationSec != null && durationSec > settings.slideMaxDurationSec;
  const pending = !approver && (settings.requireApproval || tooLong);
  return pending
    ? { approvalStatus: 'pending' as const, reviewedBy: null, reviewedAt: null, reviewNote: null }
    : { approvalStatus: 'approved' as const, reviewedBy: null, reviewedAt: null, reviewNote: null };
}

const toDate = (v: string | null | undefined) => (v ? new Date(v) : null);

/** Bildirim metni için "20 Kasım" ya da "20 – 21 Kasım" */
const trDay = (iso: string) => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
const trRange = (a: string, b: string) => (a === b ? trDay(a) : `${trDay(a)} – ${trDay(b)}`);

export async function contentRoutes(app: FastifyInstance) {
  registerResource(app, {
    path: 'announcements',
    entity: 'Duyuru',
    table: announcements,
    permission: 'announcements.manage',
    schema: announcementSchema,
    orderBy: [asc(announcements.sortOrder), desc(announcements.createdAt)],
    // Listede duyuruyu kimin girdiği de görünür (onay akışı). Duyuru yetkisi olmayan (yalnızca okuyan) kullanıcı
    // yalnızca yayımlanmış duyuruları görür: onaylı, açık ve yayın tarihleri içinde
    list: async (req) => {
      const rows = await app.deps.db
        .select({ ...getTableColumns(announcements), createdByName: users.fullName })
        .from(announcements)
        .leftJoin(users, eq(users.id, announcements.createdBy))
        .where(eq(announcements.schoolId, req.ctx.schoolId))
        .orderBy(asc(announcements.sortOrder), desc(announcements.createdAt));
      const p = req.ctx.permissions;
      if (p.includes('announcements.manage') || p.includes('announcements.approve')) return rows;
      const now = Date.now();
      return rows.filter(
        (a) =>
          a.approvalStatus === 'approved' &&
          a.isActive &&
          (!a.startsAt || a.startsAt.getTime() <= now) &&
          (!a.endsAt || a.endsAt.getTime() > now),
      );
    },
    toRow: (i, req) => ({
      ...i,
      body: i.body || null,
      imageUrl: i.kind === 'image' ? i.imageUrl : (i.imageUrl ?? null),
      youtubeUrl: i.kind === 'video' ? i.youtubeUrl : null,
      design: i.kind === 'design' ? (i.design ?? null) : null,
      screenIds: i.screenIds?.length ? [...new Set(i.screenIds)] : null,
      schedule: i.schedule && (i.schedule.days.length || i.schedule.from || i.schedule.to || i.schedule.phase !== 'any') ? i.schedule : null,
      ...approvalFor(req, i.durationSec),
      startsAt: toDate(i.startsAt),
      endsAt: toDate(i.endsAt),
      ...(req.method === 'POST' ? { createdBy: req.ctx.userId } : {}),
    }),
    // Seçilen panolar bu okula ait olmalı
    validate: async (req, row) => {
      const ids = row.screenIds as string[] | null;
      if (!ids?.length) return;
      const found = await app.deps.db
        .select({ id: screens.id })
        .from(screens)
        .where(and(inArray(screens.id, ids), eq(screens.schoolId, req.ctx.schoolId)));
      if (found.length !== ids.length) throw badRequest('Seçilen panolardan biri bu okula ait değil.');
    },
    // Başkasının duyurusunu (yayından kaldırma, düzenleme, silme) yalnızca onay yetkisi olan değiştirir
    guardRow: (req, current) => {
      if (req.ctx.permissions.includes('announcements.approve') || current.createdBy === req.ctx.userId) return;
      throw forbidden('Başkasının duyurusunu yalnızca duyuru onaylama yetkisi olan değiştirebilir.');
    },
    // Onaya düşen duyuru: onay yetkisi olanların telefonuna bildirim
    afterWrite: async (req, row) => {
      if (row.approvalStatus !== 'pending') return;
      const approvers = responsibleFor(req.ctx.school.settings?.responsibilities?.announcements, (await usersWithPermission(app.deps, req.ctx.schoolId, 'announcements.approve')).filter((id) => id !== req.ctx.userId));
      notifyUsers(app.deps, approvers, {
        kind: 'approval',
        title: 'Onay bekleyen duyuru',
        // Telefona adsız (KVKK); gönderenin adı Onaylar ekranında görünür
        body: `“${String(row.title)}” duyurusu onaya gönderildi.`,
        url: '/onaylar',
      });
    },
  });

  // Onay akışı: onay yetkisi olanlar bekleyen duyuruyu onaylar ya da notla reddeder
  const review = { preHandler: [app.authenticate, schoolGuard('announcements.approve')] };
  const reviewAnnouncement = (status: 'approved' | 'rejected') => async (req: FastifyRequest) => {
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    const { note } = parse(reviewSchema, req.body ?? {});
    // Düzeltmeye gönderirken neden yazılmalı: duyuruyu giren kişi neyi düzelteceğini bilsin
    if (status === 'rejected' && !note?.trim()) throw badRequest('Düzeltme nedenini yazın.');
    const [updated] = await app.deps.db
      .update(announcements)
      .set({ approvalStatus: status, reviewedBy: req.ctx.userId, reviewedAt: new Date(), reviewNote: status === 'rejected' ? note!.trim() : null })
      .where(and(eq(announcements.id, id), eq(announcements.schoolId, req.ctx.schoolId)))
      .returning();
    if (!updated) throw notFound();
    await audit(req, status === 'approved' ? 'approve' : 'reject', 'Duyuru', id, updated.title);
    app.deps.bus.contentChanged(req.ctx.schoolId);
    if (updated.createdBy && updated.createdBy !== req.ctx.userId) {
      notifyUsers(
        app.deps,
        [updated.createdBy],
        status === 'approved'
          ? { kind: 'approved', title: 'Duyurunuz onaylandı', body: `“${updated.title}” panolarda yayında.`, url: '/duyurular' }
          : { kind: 'returned', title: 'Düzeltme istendi', body: `“${updated.title}”: ${updated.reviewNote ?? ''}`, url: '/duyurular' },
      );
    }
    return updated;
  };
  app.post('/api/schools/:schoolId/announcements/:id/approve', review, reviewAnnouncement('approved'));
  app.post('/api/schools/:schoolId/announcements/:id/reject', review, reviewAnnouncement('rejected'));

  const toDateOpt = (i: { startsAt?: string | null; endsAt?: string | null }) => ({ startsAt: toDate(i.startsAt), endsAt: toDate(i.endsAt) });
  registerResource(app, {
    path: 'achievements',
    entity: 'Başarı',
    table: achievements,
    permission: 'highlights.manage',
    schema: achievementSchema,
    toRow: (i) => ({ ...i, ...toDateOpt(i) }),
    summary: (r) => `${String(r.name)} · ${String(r.title)}`,
  });

  registerResource(app, {
    path: 'events',
    entity: 'Etkinlik',
    table: schoolEvents,
    permission: 'highlights.manage',
    schema: schoolEventSchema,
    orderBy: [asc(schoolEvents.date)],
  });

  registerResource(app, {
    path: 'books',
    entity: 'Haftanın kitabı',
    table: books,
    permission: 'highlights.manage',
    schema: bookSchema,
    toRow: (i) => ({ ...i, ...toDateOpt(i) }),
  });

  registerResource(app, {
    path: 'ticker',
    entity: 'Kayan yazı',
    table: tickerItems,
    permission: 'ticker.manage',
    schema: tickerSchema,
    toRow: (i) => ({ ...i, startsAt: toDate(i.startsAt), endsAt: toDate(i.endsAt) }),
  });

  registerResource(app, {
    path: 'exams',
    entity: 'Sınav',
    table: exams,
    permission: 'exams.manage',
    schema: examSchema,
    orderBy: [asc(exams.examAt)],
    toRow: (i) => ({ ...i, examAt: new Date(i.examAt) }),
  });

  registerResource(app, {
    path: 'classes',
    entity: 'Sınıf',
    table: classGroups,
    permission: 'directory.manage',
    schema: classGroupSchema,
    // Doğal sıra (9-A, 9-B, 10-A…): sortOrder oluşturulma sırasını tutar, içe aktarımlarda karışabilir
    list: async (req) =>
      (await app.deps.db.select().from(classGroups).where(eq(classGroups.schoolId, req.ctx.schoolId))).sort((a, b) => compareClassNames(a.name, b.name)),
  });

  registerResource(app, {
    path: 'leaves',
    entity: 'İzin',
    table: teacherLeaves,
    permission: 'leaves.manage',
    schema: leaveSchema,
    orderBy: [desc(teacherLeaves.startDate)],
    refs: { teacherId: teachers },
    summary: (r) => `${r.startDate} – ${r.endDate}`,
    // Yöneticinin girdiği izin hemen geçerlidir: o günlerin nöbetçi müdür yardımcısına ders görevlendirme bildirimi
    afterWrite: async (req, row, op) => {
      if (op === 'create' && row.approvalStatus !== 'pending') {
        await coverNeed(req, row as typeof teacherLeaves.$inferSelect);
        // İzinli günlerdeki okul nöbetleri düşer: öğretmene bilgi (izni giren yöneticinin kendisi değilse)
        await notifyDutiesDropped(app.deps, req.ctx.schoolId, req.ctx.school.timezone, row as typeof teacherLeaves.$inferSelect, [req.ctx.userId]);
      }
      // Geçerli izin: öğretmen izin günlerindeki servis nöbetlerinden çıkarılır (istatistik doğru kalır)
      if ((op === 'create' || op === 'update') && row.approvalStatus === 'approved') await releaseTransportForLeave(app.deps, req.ctx.schoolId, row as typeof teacherLeaves.$inferSelect);
    },
  });

  async function coverNeed(req: FastifyRequest, leave: { teacherId: string; startDate: string; endDate: string }) {
    const [t] = await app.deps.db.select({ fullName: teachers.fullName }).from(teachers).where(eq(teachers.id, leave.teacherId));
    const today = zonedParts(new Date(), req.ctx.school.timezone).isoDate;
    await notifyCoverNeed(app.deps, req.ctx.schoolId, req.ctx.school.settings, today, { teacherName: t?.fullName ?? 'Bir öğretmen', startDate: leave.startDate, endDate: leave.endDate }, (ids, n) =>
      tell(app.deps, ids, n),
    );
  }

  // Öğretmenin mobil uygulamadan bildirdiği izin: izin yetkisi olan onaylar ya da notla reddeder
  const leaveReview = { preHandler: [app.authenticate, schoolGuard('leaves.manage')] };
  const reviewLeave = (status: 'approved' | 'rejected') => async (req: FastifyRequest) => {
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    const { note } = parse(reviewSchema, req.body ?? {});
    // Kişi kendi izin bildirimini onaylayamaz (onaylayacak başka yetkili yoksa izin zaten doğrudan geçerli olur)
    const [own] = await app.deps.db
      .select({ requestedBy: teacherLeaves.requestedBy, approvalStatus: teacherLeaves.approvalStatus })
      .from(teacherLeaves)
      .where(and(eq(teacherLeaves.id, id), eq(teacherLeaves.schoolId, req.ctx.schoolId)));
    if (own?.approvalStatus === 'pending' && own.requestedBy === req.ctx.userId) throw forbidden('Kendi izin bildiriminizi onaylayamazsınız; başka bir yönetici onaylar.');
    const [updated] = await app.deps.db
      .update(teacherLeaves)
      .set({ approvalStatus: status })
      .where(and(eq(teacherLeaves.id, id), eq(teacherLeaves.schoolId, req.ctx.schoolId)))
      .returning();
    if (!updated) throw notFound();
    await audit(req, status === 'approved' ? 'approve' : 'reject', 'İzin', id, `${updated.startDate} – ${updated.endDate}`);
    app.deps.bus.contentChanged(req.ctx.schoolId);
    // İzin sahibi onay bildirimini zaten alır: düşen nöbetler o bildirimde yazılır, ayrıca gönderilmez
    const dropped =
      status === 'approved' ? await notifyDutiesDropped(app.deps, req.ctx.schoolId, req.ctx.school.timezone, updated, [req.ctx.userId, ...(updated.requestedBy ? [updated.requestedBy] : [])]) : [];
    if (status === 'approved') {
      await coverNeed(req, updated);
      await releaseTransportForLeave(app.deps, req.ctx.schoolId, updated);
    }
    // İzin sahibine sonuç: bildirim kutusuna yazılır ve telefona gider; izin türü / mazereti ve (onaylanmadıysa)
    // yöneticinin gerekçesi metinde yer alır
    if (updated.requestedBy && updated.requestedBy !== req.ctx.userId) {
      const range = trRange(updated.startDate, updated.endDate);
      const reason = updated.note?.trim() ? ` (${updated.note.trim()})` : '';
      const why = note?.trim() ? ` Gerekçe: ${note.trim()}` : '';
      await tellUser(app.deps, req.ctx.schoolId, [updated.requestedBy], {
        kind: 'leave-reviewed',
        title: status === 'approved' ? 'İzniniz onaylandı' : 'İzin talebiniz onaylanmadı',
        body:
          status === 'approved'
            ? `${range} izniniz${reason} onaylandı.${dropped.length ? ` ${dropped.length === 1 ? 'Şu nöbetiniz' : `${dropped.length} nöbetiniz`} düştü: ${droppedText(dropped)}.` : ''}`
            : `${range} izin talebiniz${reason} onaylanmadı.${why}`,
        to: '/',
        url: '/izin',
      });
    }
    return updated;
  };
  app.post('/api/schools/:schoolId/leaves/:id/approve', leaveReview, reviewLeave('approved'));
  app.post('/api/schools/:schoolId/leaves/:id/reject', leaveReview, reviewLeave('rejected'));

  registerResource(app, {
    path: 'bell-schedules',
    entity: 'Zil çizelgesi',
    table: bellSchedules,
    permission: 'schedule.manage',
    schema: bellScheduleSchema,
    toRow: (i) => ({ ...i, weekdays: [...i.weekdays].sort(), periods: [...i.periods].sort((a, b) => a.start.localeCompare(b.start)) }),
  });
}
