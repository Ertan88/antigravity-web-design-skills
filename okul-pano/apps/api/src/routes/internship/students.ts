import {
  internKey,
  internTotals,
  trCompare,
  addIsoDays,
  type InternStored,
  internAssignSchema,
  INTERN_END_REASONS,
  compareClassNames,
  type InternCell,
} from '@okulpano/shared';
import { and, eq, gte, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { audit } from '../../context.ts';
import { businesses, classGroups, internshipMarks, internshipPeriods, students, teacherBranches, teachers } from '../../db/schema.ts';
import { badRequest, forbidden, notFound, parse } from '../../lib/errors.ts';
import { notifyUsers } from '../../lib/push.ts';
import { addToInbox } from '../notifications.ts';
import {
  idParam,
  settingsOf,
  today,
  trDay,
  scope,
  eligibleClasses,
  internStudents,
  schoolWeekdays,
  classCells,
  monthDays,
  userName,
  moveStudents,
  businessAreas,
  unplacedStudents,
  myAreaIds,
  usersOfTeachers,
  schoolYearStart,
} from './common.ts';
import type { Ctx } from './context.ts';

export function studentsRoutes(app: FastifyInstance, ctx: Ctx) {
  const { deps, db, base, member } = ctx;

  /**
   * Öğrenci seçimi için: yalnızca işletme dersi olan sınıfların ve 12. sınıfların öğrencileri (öğretmen için de aynı
   * liste; başka işletmedeki öğrencinin işletme adı gizlenir). Sınıfların hangisinde işletme dersi olduğu da döner.
   */
  app.get(`${base}/students`, member, async (req) => {
    const s = await scope(deps, req, { teacher: true });
    const eligible = await eligibleClasses(deps, req);
    const rows = await db
      .select({
        id: students.id,
        fullName: students.fullName,
        schoolNo: students.schoolNo,
        listNo: students.listNo,
        classId: students.classGroupId,
        className: classGroups.name,
        classOrder: classGroups.sortOrder,
        businessId: students.businessId,
      })
      .from(students)
      .leftJoin(classGroups, eq(classGroups.id, students.classGroupId))
      .where(eq(students.schoolId, req.ctx.schoolId));
    const bizRows = await db.select({ id: businesses.id, name: businesses.name }).from(businesses).where(eq(businesses.schoolId, req.ctx.schoolId));
    const bizName = new Map(bizRows.map((x) => [x.id, x.name]));
    const shown = rows
      .filter((r) => r.classId && eligible.ids.has(r.classId))
      .sort(
        (a, b) =>
          Number(eligible.withLesson.has(b.classId!)) - Number(eligible.withLesson.has(a.classId!)) ||
          compareClassNames(a.className ?? '', b.className ?? '') ||
          (a.listNo ?? 9999) - (b.listNo ?? 9999),
      )
      // KVKK: öğretmen başka işletmenin adını görmez, yalnızca "başka işletmede" bilgisini
      .map((r) => ({ ...r, businessId: !r.businessId || s.sees(r.businessId) ? r.businessId : 'other', businessName: r.businessId && s.sees(r.businessId) ? (bizName.get(r.businessId) ?? null) : null }));
    const classes = eligible.classes
      .filter((c) => eligible.ids.has(c.id))
      .map((c) => ({ id: c.id, name: c.name, withLesson: eligible.withLesson.has(c.id) }))
      .sort((a, b) => Number(b.withLesson) - Number(a.withLesson) || compareClassNames(a.name, b.name));
    return { students: shown, classes, fallback: eligible.fallback, mesem: eligible.mesem };
  });

  /**
   * Stajyerler (mobil "Öğrenciler" sekmesi): görülen işletmelerdeki öğrenciler, işletme adı ve bu öğretim yılındaki
   * özürsüz devamsızlık (gün) ile.
   */
  app.get(`${base}/interns`, member, async (req) => {
    const s = await scope(deps, req);
    const list = (await internStudents(deps, req.ctx.schoolId)).filter((st) => s.sees(st.businessId));
    const now = today(req);
    const ids = list.map((x) => x.id);
    const marks = ids.length
      ? await db
          .select({ studentId: internshipMarks.studentId, code: internshipMarks.code })
          .from(internshipMarks)
          .where(and(eq(internshipMarks.schoolId, req.ctx.schoolId), inArray(internshipMarks.studentId, ids), gte(internshipMarks.date, schoolYearStart(now))))
      : [];
    const absent = new Map<string, { unexcused: number; excused: number }>();
    for (const m of marks) {
      const a = absent.get(m.studentId) ?? { unexcused: 0, excused: 0 };
      if (m.code === 'D') a.unexcused += 0.5;
      else if (m.code === 'İ' || m.code === 'R' || m.code === 'H') a.excused += 0.5;
      absent.set(m.studentId, a);
    }
    return {
      canAdd: s.all || s.own.size > 0,
      students: list.map((x) => ({
        id: x.id,
        fullName: x.fullName,
        schoolNo: x.schoolNo,
        classId: x.classId,
        className: x.className,
        businessId: x.businessId,
        businessName: x.businessName,
        editable: s.canEdit(x.businessId),
        mine: s.mine.has(x.businessId!),
        ...(absent.get(x.id) ?? { unexcused: 0, excused: 0 }),
      })),
    };
  });

  /**
   * Öğrenci ekle / işletme değiştir / işletmeden çıkar. Yönetim her işletmeye ekler; koordinatör öğretmen yalnızca
   * kendi işletmelerine ekler, başka işletmedeki öğrenciyi alamaz ve yalnızca kendi işletmesindeki öğrenciyi çıkarır.
   * Öğrenci, öğrenci seçimindeki sınıflardan olmalıdır. Eski işletmedeki dönem bir gün önce kapanır.
   */
  app.post(`${base}/students/assign`, member, async (req) => {
    const s = await scope(deps, req);
    const body = parse(internAssignSchema, req.body);
    const now = today(req);
    const from = body.from ?? now;
    const reason = body.reason ?? null;
    if (from > addIsoDays(now, 60)) throw badRequest('Başlangıç tarihi en çok 60 gün sonrası olabilir.');
    if (from < addIsoDays(now, -400)) throw badRequest('Başlangıç tarihi bir yıldan eski olamaz.');
    const picked = await db
      .select({ id: students.id, fullName: students.fullName, classId: students.classGroupId, className: classGroups.name, businessId: students.businessId })
      .from(students)
      .leftJoin(classGroups, eq(classGroups.id, students.classGroupId))
      .where(and(eq(students.schoolId, req.ctx.schoolId), inArray(students.id, body.studentIds)));
    if (picked.length !== body.studentIds.length) throw notFound();
    // Yerleştirilmeyi bekleyenler (daha önce bir işletmede olmuş, şimdi işletmesiz): yönetim dışında yalnızca o alanın
    // alan şefi ve koordinatör öğretmeni görür ve yerleştirir
    const waiting = new Map((await unplacedStudents(deps, req.ctx.schoolId)).map((u) => [u.id, u]));
    const areas = s.all ? new Set<string>() : await myAreaIds(deps, req, s);
    let bizName = '';
    let bizCoordinator: string | null = null;
    if (body.businessId) {
      const [b] = await db
        .select({ name: businesses.name, coordinatorTeacherId: businesses.coordinatorTeacherId })
        .from(businesses)
        .where(and(eq(businesses.id, body.businessId), eq(businesses.schoolId, req.ctx.schoolId)));
      if (!b) throw notFound();
      bizName = b.name;
      bizCoordinator = b.coordinatorTeacherId;
      // Alan şefi, alanındaki bekleyen öğrenciyi alanındaki bir işletmeye yerleştirebilir (işletmenin koordinatörü olmasa da)
      const headPlaces =
        !s.all &&
        Boolean(s.head) &&
        (await businessAreas(deps, req.ctx.schoolId, [body.businessId])).get(body.businessId) === s.head &&
        picked.every((p) => !p.businessId && waiting.get(p.id)?.areaId === s.head);
      if (!s.canEdit(body.businessId) && !headPlaces) throw forbidden('Yalnızca koordinatörü olduğunuz işletmelere öğrenci ekleyebilirsiniz.');
    }
    const { ids } = await eligibleClasses(deps, req);
    for (const p of picked) {
      if (body.businessId && (!p.classId || !ids.has(p.classId))) throw badRequest(`${p.fullName} işletmeye gidebilecek bir sınıfta değil.`);
      // Başka işletmedeki öğrenciyi yalnızca yönetim taşır; öğretmen kendi işletmesindekini çıkarır ya da taşır
      if (p.businessId && !s.canEdit(p.businessId)) throw forbidden(`${p.fullName} başka bir işletmeye bağlı; koordinatör müdür yardımcısından değiştirmesini isteyin.`);
      if (!body.businessId && !p.businessId) throw badRequest(`${p.fullName} zaten bir işletmeye bağlı değil.`);
      const w = waiting.get(p.id);
      if (!p.businessId && w && !s.all && !(w.areaId && areas.has(w.areaId))) throw forbidden(`${p.fullName} başka bir alanın yerleştirilmeyi bekleyen öğrencisi; o alanın şefi ya da idare yerleştirir.`);
    }
    const oldBiz = [...new Set(picked.map((p) => p.businessId).filter((x): x is string => Boolean(x)))];
    const oldRows = oldBiz.length
      ? await db.select({ id: businesses.id, name: businesses.name, coordinatorTeacherId: businesses.coordinatorTeacherId }).from(businesses).where(inArray(businesses.id, oldBiz))
      : [];
    await db.transaction((tx) => moveStudents(tx, req.ctx.schoolId, body.studentIds, body.businessId, from, reason));
    await audit(
      req,
      'update',
      'İşletme öğrencisi',
      body.businessId,
      body.businessId ? `${bizName}: ${picked.length} öğrenci (${from})` : `${picked.length} öğrenci işletmeden çıkarıldı (${from})`,
    );

    // Bildirim: eski ve yeni işletmenin koordinatör öğretmeni ve koordinatör müdür yardımcısı (işlemi yapan hariç)
    const moved = picked.filter((p) => p.businessId !== body.businessId);
    if (moved.length) {
      const teacherIds = [...oldRows.map((r) => r.coordinatorTeacherId), bizCoordinator].filter((x): x is string => Boolean(x));
      const vp = settingsOf(req).internshipManagerUserId;
      const to = [...new Set([...(await usersOfTeachers(deps, req.ctx.schoolId, teacherIds)), ...(vp ? [vp] : [])])].filter((u) => u !== req.ctx.userId);
      if (to.length) {
        const oldName = new Map(oldRows.map((r) => [r.id, r.name]));
        const day = trDay(from);
        const lines = moved.map((p) => {
          const was = p.businessId ? oldName.get(p.businessId) : null;
          const who = `${p.fullName}${p.className ? ` (${p.className})` : ''}`;
          return body.businessId
            ? `${who}: ${day} itibarıyla ${bizName}${was ? ` (önceki işletme: ${was})` : ''}.`
            : `${who}: ${was ?? 'işletmesinden'} ${day} itibarıyla çıkarıldı.`;
        });
        const why = reason ? `\nNeden: ${INTERN_END_REASONS[reason]}` : '';
        const by = await userName(deps, req.ctx.userId);
        const title = body.businessId ? 'Öğrencinin işletmesi değişti' : 'Öğrenci işletmeden çıkarıldı';
        await addToInbox(deps.db, to, {
          key: `internship:${randomUUID()}`,
          kind: 'internship',
          title,
          body: `İşlemi yapan: ${by}\n${lines.join('\n')}${why}`,
          to: '/isletmeler?sekme=ogrenciler',
          schoolId: req.ctx.schoolId,
        });
        // Telefona adsız metin (KVKK): öğrenci adı yalnızca bildirim kutusunda
        notifyUsers(deps, to, { kind: 'internship', title, body: lines.length === 1 ? 'Bir öğrencinin işletmesi değişti. Ayrıntı uygulamada.' : `${lines.length} öğrencinin işletmesi değişti.`, url: '/bildirimler' });
      }
    }
    return { ok: true, students: picked.length };
  });

  /** Yerleştirilmeyi bekleyenler: yönetim hepsini; alan şefi ve koordinatör öğretmen yalnızca kendi alanınınkileri görür */
  app.get(`${base}/unplaced`, member, async (req) => {
    const s = await scope(deps, req);
    const list = await unplacedStudents(deps, req.ctx.schoolId);
    const areas = s.all ? null : await myAreaIds(deps, req, s);
    return list
      .filter((u) => !areas || (u.areaId && areas.has(u.areaId)))
      .map((u) => ({
        id: u.id,
        fullName: u.fullName,
        schoolNo: u.schoolNo,
        classId: u.classId,
        className: u.className,
        lastBusinessName: u.businessName,
        endDate: u.endDate,
        endReason: u.endReason,
        areaId: u.areaId,
      }))
      .sort((a, b) => trCompare(a.className ?? '', b.className ?? '') || trCompare(a.fullName, b.fullName));
  });

  /**
   * Öğrenci sayfası: kimlik, şu anki işletme, işletme dönemleri, bu öğretim yılının toplamları ve devamsızlık kayıtları.
   * Şu anki işletmeyi gören (yeni koordinatör, yönetim) bütün dönemleri görür; yalnızca eski işletmeyi gören o dönemi görür.
   */
  app.get(`${base}/students/:id/record`, member, async (req) => {
    const s = await scope(deps, req);
    const id = idParam(req);
    const [st] = await db
      .select({ id: students.id, fullName: students.fullName, schoolNo: students.schoolNo, classId: students.classGroupId, className: classGroups.name, businessId: students.businessId })
      .from(students)
      .leftJoin(classGroups, eq(classGroups.id, students.classGroupId))
      .where(and(eq(students.id, id), eq(students.schoolId, req.ctx.schoolId)));
    if (!st) throw notFound();
    const periodRows = await db
      .select({ id: internshipPeriods.id, businessId: internshipPeriods.businessId, startDate: internshipPeriods.startDate, endDate: internshipPeriods.endDate, endReason: internshipPeriods.endReason, businessName: businesses.name, coordinatorName: teachers.fullName })
      .from(internshipPeriods)
      .innerJoin(businesses, eq(businesses.id, internshipPeriods.businessId))
      .leftJoin(teachers, eq(teachers.id, businesses.coordinatorTeacherId))
      .where(and(eq(internshipPeriods.studentId, id), eq(internshipPeriods.schoolId, req.ctx.schoolId)));
    const full = s.all || s.sees(st.businessId);
    const periods = periodRows
      .filter((p) => full || s.sees(p.businessId))
      .sort((a, b) => (a.startDate ?? '0000').localeCompare(b.startDate ?? '0000'));
    if (!full && !periods.length) throw forbidden('Bu öğrenci sizin işletmelerinizden birinde değil.');

    let business: Record<string, unknown> | null = null;
    if (st.businessId && full) {
      const [b] = await db
        .select({
          id: businesses.id,
          name: businesses.name,
          phone: businesses.phone,
          address: businesses.address,
          contactName: businesses.contactName,
          trainerName: businesses.trainerName,
          visitWeekday: businesses.visitWeekday,
          coordinatorName: teachers.fullName,
          areaName: teacherBranches.name,
        })
        .from(businesses)
        .leftJoin(teachers, eq(teachers.id, businesses.coordinatorTeacherId))
        .leftJoin(teacherBranches, eq(teacherBranches.id, businesses.areaId))
        .where(eq(businesses.id, st.businessId));
      business = b ?? null;
    }

    // Bu öğretim yılı: ay ay hücreler, görülen dönemlerin dışı boş
    const now = today(req);
    const start = schoolYearStart(now);
    const months: string[] = [];
    for (let m = start.slice(0, 7); m <= now.slice(0, 7); ) {
      months.push(m);
      const [y, mo] = m.split('-').map(Number) as [number, number];
      m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
    }
    const [monthList, weekdays, markRows] = await Promise.all([
      Promise.all(months.map((m) => monthDays(deps, req.ctx.schoolId, m))),
      schoolWeekdays(deps, req.ctx.schoolId, st.classId ? [st.classId] : []),
      db
        .select({ date: internshipMarks.date, half: internshipMarks.half, code: internshipMarks.code, userName: internshipMarks.userName, notifiedAt: internshipMarks.notifiedAt })
        .from(internshipMarks)
        .where(and(eq(internshipMarks.studentId, id), eq(internshipMarks.schoolId, req.ctx.schoolId), gte(internshipMarks.date, start))),
    ]);
    const marks = new Map(markRows.map((m) => [internKey(m.date, m.half), m.code as InternStored]));
    // Hiç dönem kaydı yoksa (eski atama) bütün yıl şu anki işletmenindir
    const ranges = periods.length ? periods.map((p) => ({ businessId: p.businessId, start: p.startDate, end: p.endDate })) : st.businessId && full ? [{ businessId: st.businessId, start: null, end: null }] : [];
    const inRange = (d: string, r: { start: string | null; end: string | null }) => (!r.start || d >= r.start) && (!r.end || d <= r.end);
    const visible = (d: string) => ranges.some((r) => inRange(d, r));
    const allCells: InternCell[][] = [];
    const perBusiness = new Map<string, InternCell[][]>();
    for (const days of monthList) {
      const cells = classCells(req, days, st.classId, weekdays, marks, now);
      days.forEach((d, i) => {
        if (!visible(d.date)) return;
        allCells.push(cells[i]!);
        for (const r of ranges) if (inRange(d.date, r)) perBusiness.set(r.businessId, [...(perBusiness.get(r.businessId) ?? []), cells[i]!]);
      });
    }
    const events = markRows
      .filter((m) => m.code !== 'X' && visible(m.date))
      .sort((a, b) => b.date.localeCompare(a.date) || a.half.localeCompare(b.half))
      .map((m) => ({ date: m.date, half: m.half, code: m.code, userName: m.userName, sent: Boolean(m.notifiedAt), businessId: ranges.find((r) => inRange(m.date, r))?.businessId ?? null }));
    return {
      student: { id: st.id, fullName: st.fullName, schoolNo: st.schoolNo, className: st.className },
      business,
      editable: s.canEdit(st.businessId),
      today: now,
      yearStart: start,
      totals: internTotals(allCells),
      periods: periods.map((p) => ({
        businessId: p.businessId,
        businessName: p.businessName,
        coordinatorName: p.coordinatorName,
        startDate: p.startDate,
        endDate: p.endDate,
        endReason: p.endReason,
        current: !p.endDate && p.businessId === st.businessId,
        totals: internTotals(perBusiness.get(p.businessId) ?? []),
      })),
      events,
    };
  });
}
