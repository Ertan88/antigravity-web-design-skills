import { DEFAULT_REPORT_SETTINGS, reportSettingsSchema, schoolSettingsSchema, trCompare, isInternshipSubject } from '@okulpano/shared';
import { and, eq, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { audit } from '../../context.ts';
import { classGroups, memberships, schools, teachers, timetableEntries, users } from '../../db/schema.ts';
import { badRequest, forbidden, parse } from '../../lib/errors.ts';
import { settingsOf, isVp, isGranted, designatedCoordinators, requireModule, roleOf, schoolAreas, isVocationalTeacher } from './common.ts';
import type { Ctx } from './context.ts';

export function settingsRoutes(app: FastifyInstance, ctx: Ctx) {
  const { deps, db, base, member, manage } = ctx;

  /**
   * Menüde gösterilsin mi: modül açık ve kişi yönetimde, işaretli koordinatör öğretmen ya da alan şefi. Kültür dersi
   * öğretmenleri ve işaretlenmemiş meslek öğretmenleri görmez. `canPickManager`: koordinatör müdür yardımcısını seçebilir.
   */
  app.get(`${base}/access`, member, async (req) => {
    const enabled = settingsOf(req).internshipEnabled && !req.ctx.isSupport;
    const canPickManager = !req.ctx.isSupport && (req.ctx.role === 'owner' || isGranted(req));
    if (!enabled) return { enabled: false, all: false, coordinator: false, manage: false, teacher: false, areaHead: false, canPickManager, receipts: false };
    const r = await roleOf(deps, req);
    // Bütün işletmeleri neden görüyor: okul müdürü, koordinatör müdür yardımcısı ya da "Mesleki eğitimi yönetir" yetkisi
    const why = !r.all ? null : req.ctx.role === 'owner' ? 'owner' : isVp(req) ? 'vp' : 'granted';
    // Dekontlar: işletmesi olan koordinatör ve koordinatör müdür yardımcısı
    const receipts = isVp(req) || r.mine.size > 0;
    return { enabled: true, all: r.all, coordinator: r.designated, manage: r.all, teacher: r.designated, areaHead: Boolean(r.head), canPickManager, why, receipts };
  });

  /**
   * Koordinatör müdür yardımcısı adayları: müdür yardımcıları ve "Mesleki eğitimi yönetir" yetkisi verilenler.
   * Listeyi okul müdürü ve bu yetkiyi alanlar görür (seçimi yalnızca onlar değiştirir).
   */
  /**
   * Mesleki eğitim ayarları (İşletmeler › Ayarlar): koordinatör müdür yardımcısı, program adı ve teknik program stajı.
   * Modülü yönetenler değiştirir (Genel Ayarlar yetkisi gerekmez). Koordinatör müdür yardımcısını yalnızca okul müdürü
   * ve "Mesleki eğitimi yönetir" yetkisi verilenler seçer.
   */
  const settingsBody = z.object({
    internshipManagerUserId: z.uuid().nullable().optional(),
    internshipProgramName: z.string().trim().max(80).optional(),
    internshipCoordinatorSign: z.boolean().optional(),
    /** null: MEB formuna dön */
    internshipReport: reportSettingsSchema.nullable().optional(),
    internshipTechnical: z
      .object({
        classIds: z.array(z.uuid()).max(200),
        start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
        end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
      })
      .optional(),
  });
  const canPickManager = (req: FastifyRequest) => !req.ctx.isSupport && (req.ctx.role === 'owner' || isGranted(req));
  app.get(`${base}/settings`, manage, async (req) => {
    const st = settingsOf(req);
    return {
      internshipManagerUserId: st.internshipManagerUserId ?? null,
      internshipProgramName: st.internshipProgramName,
      internshipTechnical: st.internshipTechnical,
      internshipCoordinatorSign: st.internshipCoordinatorSign,
      internshipReport: st.internshipReport ?? DEFAULT_REPORT_SETTINGS,
      reportIsDefault: !st.internshipReport,
      canPickManager: canPickManager(req),
    };
  });
  app.put(`${base}/settings`, manage, async (req) => {
    const body = parse(settingsBody, req.body);
    const current = settingsOf(req);
    if (body.internshipManagerUserId !== undefined && body.internshipManagerUserId !== (current.internshipManagerUserId ?? null)) {
      if (!canPickManager(req)) throw forbidden('Koordinatör müdür yardımcısını yalnızca okul müdürü ve "Mesleki eğitimi yönetir" yetkisi verilenler değiştirebilir.');
      if (body.internshipManagerUserId) {
        const [m] = await db
          .select({ role: memberships.role, permissions: memberships.permissions })
          .from(memberships)
          .where(and(eq(memberships.userId, body.internshipManagerUserId), eq(memberships.schoolId, req.ctx.schoolId)));
        if (!m || !(m.role === 'admin' || m.permissions.includes('internship.manage')))
          throw badRequest('Koordinatör müdür yardımcısı, müdür yardımcılarından ya da "Mesleki eğitimi yönetir" yetkisi verilenlerden seçilir.');
      }
    }
    const tech = body.internshipTechnical;
    if (tech) {
      if (tech.start && tech.end && tech.start > tech.end) throw badRequest('Staj bitişi başlangıçtan önce olamaz.');
      const own = new Set((await db.select({ id: classGroups.id }).from(classGroups).where(eq(classGroups.schoolId, req.ctx.schoolId))).map((c) => c.id));
      if (tech.classIds.some((id) => !own.has(id))) throw badRequest('Seçilen sınıflardan biri bu okulda yok.');
    }
    const settings = schoolSettingsSchema.parse({
      ...(req.ctx.school.settings ?? {}),
      ...(body.internshipManagerUserId !== undefined ? { internshipManagerUserId: body.internshipManagerUserId } : {}),
      ...(body.internshipProgramName !== undefined ? { internshipProgramName: body.internshipProgramName } : {}),
      ...(tech ? { internshipTechnical: tech } : {}),
      ...(body.internshipCoordinatorSign !== undefined ? { internshipCoordinatorSign: body.internshipCoordinatorSign } : {}),
      // Varsayılanla aynıysa saklanmaz: MEB formu güncellenince okul da güncel formu alır
      ...(body.internshipReport !== undefined
        ? { internshipReport: body.internshipReport && JSON.stringify(body.internshipReport) !== JSON.stringify(DEFAULT_REPORT_SETTINGS) ? body.internshipReport : null }
        : {}),
    });
    await db.update(schools).set({ settings }).where(eq(schools.id, req.ctx.schoolId));
    await audit(req, 'update', 'Mesleki eğitim ayarları', null, null);
    return { ok: true };
  });

  app.get(`${base}/manager-candidates`, member, async (req) => {
    if (req.ctx.isSupport || !(req.ctx.role === 'owner' || isGranted(req) || req.ctx.permissions.includes('settings.manage'))) throw forbidden();
    const rows = await db
      .select({ userId: users.id, fullName: users.fullName, role: memberships.role, permissions: memberships.permissions })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.schoolId, req.ctx.schoolId));
    return rows
      .filter((r) => r.role === 'admin' || r.permissions.includes('internship.manage'))
      .map(({ userId, fullName, role }) => ({ userId, fullName, role }))
      .sort((a, b) => trCompare(a.fullName, b.fullName));
  });

  /** Koordinatör öğretmenler: işaretliler ve işaretlenebilecek meslek öğretmenleri (branşı meslek alanı ya da işletme dersi var) */
  app.get(`${base}/coordinators`, manage, async (req) => {
    requireModule(req);
    const [designated, areas, rows, lessonTeachers] = await Promise.all([
      designatedCoordinators(deps, req),
      schoolAreas(deps, req.ctx.schoolId),
      db
        .select({ id: teachers.id, fullName: teachers.fullName, branchId: teachers.branchId })
        .from(teachers)
        .where(and(eq(teachers.schoolId, req.ctx.schoolId), eq(teachers.isActive, true))),
      db
        .selectDistinct({ teacherId: timetableEntries.teacherId, subject: timetableEntries.subject })
        .from(timetableEntries)
        .where(and(eq(timetableEntries.schoolId, req.ctx.schoolId), isNotNull(timetableEntries.teacherId))),
    ]);
    const areaOf = new Map(areas.map((a) => [a.id, a]));
    const internship = new Set(lessonTeachers.filter((l) => isInternshipSubject(l.subject)).map((l) => l.teacherId!));
    const list = rows
      .map((t) => {
        const area = t.branchId ? areaOf.get(t.branchId) : undefined;
        return { id: t.id, fullName: t.fullName, branchName: area?.name ?? null, vocational: Boolean(area?.isVocational) || internship.has(t.id), designated: designated.has(t.id) };
      })
      .filter((t) => t.vocational || t.designated)
      .sort((a, b) => trCompare(a.branchName ?? 'ZZZ', b.branchName ?? 'ZZZ') || trCompare(a.fullName, b.fullName));
    return { teachers: list };
  });

  /** Koordinatör öğretmenleri işaretle: yalnızca meslek öğretmenleri (kültür dersi öğretmeni koordinatör olamaz) */
  app.put(`${base}/coordinators`, manage, async (req) => {
    requireModule(req);
    const body = parse(z.object({ teacherIds: z.array(z.uuid()).max(500) }), req.body);
    const ids = [...new Set(body.teacherIds)];
    for (const id of ids) {
      if (!(await isVocationalTeacher(deps, req.ctx.schoolId, id))) {
        const [t] = await db.select({ fullName: teachers.fullName }).from(teachers).where(and(eq(teachers.id, id), eq(teachers.schoolId, req.ctx.schoolId)));
        throw badRequest(`${t?.fullName ?? 'Öğretmen'} meslek öğretmeni değil (branşı meslek alanı değil, işletme dersi de yok); koordinatör olamaz.`);
      }
    }
    const settings = schoolSettingsSchema.parse({ ...(req.ctx.school.settings ?? {}), internshipCoordinatorTeacherIds: ids });
    await db.update(schools).set({ settings }).where(eq(schools.id, req.ctx.schoolId));
    await audit(req, 'update', 'Koordinatör öğretmenler', null, `${ids.length} öğretmen`);
    return { teacherIds: ids };
  });
}
