import {
  internCells,
  internHalfText,
  internKey,
  internMonthDays,
  schoolSettingsSchema,
  trCompare,
  schoolHalvesFromTimetable,
  zonedParts,
  type SchoolHalves,
  addIsoDays,
  formatDays,
  type InternDay,
  type InternHalf,
  type InternStored,
  INTERN_ABSENCES,
  INTERN_MARK_TEXT,
  branchIsVocational,
  gradeOf,
  internshipClassIds,
  isInternshipSubject,
  isMesem,
  compareClassNames,
  type InternCell,
} from '@okulpano/shared';
import { and, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { UUID_RE, type AppDeps } from '../../context.ts';
import {
  businesses,
  classGroups,
  internshipMarks,
  internshipPeriods,
  memberships,
  students,
  teacherBranches,
  teachers,
  teacherTitles,
  timetableEntries,
  users,
} from '../../db/schema.ts';
import { holidaysAndHalfDays } from '../../lib/dayinfo.ts';
import { forbidden, notFound } from '../../lib/errors.ts';
import { notifyUsers } from '../../lib/push.ts';
import { addToInbox } from '../notifications.ts';

export const idParam = (req: FastifyRequest) => {
  const v = (req.params as { id?: string }).id;
  if (!v || !UUID_RE.test(v)) throw notFound();
  return v;
};

export const settingsOf = (req: FastifyRequest) => schoolSettingsSchema.parse(req.ctx.school.settings ?? {});
export const isVp = (req: FastifyRequest) => settingsOf(req).internshipManagerUserId === req.ctx.userId;
/** "Mesleki eğitimi yönetir" yetkisi açıkça verilmiş mi (müdür yardımcısının rolü bunu kendiliğinden vermez) */
export const isGranted = (req: FastifyRequest) => req.ctx.granted.includes('internship.manage');
/** Bütün işletmeleri gören ve yöneten: okul müdürü, koordinatör müdür yardımcısı, "Mesleki eğitimi yönetir" yetkisi verilenler */
export const isManager = (req: FastifyRequest) => !req.ctx.isSupport && (req.ctx.role === 'owner' || isVp(req) || isGranted(req));

/** İşaretli koordinatör öğretmenler; hiç kaydedilmemişse (eski okullar) işletmelerin bugünkü koordinatörleri */
export async function designatedCoordinators(deps: AppDeps, req: FastifyRequest): Promise<Set<string>> {
  const list = settingsOf(req).internshipCoordinatorTeacherIds;
  if (list) return new Set(list);
  const rows = await deps.db
    .selectDistinct({ id: businesses.coordinatorTeacherId })
    .from(businesses)
    .where(and(eq(businesses.schoolId, req.ctx.schoolId), isNotNull(businesses.coordinatorTeacherId)));
  return new Set(rows.map((r) => r.id!));
}

/** Alan şefi: kadroda ünvanı "Alan Şefi" olan öğretmen; branşı (alanı) döner, değilse null */
export async function areaHeadBranch(deps: AppDeps, req: FastifyRequest): Promise<string | null> {
  if (!req.ctx.teacherId) return null;
  const [t] = await deps.db
    .select({ branchId: teachers.branchId, title: teacherTitles.name })
    .from(teachers)
    .leftJoin(teacherTitles, eq(teacherTitles.id, teachers.titleId))
    .where(and(eq(teachers.id, req.ctx.teacherId), eq(teachers.schoolId, req.ctx.schoolId)));
  return t?.branchId && t.title && /alan\s*şef/.test(t.title.toLocaleLowerCase('tr-TR')) ? t.branchId : null;
}

/** Bir alanın işletmeleri: alanı o branş olanlar; alanı seçilmemişse koordinatörü o branştan olanlar (başka alanın işletmesi girmez) */
export async function areaBusinessIds(deps: AppDeps, schoolId: string, branchId: string): Promise<Set<string>> {
  const rows = await deps.db
    .select({ id: businesses.id })
    .from(businesses)
    .leftJoin(teachers, eq(teachers.id, businesses.coordinatorTeacherId))
    .where(and(eq(businesses.schoolId, schoolId), or(eq(businesses.areaId, branchId), and(isNull(businesses.areaId), eq(teachers.branchId, branchId)))));
  return new Set(rows.map((r) => r.id));
}

export function requireModule(req: FastifyRequest) {
  if (req.ctx.isSupport) throw forbidden('Destek erişimi öğrenci devam kayıtlarını göremez.');
  if (!settingsOf(req).internshipEnabled) throw forbidden('İşletmelerde mesleki eğitim modülü bu okulda kapalı (Okul Ayarları).');
}

export const today = (req: FastifyRequest) => zonedParts(new Date(), req.ctx.school.timezone).isoDate;

/** "1 Aralık" */
export const trDay = (iso: string) => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

export const dateText = (iso: string) =>
  new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

/** Kullanıcının işletmeleri: koordinatörü olduğu ya da kendi ekleyip henüz koordinatör atanmamış olanlar */
export async function ownBusinessIds(deps: AppDeps, req: FastifyRequest): Promise<Set<string>> {
  const mine = [and(eq(businesses.createdBy, req.ctx.userId), isNull(businesses.coordinatorTeacherId))!];
  if (req.ctx.teacherId) mine.push(eq(businesses.coordinatorTeacherId, req.ctx.teacherId));
  const rows = await deps.db
    .select({ id: businesses.id })
    .from(businesses)
    .where(and(eq(businesses.schoolId, req.ctx.schoolId), or(...mine)));
  return new Set(rows.map((r) => r.id));
}

/** Kişinin mesleki eğitimdeki yeri (hata vermeden): yönetim, işaretli koordinatör, alan şefi */
export async function roleOf(deps: AppDeps, req: FastifyRequest) {
  const all = isManager(req);
  const designated = !all && req.ctx.teacherId ? (await designatedCoordinators(deps, req)).has(req.ctx.teacherId) : false;
  // İşaretlenmemiş öğretmen kendi eklediği ya da koordinatörü olduğu işletmeyi de görmez; alan şefi ise kendisine atanan
  // işletmeleri (koordinatörü olduğu) her zaman kendi işletmesi olarak görür ve işaretler
  const head = await areaHeadBranch(deps, req);
  const own = designated || head ? await ownBusinessIds(deps, req) : new Set<string>();
  const area = head && !all ? await areaBusinessIds(deps, req.ctx.schoolId, head) : new Set<string>();
  // "Benim işletmelerim": yönetimde yalnızca koordinatörü olduğu işletmeler (eklediği koordinatörsüz işletmeler değil);
  // alan şefi ve koordinatör öğretmende kendi işletmeleri. İşletmeler ve İşletmede Devam önce bunlarla açılır.
  const mine = all
    ? req.ctx.teacherId
      ? new Set(
          (
            await deps.db
              .select({ id: businesses.id })
              .from(businesses)
              .where(and(eq(businesses.schoolId, req.ctx.schoolId), eq(businesses.coordinatorTeacherId, req.ctx.teacherId)))
          ).map((r) => r.id),
        )
      : new Set<string>()
    : own;
  return { all, designated, own, head, area, mine };
}

/**
 * Görme ve işaretleme kapsamı: yönetim hepsini görür ve düzenler; işaretli koordinatör kendi işletmelerini görür ve
 * düzenler; alan şefi kendi alanının işletmelerini yalnızca görür. Bunların dışındaki herkes erişemez.
 */
export async function scope(deps: AppDeps, req: FastifyRequest, _opts: { teacher?: boolean } = {}) {
  requireModule(req);
  const r = await roleOf(deps, req);
  if (!r.all && !r.designated && !r.head) throw forbidden('Mesleki eğitimi yönetim, koordinatör öğretmenler ve alan şefleri görebilir.');
  return {
    ...r,
    sees: (businessId: string | null) => Boolean(businessId) && (r.all || r.own.has(businessId!) || r.area.has(businessId!)),
    canEdit: (businessId: string | null) => Boolean(businessId) && (r.all || r.own.has(businessId!)),
  };
}

/** Okulun branşları ve meslek alanı olup olmadıkları */
export async function schoolAreas(deps: AppDeps, schoolId: string) {
  const rows = await deps.db
    .select({ id: teacherBranches.id, name: teacherBranches.name, vocational: teacherBranches.vocational })
    .from(teacherBranches)
    .where(eq(teacherBranches.schoolId, schoolId));
  return rows.map((r) => ({ ...r, isVocational: branchIsVocational(r) })).sort((a, b) => trCompare(a.name, b.name));
}

/** Meslek öğretmeni mi: branşı meslek alanı (okulun düzeltmesi dahil) ya da programında işletmelerde mesleki eğitim dersi var */
export async function isVocationalTeacher(deps: AppDeps, schoolId: string, teacherId: string) {
  const [t] = await deps.db
    .select({ name: teacherBranches.name, vocational: teacherBranches.vocational })
    .from(teachers)
    .innerJoin(teacherBranches, eq(teacherBranches.id, teachers.branchId))
    .where(and(eq(teachers.id, teacherId), eq(teachers.schoolId, schoolId)));
  if (t && branchIsVocational(t)) return true;
  const lessons = await deps.db
    .selectDistinct({ subject: timetableEntries.subject })
    .from(timetableEntries)
    .where(and(eq(timetableEntries.schoolId, schoolId), eq(timetableEntries.teacherId, teacherId)));
  return lessons.some((l) => isInternshipSubject(l.subject));
}

/** İşletme öğrencilerinin seçileceği sınıflar (işletme dersi olanlar ve 12. sınıflar) */
export async function eligibleClasses(deps: AppDeps, req: FastifyRequest) {
  const schoolId = req.ctx.schoolId;
  const mesem = isMesem(req.ctx.school.name, settingsOf(req).schoolType);
  const [classes, entries, assigned] = await Promise.all([
    deps.db
      .select({ id: classGroups.id, name: classGroups.name, bellExempt: classGroups.bellExempt, sortOrder: classGroups.sortOrder })
      .from(classGroups)
      .where(eq(classGroups.schoolId, schoolId)),
    deps.db
      .selectDistinct({ classId: timetableEntries.classGroupId, subject: timetableEntries.subject })
      .from(timetableEntries)
      .where(eq(timetableEntries.schoolId, schoolId)),
    deps.db
      .selectDistinct({ classId: students.classGroupId })
      .from(students)
      .where(and(eq(students.schoolId, schoolId), isNotNull(students.businessId))),
  ]);
  const r = internshipClassIds(
    classes,
    entries,
    assigned.map((a) => a.classId).filter((x): x is string => Boolean(x)),
    gradeOf,
    { mesem },
  );
  // Anadolu Teknik Programı sınıfları da (staj dönemi için) mesleki eğitime dahildir
  for (const id of settingsOf(req).internshipTechnical?.classIds ?? []) if (classes.some((c) => c.id === id)) r.ids.add(id);
  return { ...r, classes, mesem };
}

/** İşletmeye giden öğrenciler (sınıf ve işletme adıyla), sınıf sırası ve e-Okul sırasıyla */
export async function internStudents(deps: AppDeps, schoolId: string) {
  const rows = await deps.db
    .select({
      id: students.id,
      fullName: students.fullName,
      schoolNo: students.schoolNo,
      listNo: students.listNo,
      classId: students.classGroupId,
      className: classGroups.name,
      classOrder: classGroups.sortOrder,
      businessId: students.businessId,
      businessName: businesses.name,
      areaId: businesses.areaId,
      areaName: teacherBranches.name,
    })
    .from(students)
    .innerJoin(businesses, eq(businesses.id, students.businessId))
    .leftJoin(teacherBranches, eq(teacherBranches.id, businesses.areaId))
    .leftJoin(classGroups, eq(classGroups.id, students.classGroupId))
    .where(and(eq(students.schoolId, schoolId), isNotNull(students.businessId)));
  const num = (v: string) => (/^\d+$/.test(v) ? Number(v) : Number.MAX_SAFE_INTEGER);
  return rows.sort(
    (a, b) =>
      compareClassNames(a.className ?? '', b.className ?? '') ||
      (a.listNo ?? 9999) - (b.listNo ?? 9999) ||
      num(a.schoolNo) - num(b.schoolNo) ||
      trCompare(a.fullName, b.fullName),
  );
}

/** Sınıfların okulda olduğu bölümler (ders programından; işletme dersi okul sayılmaz) */
export async function schoolWeekdays(deps: AppDeps, schoolId: string, classIds: string[]) {
  const out = new Map<string, SchoolHalves>();
  if (!classIds.length) return out;
  const rows = await deps.db
    .select({ classId: timetableEntries.classGroupId, weekday: timetableEntries.weekday, periodNo: timetableEntries.periodNo, subject: timetableEntries.subject })
    .from(timetableEntries)
    .where(and(eq(timetableEntries.schoolId, schoolId), inArray(timetableEntries.classGroupId, classIds)));
  const byClass = new Map<string, typeof rows>();
  for (const r of rows) byClass.set(r.classId, [...(byClass.get(r.classId) ?? []), r]);
  for (const [id, list] of byClass) out.set(id, schoolHalvesFromTimetable(list));
  return out;
}

export const NO_SCHOOL: SchoolHalves = new Map();

/**
 * Öğrencinin günlük devam hücreleri. Teknik program sınıfları staj tarihleri arasında her iş günü işletmededir
 * (okul günü yok); bu tarihlerin dışında ve diğer sınıflarda okul günleri ders programından gelir.
 */
export function classCells(
  req: FastifyRequest,
  days: readonly InternDay[],
  classId: string | null,
  weekdays: Map<string, SchoolHalves>,
  marks: ReadonlyMap<string, InternStored>,
  now: string,
): [InternCell, InternCell][] {
  const normal = internCells(days, { school: weekdays.get(classId ?? '') ?? NO_SCHOOL, marks, today: now });
  const tech = settingsOf(req).internshipTechnical;
  if (!classId || !tech?.start || !tech.end || !tech.classIds.includes(classId)) return normal;
  const full = internCells(days, { school: NO_SCHOOL, marks, today: now });
  return days.map((d, i) => (d.date >= tech.start! && d.date <= tech.end! ? full[i]! : normal[i]!));
}

export async function marksInRange(deps: AppDeps, schoolId: string, from: string, to: string) {
  const rows = await deps.db
    .select({ studentId: internshipMarks.studentId, date: internshipMarks.date, half: internshipMarks.half, code: internshipMarks.code, notifiedAt: internshipMarks.notifiedAt })
    .from(internshipMarks)
    .where(and(eq(internshipMarks.schoolId, schoolId), gte(internshipMarks.date, from), lte(internshipMarks.date, to)));
  const out = new Map<string, Map<string, InternStored>>() as Map<string, Map<string, InternStored>> & { unsent: Map<string, string[]> };
  out.unsent = new Map();
  for (const r of rows) {
    const m = out.get(r.studentId) ?? new Map<string, InternStored>();
    m.set(internKey(r.date, r.half), r.code);
    out.set(r.studentId, m);
    // Gönderilmemiş devamsızlık (koordinatör henüz müdür yardımcısına göndermedi)
    if (!r.notifiedAt && isAbsence(r.code)) out.unsent.set(r.studentId, [...(out.unsent.get(r.studentId) ?? []), internKey(r.date, r.half)]);
  }
  return out;
}

export const isAbsence = (code: string) => (INTERN_ABSENCES as readonly string[]).includes(code);

/** Ayın son günü (YYYY-AA-GG) */
export const monthLast = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

export async function monthDays(deps: AppDeps, schoolId: string, month: string): Promise<InternDay[]> {
  const from = `${month}-01`;
  const to = monthLast(month);
  const { holidays, halfDays } = await holidaysAndHalfDays(deps.db, schoolId, from, to);
  return internMonthDays(month, holidays, halfDays);
}

export async function userName(deps: AppDeps, userId: string) {
  const [u] = await deps.db.select({ fullName: users.fullName }).from(users).where(eq(users.id, userId));
  return u?.fullName ?? 'Kullanıcı';
}

export type Tx = Parameters<Parameters<AppDeps['db']['transaction']>[0]>[0];

/**
 * Öğrencileri bir işletmeye taşır (businessId null: işletmeden çıkarır). Açık dönem `from`dan bir gün önce kapanır,
 * yeni işletmede `from` ile başlayan dönem açılır (öğrencinin ilk işletmesiyse başlangıç boş kalır: yılın başından). Aynı gün ya da daha önce başlamış açık dönem silinir (yanlış atama
 * düzeltmesi). Öğrencinin şu anki işletmesi (students.businessId) de güncellenir.
 */
export async function moveStudents(tx: Tx, schoolId: string, studentIds: string[], businessId: string | null, from: string, reason: string | null = null) {
  if (!studentIds.length) return;
  const [open, current] = await Promise.all([
    tx
      .select({ id: internshipPeriods.id, studentId: internshipPeriods.studentId, businessId: internshipPeriods.businessId, startDate: internshipPeriods.startDate })
      .from(internshipPeriods)
      .where(and(eq(internshipPeriods.schoolId, schoolId), inArray(internshipPeriods.studentId, studentIds), isNull(internshipPeriods.endDate))),
    tx.select({ id: students.id, businessId: students.businessId }).from(students).where(and(eq(students.schoolId, schoolId), inArray(students.id, studentIds))),
  ]);
  const openOf = new Map(open.map((p) => [p.studentId, p]));
  // Hiç dönemi olmayan öğrencinin ilk işletmesi öğretim yılının başından sayılır (başlangıç boş)
  const known = new Set(
    (
      await tx
        .selectDistinct({ studentId: internshipPeriods.studentId })
        .from(internshipPeriods)
        .where(and(eq(internshipPeriods.schoolId, schoolId), inArray(internshipPeriods.studentId, studentIds)))
    ).map((r) => r.studentId),
  );
  for (const st of current) {
    const p = openOf.get(st.id);
    if (st.businessId === businessId && (p?.businessId ?? null) === businessId) continue;
    // Dönemi tutulmamış eski atama: başlangıcı bilinmeyen dönem olarak kaydedilir
    if (st.businessId === businessId && businessId && !p) {
      await tx.insert(internshipPeriods).values({ schoolId, studentId: st.id, businessId, startDate: null });
      continue;
    }
    if (p) {
      if (p.startDate && p.startDate >= from) await tx.delete(internshipPeriods).where(eq(internshipPeriods.id, p.id));
      else await tx.update(internshipPeriods).set({ endDate: addIsoDays(from, -1), endReason: reason }).where(eq(internshipPeriods.id, p.id));
    } else if (st.businessId && st.businessId !== businessId) {
      // Dönemi tutulmamış eski atama: eski işletmedeki süre kaybolmasın (başlangıcı bilinmiyor)
      await tx.insert(internshipPeriods).values({ schoolId, studentId: st.id, businessId: st.businessId, startDate: null, endDate: addIsoDays(from, -1), endReason: reason });
      known.add(st.id);
    }
    if (businessId) await tx.insert(internshipPeriods).values({ schoolId, studentId: st.id, businessId, startDate: known.has(st.id) ? from : null });
  }
  await tx.update(students).set({ businessId }).where(and(eq(students.schoolId, schoolId), inArray(students.id, studentIds)));
}

/** İşletmelerin alanı: işletmenin alanı, seçilmemişse koordinatörünün branşı */
export async function businessAreas(deps: AppDeps, schoolId: string, ids: string[]): Promise<Map<string, string | null>> {
  if (!ids.length) return new Map();
  const rows = await deps.db
    .select({ id: businesses.id, areaId: businesses.areaId, branchId: teachers.branchId })
    .from(businesses)
    .leftJoin(teachers, eq(teachers.id, businesses.coordinatorTeacherId))
    .where(and(eq(businesses.schoolId, schoolId), inArray(businesses.id, ids)));
  return new Map(rows.map((r) => [r.id, r.areaId ?? r.branchId ?? null]));
}

/**
 * Yerleştirilmeyi bekleyenler: işletmeden çıkarılmış (en az bir işletme dönemi olan), şu an işletmesi olmayan ve
 * okuldan ayrılmamış öğrenciler; son işletmesi, alanı, çıkış tarihi ve nedeni ile.
 */
export async function unplacedStudents(deps: AppDeps, schoolId: string) {
  const rows = await deps.db
    .select({
      id: students.id,
      fullName: students.fullName,
      schoolNo: students.schoolNo,
      classId: students.classGroupId,
      className: classGroups.name,
      periodBusinessId: internshipPeriods.businessId,
      businessName: businesses.name,
      endDate: internshipPeriods.endDate,
      endReason: internshipPeriods.endReason,
    })
    .from(students)
    .innerJoin(internshipPeriods, eq(internshipPeriods.studentId, students.id))
    .innerJoin(businesses, eq(businesses.id, internshipPeriods.businessId))
    .leftJoin(classGroups, eq(classGroups.id, students.classGroupId))
    .where(and(eq(students.schoolId, schoolId), isNull(students.businessId), sql`${students.status} <> 'left'`));
  const last = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const cur = last.get(r.id);
    if (!cur || (r.endDate ?? '') > (cur.endDate ?? '')) last.set(r.id, r);
  }
  const list = [...last.values()];
  const areas = await businessAreas(deps, schoolId, [...new Set(list.map((r) => r.periodBusinessId))]);
  return list.map((r) => ({ ...r, areaId: areas.get(r.periodBusinessId) ?? null }));
}

