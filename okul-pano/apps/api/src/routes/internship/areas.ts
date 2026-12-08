import { trCompare, areaVocationalSchema, isInternshipSubject, vocationalLessonShare, parseClassName } from '@okulpano/shared';
import { and, eq, isNotNull } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { audit } from '../../context.ts';
import { businesses, classGroups, teacherBranches, teachers, timetableEntries } from '../../db/schema.ts';
import { badRequest, notFound, parse } from '../../lib/errors.ts';
import { idParam, isManager, designatedCoordinators, requireModule, scope, schoolAreas } from './common.ts';
import type { Ctx } from './context.ts';

export function areasRoutes(app: FastifyInstance, ctx: Ctx) {
  const { deps, db, base, member, manage } = ctx;

  /* ---------- Alanlar ve koordinatör adayları ---------- */

  /**
   * Okul alanları: meslek alanı olan branşlar (MEB alan adlarından tanınır ya da okul işaretler), işletme ve öğretmen
   * sayıları. İdareye ayrıca bütün branşlar ve branşı girilmemiş öğretmenler (meslek dersi okutanlar üstte) döner.
   */
  app.get(`${base}/areas`, member, async (req) => {
    const s = await scope(deps, req, { teacher: true });
    const [areas, bizRows, teacherRows] = await Promise.all([
      schoolAreas(deps, req.ctx.schoolId),
      db.select({ id: businesses.id, areaId: businesses.areaId }).from(businesses).where(eq(businesses.schoolId, req.ctx.schoolId)),
      db
        .select({ id: teachers.id, fullName: teachers.fullName, branchId: teachers.branchId })
        .from(teachers)
        .where(and(eq(teachers.schoolId, req.ctx.schoolId), eq(teachers.isActive, true))),
    ]);
    const visible = bizRows.filter((b) => s.sees(b.id));
    const count = (id: string) => visible.filter((b) => b.areaId === id).length;
    const teacherCount = (id: string) => teacherRows.filter((t) => t.branchId === id).length;
    const out = areas.map((a) => ({ ...a, businesses: count(a.id), teachers: teacherCount(a.id) }));
    if (!isManager(req)) return { areas: out.filter((a) => a.isVocational), branches: [], unbranched: [] };
    // Branşı girilmemiş öğretmenler: ders programına göre meslek dersi okutanlar üstte (yalnızca sıralama ipucu)
    const [entries, classes] = await Promise.all([
      db
        .select({ teacherId: timetableEntries.teacherId, classId: timetableEntries.classGroupId, subject: timetableEntries.subject })
        .from(timetableEntries)
        .where(eq(timetableEntries.schoolId, req.ctx.schoolId)),
      db.select({ id: classGroups.id, name: classGroups.name, bellExempt: classGroups.bellExempt }).from(classGroups).where(eq(classGroups.schoolId, req.ctx.schoolId)),
    ]);
    // Program ve düzeye göre (AMP 11, ATP 11…): kültür dersleri gruptaki her şubede okutulur
    const share = vocationalLessonShare(entries, classes, (n) => {
      const p = parseClassName(n);
      return p ? `${p.program ?? ''}|${p.grade}` : null;
    });
    const unbranched = teacherRows
      .filter((t) => !t.branchId)
      .map((t) => ({ id: t.id, fullName: t.fullName, share: share.get(t.id) ?? 0, likely: (share.get(t.id) ?? 0) >= 0.5 }))
      .sort((a, b) => b.share - a.share || trCompare(a.fullName, b.fullName));
    return { areas: out.filter((a) => a.isVocational), branches: out, unbranched };
  });

  /** Branşın meslek alanı olup olmadığını okul belirler (null: MEB alan adlarından tanınsın) */
  app.patch(`${base}/areas/:id`, manage, async (req) => {
    requireModule(req);
    const id = idParam(req);
    const { vocational } = parse(areaVocationalSchema, req.body);
    const [row] = await db
      .update(teacherBranches)
      .set({ vocational, updatedAt: new Date() })
      .where(and(eq(teacherBranches.id, id), eq(teacherBranches.schoolId, req.ctx.schoolId)))
      .returning({ name: teacherBranches.name });
    if (!row) throw notFound();
    await audit(req, 'update', 'Branş', id, `${row.name}: meslek alanı ${vocational === null ? 'otomatik' : vocational ? 'açık' : 'kapalı'}`);
    return { ok: true };
  });

  /** Öğretmenin branşını gir (branşı boş meslek öğretmenleri için); yeni branş adı verilirse oluşturulur */
  app.put(`${base}/teachers/:id/branch`, manage, async (req) => {
    requireModule(req);
    const id = idParam(req);
    const body = parse(z.object({ branchId: z.uuid().nullable().optional(), newBranch: z.string().trim().min(2).max(80).optional() }), req.body);
    const [t] = await db.select({ fullName: teachers.fullName }).from(teachers).where(and(eq(teachers.id, id), eq(teachers.schoolId, req.ctx.schoolId)));
    if (!t) throw notFound();
    let branchId = body.branchId ?? null;
    if (body.newBranch) {
      const [b] = await db
        .insert(teacherBranches)
        .values({ schoolId: req.ctx.schoolId, name: body.newBranch })
        .onConflictDoUpdate({ target: [teacherBranches.schoolId, teacherBranches.name], set: { updatedAt: new Date() } })
        .returning({ id: teacherBranches.id });
      branchId = b!.id;
    } else if (branchId) {
      const [b] = await db.select({ id: teacherBranches.id }).from(teacherBranches).where(and(eq(teacherBranches.id, branchId), eq(teacherBranches.schoolId, req.ctx.schoolId)));
      if (!b) throw badRequest('Branş bulunamadı.');
    }
    await db.update(teachers).set({ branchId, updatedAt: new Date() }).where(eq(teachers.id, id));
    await audit(req, 'update', 'Öğretmen', id, `${t.fullName}: branş`);
    return { ok: true, branchId };
  });

  /** İşletmeye atanabilecek koordinatörler: işaretli koordinatör öğretmenler (Koordinatör öğretmenler listesi) */
  app.get(`${base}/coordinator-candidates`, manage, async (req) => {
    requireModule(req);
    const [areas, rows, lessonTeachers, current] = await Promise.all([
      schoolAreas(deps, req.ctx.schoolId),
      db
        .select({ id: teachers.id, fullName: teachers.fullName, branchId: teachers.branchId })
        .from(teachers)
        .where(and(eq(teachers.schoolId, req.ctx.schoolId), eq(teachers.isActive, true))),
      db
        .selectDistinct({ teacherId: timetableEntries.teacherId, subject: timetableEntries.subject })
        .from(timetableEntries)
        .where(and(eq(timetableEntries.schoolId, req.ctx.schoolId), isNotNull(timetableEntries.teacherId))),
      db
        .selectDistinct({ teacherId: businesses.coordinatorTeacherId })
        .from(businesses)
        .where(and(eq(businesses.schoolId, req.ctx.schoolId), isNotNull(businesses.coordinatorTeacherId))),
    ]);
    const areaOf = new Map(areas.map((a) => [a.id, a]));
    const internship = new Set(lessonTeachers.filter((l) => isInternshipSubject(l.subject)).map((l) => l.teacherId!));
    const coordinators = new Set(current.map((c) => c.teacherId!));
    const all = rows.map((t) => {
      const area = t.branchId ? areaOf.get(t.branchId) : undefined;
      return {
        id: t.id,
        fullName: t.fullName,
        areaId: area?.isVocational ? area.id : null,
        branchName: area?.name ?? null,
        vocational: Boolean(area?.isVocational) || internship.has(t.id),
        coordinator: coordinators.has(t.id),
      };
    });
    // İşletmeye yalnızca işaretli koordinatör öğretmenler atanır
    const designated = await designatedCoordinators(deps, req);
    return {
      fallback: false,
      teachers: all.filter((t) => designated.has(t.id)).sort((a, b) => trCompare(a.branchName ?? 'ZZZ', b.branchName ?? 'ZZZ') || trCompare(a.fullName, b.fullName)),
    };
  });
}
