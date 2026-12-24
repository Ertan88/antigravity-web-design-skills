import { businessInfoSchema, businessSchema, businessStudentsSchema, trCompare } from '@okulpano/shared';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { audit } from '../../context.ts';
import { businesses, students, teacherBranches, teachers } from '../../db/schema.ts';
import { badRequest, forbidden, notFound, parse } from '../../lib/errors.ts';
import { idParam, isManager, designatedCoordinators, requireModule, today, scope, schoolAreas, eligibleClasses, moveStudents } from './common.ts';
import type { Ctx } from './context.ts';

export function businessesRoutes(app: FastifyInstance, ctx: Ctx) {
  const { deps, db, base, member, manage } = ctx;

  /** Gönderilen numara kayıttakiyle aynıysa onu döndürür: eski yazım (ör. dahili eklenmiş) başka alanların kaydını engellemez */
  const samePhone = async (req: FastifyRequest, id: string): Promise<string | null> => {
    const sent = (req.body as { phone?: unknown } | null)?.phone;
    if (typeof sent !== 'string' || !sent.trim()) return null;
    const [row] = await db.select({ phone: businesses.phone }).from(businesses).where(and(eq(businesses.id, id), eq(businesses.schoolId, req.ctx.schoolId)));
    return row?.phone === sent.trim() ? row.phone : null;
  };

  /* ---------- İşletmeler ---------- */

  app.get(`${base}/businesses`, member, async (req) => {
    const s = await scope(deps, req, { teacher: true });
    const [rows, counts] = await Promise.all([
      db
        .select({
          id: businesses.id,
          name: businesses.name,
          phone: businesses.phone,
          address: businesses.address,
          contactName: businesses.contactName,
          trainerName: businesses.trainerName,
          formSigner: businesses.formSigner,
          email: businesses.email,
          field: businesses.field,
          notes: businesses.notes,
          areaId: businesses.areaId,
          areaName: teacherBranches.name,
          createdBy: businesses.createdBy,
          coordinatorTeacherId: businesses.coordinatorTeacherId,
          coordinatorName: teachers.fullName,
          visitWeekday: businesses.visitWeekday,
          isActive: businesses.isActive,
        })
        .from(businesses)
        .leftJoin(teachers, eq(teachers.id, businesses.coordinatorTeacherId))
        .leftJoin(teacherBranches, eq(teacherBranches.id, businesses.areaId))
        .where(eq(businesses.schoolId, req.ctx.schoolId))
        .orderBy(asc(businesses.name)),
      db.select({ businessId: students.businessId, id: students.id }).from(students).where(and(eq(students.schoolId, req.ctx.schoolId), isNotNull(students.businessId))),
    ]);
    const n = new Map<string, number>();
    for (const c of counts) n.set(c.businessId!, (n.get(c.businessId!) ?? 0) + 1);
    return rows
      .filter((r) => s.sees(r.id))
      .sort((a, b) => trCompare(a.name, b.name))
      .map((r) => ({ ...r, students: n.get(r.id) ?? 0, canEdit: s.canEdit(r.id), mine: s.mine.has(r.id), canManage: s.all && isManager(req) }));
  });

  /**
   * İşletme ekle: idare her alana ve koordinatöre; öğretmen kendi adına (koordinatörü kendisi, alanı branşı — branşı
   * meslek alanı değilse seçtiği meslek alanı).
   */
  app.post(`${base}/businesses`, member, async (req) => {
    requireModule(req);
    const body = parse(businessSchema, req.body);
    const manager = isManager(req);
    // Koordinatör öğretmen kendi işletmesini ekleyebilir; işaretlenmemiş öğretmen ekleyemez
    const designated = req.ctx.teacherId ? (await designatedCoordinators(deps, req)).has(req.ctx.teacherId) : false;
    if (!manager && !designated) throw forbidden('İşletmeyi yönetim ya da koordinatör öğretmenler ekleyebilir.');
    const areas = await schoolAreas(deps, req.ctx.schoolId);
    const vocational = new Set(areas.filter((a) => a.isVocational).map((a) => a.id));
    if (body.areaId && !areas.some((a) => a.id === body.areaId)) throw badRequest('Alan bulunamadı.');
    let values = { ...body, schoolId: req.ctx.schoolId, createdBy: req.ctx.userId };
    if (!manager) {
      const [t] = await db.select({ branchId: teachers.branchId }).from(teachers).where(eq(teachers.id, req.ctx.teacherId!));
      const own = t?.branchId && vocational.has(t.branchId) ? t.branchId : null;
      values = { ...values, coordinatorTeacherId: req.ctx.teacherId!, areaId: own ?? (body.areaId && vocational.has(body.areaId) ? body.areaId : null) };
    } else {
      await checkTeacher(req, body.coordinatorTeacherId);
    }
    const [row] = await db.insert(businesses).values(values).returning();
    await audit(req, 'create', 'İşletme', row!.id, row!.name);
    return row;
  });

  app.patch(`${base}/businesses/:id`, manage, async (req) => {
    requireModule(req);
    const id = idParam(req);
    const old = await samePhone(req, id);
    const body = parse(businessSchema.partial(), old ? { ...(req.body as object), phone: null } : req.body);
    if (old) body.phone = old;
    if (body.coordinatorTeacherId) await checkTeacher(req, body.coordinatorTeacherId);
    if (body.areaId) {
      const [b] = await db.select({ id: teacherBranches.id }).from(teacherBranches).where(and(eq(teacherBranches.id, body.areaId), eq(teacherBranches.schoolId, req.ctx.schoolId)));
      if (!b) throw badRequest('Alan bulunamadı.');
    }
    const [row] = await db
      .update(businesses)
      .set({ ...body, updatedAt: new Date() })
      .where(and(eq(businesses.id, id), eq(businesses.schoolId, req.ctx.schoolId)))
      .returning();
    if (!row) throw notFound();
    await audit(req, 'update', 'İşletme', id, row.name);
    return row;
  });

  app.delete(`${base}/businesses/:id`, manage, async (req) => {
    requireModule(req);
    const id = idParam(req);
    // Öğrencilerin işletme bağı boşalır; geçmiş devam işaretleri öğrencide kalır
    const [row] = await db
      .delete(businesses)
      .where(and(eq(businesses.id, id), eq(businesses.schoolId, req.ctx.schoolId)))
      .returning();
    if (!row) throw notFound();
    await audit(req, 'delete', 'İşletme', id, row.name);
    return { ok: true };
  });

  /** İşletme bilgileri: idare ya da işletmenin koordinatör öğretmeni düzenler (ziyarette güncel bilgi) */
  app.patch(`${base}/businesses/:id/info`, member, async (req) => {
    const s = await scope(deps, req);
    const id = idParam(req);
    if (!s.canEdit(id)) throw forbidden('Yalnızca koordinatör olduğunuz işletmenin bilgilerini düzenleyebilirsiniz.');
    const old = await samePhone(req, id);
    const body = parse(businessInfoSchema, old ? { ...(req.body as object), phone: null } : req.body);
    if (old) body.phone = old;
    const [row] = await db
      .update(businesses)
      .set({ ...body, updatedAt: new Date() })
      .where(and(eq(businesses.id, id), eq(businesses.schoolId, req.ctx.schoolId)))
      .returning();
    if (!row) throw notFound();
    await audit(req, 'update', 'İşletme', id, `${row.name}: bilgiler`);
    return row;
  });

  async function checkTeacher(req: FastifyRequest, teacherId: string | null | undefined) {
    if (!teacherId) return;
    const [t] = await db
      .select({ id: teachers.id, fullName: teachers.fullName })
      .from(teachers)
      .where(and(eq(teachers.id, teacherId), eq(teachers.schoolId, req.ctx.schoolId)));
    if (!t) throw badRequest('Koordinatör öğretmen bulunamadı.');
    if (!(await designatedCoordinators(deps, req)).has(t.id)) throw badRequest(`${t.fullName} koordinatör öğretmen olarak işaretli değil; önce Koordinatör öğretmenler listesine ekleyin.`);
  }

  /** İşletmenin öğrencileri: listedekiler bu işletmeye bağlanır, listeden çıkarılanların bağı kalkar */
  app.put(`${base}/businesses/:id/students`, member, async (req) => {
    const s = await scope(deps, req);
    const id = idParam(req);
    if (!s.canEdit(id)) throw forbidden('Yalnızca kendi işletmelerinizin öğrencilerini seçebilirsiniz.');
    const { studentIds } = parse(businessStudentsSchema, req.body);
    if (studentIds.length) {
      // Öğretmen başka işletmedeki öğrenciyi alamaz; herkes yalnızca işletme sınıflarından seçer
      const { ids } = await eligibleClasses(deps, req);
      const picked = await db
        .select({ id: students.id, fullName: students.fullName, classId: students.classGroupId, businessId: students.businessId })
        .from(students)
        .where(and(eq(students.schoolId, req.ctx.schoolId), inArray(students.id, studentIds)));
      for (const p of picked) {
        if (!p.classId || !ids.has(p.classId)) throw badRequest(`${p.fullName} işletmeye gidebilecek bir sınıfta değil.`);
        if (!s.all && p.businessId && p.businessId !== id && !s.own.has(p.businessId)) throw forbidden(`${p.fullName} başka bir işletmeye bağlı; idareden değiştirmesini isteyin.`);
      }
    }
    const [b] = await db
      .select({ name: businesses.name })
      .from(businesses)
      .where(and(eq(businesses.id, id), eq(businesses.schoolId, req.ctx.schoolId)));
    if (!b) throw notFound();
    const now = today(req);
    await db.transaction(async (tx) => {
      const before = await tx
        .select({ id: students.id })
        .from(students)
        .where(and(eq(students.schoolId, req.ctx.schoolId), eq(students.businessId, id)));
      const keep = new Set(studentIds);
      await moveStudents(tx, req.ctx.schoolId, before.map((b) => b.id).filter((x) => !keep.has(x)), null, now);
      await moveStudents(tx, req.ctx.schoolId, studentIds, id, now);
    });
    await audit(req, 'update', 'İşletme', id, `${b.name}: ${studentIds.length} öğrenci`);
    return { ok: true, students: studentIds.length };
  });
}