/** Kişinin alanları (yönetim dışı): alan şefinin alanı ve işaretli koordinatör öğretmenin branşı */
export async function myAreaIds(deps: AppDeps, req: FastifyRequest, r: { head: string | null; designated: boolean }): Promise<Set<string>> {
  const out = new Set<string>();
  if (r.head) out.add(r.head);
  if (r.designated && req.ctx.teacherId) {
    const [t] = await deps.db.select({ branchId: teachers.branchId }).from(teachers).where(eq(teachers.id, req.ctx.teacherId));
    if (t?.branchId) out.add(t.branchId);
  }
  return out;
}

/** Hesabı kadrodaki öğretmen kaydına bağlı kullanıcılar */
export async function usersOfTeachers(deps: AppDeps, schoolId: string, teacherIds: string[]): Promise<string[]> {
  if (!teacherIds.length) return [];
  const rows = await deps.db
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.schoolId, schoolId), inArray(memberships.teacherId, teacherIds)));
  return rows.map((r) => r.userId);
}

/** Öğretim yılının ilk günü (1 Eylül) */
export const schoolYearStart = (iso: string) => {
  const y = Number(iso.slice(0, 4));
  return Number(iso.slice(5, 7)) >= 9 ? `${y}-09-01` : `${y - 1}-09-01`;
};



export const INTERN_HALVES_LIST: InternHalf[] = ['am', 'pm'];

/** Okulun gönderilmemiş devamsızlıkları (D, İ, R, H; müdür yardımcısına henüz gitmedi) */
export async function pendingRows(deps: AppDeps, schoolId: string) {
  const rows = await deps.db
    .select({
      id: internshipMarks.id,
      studentId: internshipMarks.studentId,
      date: internshipMarks.date,
      half: internshipMarks.half,
      code: internshipMarks.code,
      userName: internshipMarks.userName,
      fullName: students.fullName,
      className: classGroups.name,
      businessId: students.businessId,
      businessName: businesses.name,
    })
    .from(internshipMarks)
    .innerJoin(students, eq(students.id, internshipMarks.studentId))
    .leftJoin(classGroups, eq(classGroups.id, students.classGroupId))
    .leftJoin(businesses, eq(businesses.id, students.businessId))
    .where(and(eq(internshipMarks.schoolId, schoolId), isNull(internshipMarks.notifiedAt), inArray(internshipMarks.code, [...INTERN_ABSENCES])));
  return rows.sort((a, b) => trCompare(a.businessName ?? '', b.businessName ?? '') || trCompare(a.fullName, b.fullName) || a.date.localeCompare(b.date) || a.half.localeCompare(b.half));
}

export const shortDate = (iso: string) => new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

/**
 * Devamsızlıkları koordinatör müdür yardımcısına bildirir: tek bildirim, öğrenci ve koda göre günler birleşir. Ayrıntı
 * (öğrenci adı, rapor) yalnızca uygulamanın bildirim kutusunda; kilit ekranına düşen bildirimde ad ve sağlık bilgisi
 * yazmaz (KVKK).
 */
export async function sendInternshipNotice(
  deps: AppDeps,
  o: {
    schoolId: string;
    vp: string;
    sender: string;
    note: string | null;
    rows: { studentId: string; date: string; half: InternHalf; code: InternStored; fullName: string; className: string | null; businessName: string | null }[];
  },
) {
  const byKey = new Map<string, typeof o.rows>();
  for (const r of o.rows) byKey.set(`${r.studentId}|${r.code}`, [...(byKey.get(`${r.studentId}|${r.code}`) ?? []), r]);
  const lines = [...byKey.values()].map((parts) => {
    const p = parts[0]!;
    const days = [...new Set(parts.map((x) => x.date))].sort();
    const when =
      days.length === 1
        ? `${shortDate(days[0]!)} ${internHalfText(parts.map((x) => x.half))}`
        : `${shortDate(days[0]!)} – ${shortDate(days[days.length - 1]!)}, ${formatDays(parts.length / 2)} gün`;
    return `${p.fullName}${p.className ? ` (${p.className})` : ''}: ${when} ${INTERN_MARK_TEXT[p.code]}${p.businessName ? ` · ${p.businessName}` : ''}`;
  });
  const codes = new Set(o.rows.map((r) => r.code));
  const absent = codes.has('D');
  const excused = [...codes].some((c) => c !== 'D');
  const title = absent && excused ? 'İşletmede devamsızlık ve rapor/izin' : absent ? 'İşletmede devamsızlık' : 'İşletmede rapor / izin bildirimi';
  const what = absent && excused ? 'devamsızlık ve rapor/izin' : absent ? 'devamsızlık' : 'rapor / izin';
  const studentCount = new Set(o.rows.map((r) => r.studentId)).size;
  const firstDate = [...o.rows.map((r) => r.date)].sort()[0]!;
  await addToInbox(deps.db, [o.vp], {
    key: `internship:${randomUUID()}`,
    kind: 'internship',
    title,
    body: `Bildiren: ${o.sender}\n${lines.join('\n')}${o.note ? `\nNot: ${o.note}` : ''}`,
    to: `/isletme-devam?ay=${firstDate.slice(0, 7)}&gun=${firstDate}`,
    schoolId: o.schoolId,
  });
  notifyUsers(deps, [o.vp], { kind: 'internship', title, body: `${studentCount === 1 ? 'Bir öğrenci' : `${studentCount} öğrenci`} için ${what} bildirildi. Ayrıntı uygulamada.`, url: '/bildirimler' });
}
