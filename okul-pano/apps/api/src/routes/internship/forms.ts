import {
  DEFAULT_REPORT_SETTINGS,
  pickReportTopics,
  REPORT_D_TITLE,
  REPORT_NOTE,
  classDisplayName,
  mainClassProgram,
  internTotals,
  monthSchema,
  trCompare,
  addIsoDays,
  type InternDay,
  INTERN_ABSENCES,
  compareClassNames,
  formalName,
  schoolFullName,
  mondayOf,
  monthVisitDates,
  trDate,
  weekVisitDate,
  type InternCell,
  formatPhone,
} from '@okulpano/shared';
import { and, eq, gte, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { audit, UUID_RE } from '../../context.ts';
import { businesses, classGroups, internshipPeriods, students, teacherBranches, teachers } from '../../db/schema.ts';
import { holidaysAndHalfDays } from '../../lib/dayinfo.ts';
import {
  ATTENDANCE_ROWS,
  attendanceFormsPdf,
  dailyFormsPdf,
  FORM_PAPERS,
  reportFormsPdf,
  type AttendanceForm,
  type DailyForm,
  type ReportForm,
} from '../../lib/internshipForms.ts';
import { parse } from '../../lib/errors.ts';
import { settingsOf, isManager, today, scope, internStudents, schoolWeekdays, classCells, marksInRange, monthLast, monthDays, userName } from './common.ts';
import type { Ctx } from './context.ts';

export function formsRoutes(app: FastifyInstance, ctx: Ctx) {
  const { deps, db, base, member } = ctx;

  /* ---------- Rehberlik formları (PDF) ---------- */

  const MONTHS_TR = ['OCAK', 'ŞUBAT', 'MART', 'NİSAN', 'MAYIS', 'HAZİRAN', 'TEMMUZ', 'AĞUSTOS', 'EYLÜL', 'EKİM', 'KASIM', 'ARALIK'];
  const formQuery = z.object({
    type: z.enum(['daily', 'attendance', 'report']),
    week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    month: monthSchema.optional(),
    ids: z.string().max(20000).optional(),
    /** Kâğıt: bir A4'e iki A5 (varsayılan), tek A4, tek A5 */
    paper: z.enum(FORM_PAPERS).optional(),
    /** Rapor: değerlendirme sütunu kendiliğinden dolsun mu (varsayılan evet) */
    fill: z.enum(['0', '1']).optional(),
    /** Rapor: rehberlik konuları; "auto" her işletmeye ayrı ikisi, "none" boş, yoksa seçilen konuların sırası (0,3,5) */
    topics: z.string().max(200).optional(),
  });

  /** Görünen işletmeler: koordinatör, alan, öğrenci sayısı ve görev günüyle */
  async function formBusinesses(req: FastifyRequest) {
    const s = await scope(deps, req);
    const [rows, counts] = await Promise.all([
      db
        .select({
          id: businesses.id,
          name: businesses.name,
          phone: businesses.phone,
          email: businesses.email,
          address: businesses.address,
          contactName: businesses.contactName,
          trainerName: businesses.trainerName,
          formSigner: businesses.formSigner,
          field: businesses.field,
          areaName: teacherBranches.name,
          coordinatorName: teachers.fullName,
          visitWeekday: businesses.visitWeekday,
        })
        .from(businesses)
        .leftJoin(teachers, eq(teachers.id, businesses.coordinatorTeacherId))
        .leftJoin(teacherBranches, eq(teacherBranches.id, businesses.areaId))
        .where(and(eq(businesses.schoolId, req.ctx.schoolId), eq(businesses.isActive, true))),
      db.select({ businessId: students.businessId }).from(students).where(and(eq(students.schoolId, req.ctx.schoolId), isNotNull(students.businessId))),
    ]);
    const n = new Map<string, number>();
    for (const c of counts) n.set(c.businessId!, (n.get(c.businessId!) ?? 0) + 1);
    return {
      s,
      list: rows
        // Formlar: idare bütün işletmeleri ("Benim / Bütünü" anahtarıyla), öğretmen ve alan şefi yalnızca kendi işletmelerini görür
        .filter((r) => s.sees(r.id) && (s.all || s.mine.has(r.id)))
        .map((r) => ({ ...r, students: n.get(r.id) ?? 0, mine: s.mine.has(r.id) }))
        .sort((a, b) => trCompare(a.coordinatorName ?? 'ZZZ', b.coordinatorName ?? 'ZZZ') || trCompare(a.name, b.name)),
    };
  }

  /** Haftanın görevleri: her işletme için görev günü tarihi ve tatil bilgisi */
  async function weekItems(req: FastifyRequest, week: string) {
    const { list } = await formBusinesses(req);
    const monday = mondayOf(week);
    const friday = addIsoDays(monday, 4);
    const { holidays } = await holidaysAndHalfDays(db, req.ctx.schoolId, monday, friday);
    const off = new Map(holidays.map((h) => [h.date, h.name]));
    return {
      monday,
      friday,
      items: list.map((b) => {
        const date = weekVisitDate(monday, b.visitWeekday);
        return { ...b, date, holiday: date ? (off.get(date) ?? null) : null };
      }),
    };
  }

  /** Ayın görevleri: her işletme için görev tarihleri (tatiller çıkarılmış) */
  async function monthItems(req: FastifyRequest, month: string) {
    const { list } = await formBusinesses(req);
    const days = await monthDays(deps, req.ctx.schoolId, month);
    return { days, items: list.map((b) => ({ ...b, dates: monthVisitDates(days, b.visitWeekday) })) };
  }

  /** İşletme adına imzalayan: işletme kaydındaki seçim; seçilen kişinin adı yoksa öbürü */
  const signerOf = (b: { contactName: string | null; trainerName: string | null; formSigner: string }) => {
    const trainer = b.formSigner === 'trainer' ? Boolean(b.trainerName) || !b.contactName : !b.contactName && Boolean(b.trainerName);
    const name = trainer ? b.trainerName : b.contactName;
    return { signerName: name ? formalName(name) : null, signerRole: trainer ? ('trainer' as const) : ('contact' as const) };
  };

  /** Okul Ayarları'ndan: program adı, resmî il ve ilçe */
  const formSettings = (req: FastifyRequest) => {
    const st = settingsOf(req);
    return { programName: st.internshipProgramName, district: st.district, province: st.province };
  };

  /**
   * Devam çizelgesindeki satırlar (işletmelere göre): ay içinde o işletmede dönemi olan öğrenciler. İşletme değiştiren
   * öğrenci iki işletmenin çizelgesinde de yer alır; her birinde yalnızca o işletmedeki günler dolar, diğer günler "–"
   * (outside) olur ve toplama girmez.
   */
  async function attendanceRows(req: FastifyRequest, days: InternDay[], month: string, businessIds: Set<string>) {
    const from = `${month}-01`;
    const to = monthLast(month);
    const ids = [...businessIds];
    const [all, periodRows] = await Promise.all([
      internStudents(deps, req.ctx.schoolId),
      ids.length
        ? db
            .select({
              studentId: internshipPeriods.studentId,
              businessId: internshipPeriods.businessId,
              startDate: internshipPeriods.startDate,
              endDate: internshipPeriods.endDate,
              fullName: students.fullName,
              schoolNo: students.schoolNo,
              listNo: students.listNo,
              classId: students.classGroupId,
              className: classGroups.name,
              businessName: businesses.name,
              areaName: teacherBranches.name,
            })
            .from(internshipPeriods)
            .innerJoin(students, eq(students.id, internshipPeriods.studentId))
            .innerJoin(businesses, eq(businesses.id, internshipPeriods.businessId))
            .leftJoin(teacherBranches, eq(teacherBranches.id, businesses.areaId))
            .leftJoin(classGroups, eq(classGroups.id, students.classGroupId))
            .where(
              and(
                eq(internshipPeriods.schoolId, req.ctx.schoolId),
                inArray(internshipPeriods.businessId, ids),
                or(isNull(internshipPeriods.startDate), lte(internshipPeriods.startDate, to)),
                or(isNull(internshipPeriods.endDate), gte(internshipPeriods.endDate, from)),
              ),
            )
        : Promise.resolve([]),
    ]);
    type Row = { id: string; fullName: string; schoolNo: string; listNo: number | null; classId: string | null; className: string | null; businessId: string; businessName: string; areaName: string | null; start: string | null; end: string | null };
    const rows: Row[] = periodRows.map((p) => ({ id: p.studentId, fullName: p.fullName, schoolNo: p.schoolNo, listNo: p.listNo, classId: p.classId, className: p.className, businessId: p.businessId, businessName: p.businessName, areaName: p.areaName, start: p.startDate, end: p.endDate }));
    // Dönemi kaydı olmayan eski atama: bütün ay şu anki işletmede
    const has = new Set(rows.map((r) => `${r.id}|${r.businessId}`));
    for (const x of all) if (businessIds.has(x.businessId!) && !has.has(`${x.id}|${x.businessId}`)) rows.push({ ...x, businessId: x.businessId!, start: null, end: null });
    // Aynı öğrencinin aynı işletmedeki birden çok dönemi (ayrılıp dönme) tek satır
    const merged = new Map<string, Row>();
    for (const r of rows) {
      const k = `${r.id}|${r.businessId}`;
      const m = merged.get(k);
      if (!m) merged.set(k, { ...r });
      else {
        m.start = !m.start || !r.start ? null : m.start < r.start ? m.start : r.start;
        m.end = !m.end || !r.end ? null : m.end > r.end ? m.end : r.end;
      }
    }
    rows.splice(0, rows.length, ...merged.values());
    const num = (v: string) => (/^\d+$/.test(v) ? Number(v) : Number.MAX_SAFE_INTEGER);
    rows.sort((a, b) => compareClassNames(a.className ?? '', b.className ?? '') || (a.listNo ?? 9999) - (b.listNo ?? 9999) || num(a.schoolNo) - num(b.schoolNo) || (a.start ?? '').localeCompare(b.start ?? ''));
    const classIds = [...new Set(rows.map((x) => x.classId).filter((x): x is string => Boolean(x)))];
    const [weekdays, marks] = await Promise.all([schoolWeekdays(deps, req.ctx.schoolId, classIds), marksInRange(deps, req.ctx.schoolId, from, to)]);
    const now = today(req);
    // Öğrencinin bütün işletme dönemleri (başka işletmeler dahil): bir gün yalnızca o gün başka bir işletmede
    // kayıtlıysa bu işletmenin çizelgesinden çıkar. Dönemi sonradan girilen öğrencinin (ör. sisteme eklendiği gün
    // başlayan dönem) önceki günlerdeki işaretleri İşletmede Devam sayfasındaki gibi çizelgede görünür.
    const studentIds = [...new Set(rows.map((r) => r.id))];
    const allPeriods = studentIds.length
      ? await db
          .select({ studentId: internshipPeriods.studentId, businessId: internshipPeriods.businessId, start: internshipPeriods.startDate, end: internshipPeriods.endDate })
          .from(internshipPeriods)
          .where(
            and(
              eq(internshipPeriods.schoolId, req.ctx.schoolId),
              inArray(internshipPeriods.studentId, studentIds),
              or(isNull(internshipPeriods.startDate), lte(internshipPeriods.startDate, to)),
              or(isNull(internshipPeriods.endDate), gte(internshipPeriods.endDate, from)),
            ),
          )
      : [];
    const covers = (p: { start: string | null; end: string | null }, d: string) => (!p.start || d >= p.start) && (!p.end || d <= p.end);
    return rows.map((x) => {
      const raw = classCells(req, days, x.classId, weekdays, marks.get(x.id) ?? new Map(), now);
      const others = allPeriods.filter((p) => p.studentId === x.id && p.businessId !== x.businessId);
      const outside = days.map((d) => !covers(x, d.date) && others.some((p) => covers(p, d.date)));
      return { ...x, cells: raw.map((c, i) => (outside[i] ? (['', ''] as InternCell[]) : c)), outside };
    });
  }

  /** Yazdırma penceresi: seçilen hafta ya da ayın görevleri */
  app.get(`${base}/forms`, member, async (req) => {
    const q = parse(formQuery, req.query);
    const st = settingsOf(req);
    const settings = {
      ...formSettings(req),
      canEdit: isManager(req),
      // Sabit imzacılar ve rapor seçenekleri (Genel Ayarlar › Mesleki eğitim)
      managerName: st.internshipManagerUserId ? formalName(await userName(deps, st.internshipManagerUserId)) : '',
      coordinatorSign: st.internshipCoordinatorSign,
      topics: (st.internshipReport ?? DEFAULT_REPORT_SETTINGS).topics,
      rowsPerForm: ATTENDANCE_ROWS,
    };
    if (q.type === 'daily') {
      const r = await weekItems(req, q.week ?? today(req));
      return {
        settings,
        monday: r.monday,
        friday: r.friday,
        items: r.items.map((b) => ({ id: b.id, name: b.name, coordinatorName: b.coordinatorName, ...signerOf(b), mine: b.mine, students: b.students, visitWeekday: b.visitWeekday, date: b.date, holiday: b.holiday })),
      };
    }
    const month = q.month ?? today(req).slice(0, 7);
    const r = await monthItems(req, month);
    // Devam çizelgesi: kontrol edilmemiş (?) yarım günler ve ay bitmeden yazdırılırsa boş kalacak günler
    const unchecked = new Map<string, { halves: number; students: number }>();
    const rowCount = new Map<string, number>();
    if (q.type === 'attendance') {
      const rows = await attendanceRows(req, r.days, month, new Set(r.items.map((b) => b.id)));
      for (const x of rows) rowCount.set(x.businessId, (rowCount.get(x.businessId) ?? 0) + 1);
      for (const x of rows) {
        const n = x.cells.reduce((k, c) => k + c.filter((v) => v === '?').length, 0);
        if (!n) continue;
        const u = unchecked.get(x.businessId!) ?? { halves: 0, students: 0 };
        unchecked.set(x.businessId!, { halves: u.halves + n, students: u.students + 1 });
      }
    }
    const now = today(req);
    return {
      settings,
      month,
      today: now,
      // Ay bitmediyse bugünden sonraki günler çizelgede boş kalır
      monthOpen: now < monthLast(month),
      items: r.items.map((b) => ({
        id: b.id,
        name: b.name,
        coordinatorName: b.coordinatorName,
        ...signerOf(b),
        mine: b.mine,
        // Devam çizelgesi: ay içinde işletmede bulunmuş öğrenciler (ayrılanlar dahil)
        students: q.type === 'attendance' ? (rowCount.get(b.id) ?? 0) : b.students,
        visitWeekday: b.visitWeekday,
        dates: b.dates,
        unchecked: unchecked.get(b.id) ?? null,
      })),
    };
  });

  /**
   * Formlar (PDF, A5; iki form bir A4'e). `ids` seçilen işletmeler (virgülle); yoksa görevi olan bütün işletmeler.
   * Günlük form: haftanın görev günü (tatile denk gelen görev ancak açıkça seçilirse basılır). Aylık devam çizelgesi:
   * işletmedeki öğrencilerin ay boyu işaretleri. Aylık rapor: ayın görev tarihleri. Belge ve rapor tarihi, o ay o
   * işletmeye son gidilen görev tarihidir.
   */
  app.get(`${base}/forms.pdf`, member, async (req, reply) => {
    const q = parse(formQuery, req.query);
    const picked = q.ids ? new Set(q.ids.split(',').filter((x) => UUID_RE.test(x))) : null;
    const paper = q.paper ?? 'a5x2';
    const st = settingsOf(req);
    const managerName = st.internshipManagerUserId ? await userName(deps, st.internshipManagerUserId) : '';
    const school = req.ctx.school;
    const fs = formSettings(req);
    const schoolLine = [schoolFullName(school.name, st.schoolType), fs.programName].filter(Boolean).join(' ');
    const area = (b: { areaName: string | null; field: string | null }) => [b.areaName, b.field].filter(Boolean).join(' / ');
    // İşletme adına imzalayan: işletmenin kaydındaki seçim; seçilen kişinin adı yoksa öbürü
    const signer = (b: { contactName: string | null; trainerName: string | null; formSigner: string }) => signerOf(b).signerName ?? '';
    let pdf: Buffer;
    let name: string;
    if (q.type === 'daily') {
      const r = await weekItems(req, q.week ?? today(req));
      const chosen = r.items.filter((b) => b.date && (picked ? picked.has(b.id) : !b.holiday));
      const forms: DailyForm[] = chosen.map((b) => ({
        schoolLine,
        business: b.name,
        students: b.students,
        responsible: b.students,
        address: b.address ?? '',
        area: area(b),
        date: trDate(b.date),
        contact: signer(b),
        teacher: formalName(b.coordinatorName),
        manager: formalName(managerName),
      }));
      pdf = await dailyFormsPdf(forms, paper);
      name = `gunluk-rehberlik-formu-${r.monday}.pdf`;
    } else {
      const month = q.month ?? today(req).slice(0, 7);
      const r = await monthItems(req, month);
      // Devam çizelgesi görev gününe bağlı değildir (öğrencisi olan her işletme); rapor görev tarihleriyle
      const att = q.type === 'attendance' ? await attendanceRows(req, r.days, month, new Set(r.items.filter((b) => !picked || picked.has(b.id)).map((b) => b.id))) : [];
      const chosen = r.items.filter((b) => (picked ? picked.has(b.id) : q.type === 'attendance' ? att.some((x) => x.businessId === b.id) : b.dates.length > 0));
      const monthName = MONTHS_TR[Number(month.slice(5, 7)) - 1]!;
      const monthTitle = monthName.charAt(0) + monthName.slice(1).toLocaleLowerCase('tr-TR');
      if (q.type === 'report') {
        const rs = st.internshipReport ?? DEFAULT_REPORT_SETTINGS;
        const fill = q.fill !== '0';
        const chosenTopics =
          q.topics && q.topics !== 'auto' && q.topics !== 'none'
            ? [...new Set(q.topics.split(',').map(Number))].filter((i) => Number.isInteger(i) && i >= 0 && i < rs.topics.length).map((i) => rs.topics[i]!)
            : null;
        const forms: ReportForm[] = chosen.map((b) => ({
          school: schoolLine,
          place: [fs.district, fs.province].filter(Boolean).join('/'),
          // "BİLİŞİM TEKNOLOJİLERİ ALANI": alan adı "Alanı" ile bitmiyorsa eklenir
          area: b.areaName ? (/\balan[ıi]?$/i.test(b.areaName.trim()) ? b.areaName : `${b.areaName} Alanı`) : '',
          business: b.name,
          address: b.address ?? '',
          businessSigner: signer(b),
          teacher: formalName(b.coordinatorName),
          dates: b.dates.map(trDate),
          sections: rs.sections.map((sec) => ({
            title: sec.title,
            items: sec.items.map((it) => ({
              text: it.text,
              answer: !fill
                ? ''
                : it.answer === 'KONU'
                  ? q.topics === 'none'
                    ? []
                    : (chosenTopics ?? pickReportTopics(rs.topics, `${b.id}|${month}`))
                  : it.answer,
            })),
          })),
          dTitle: REPORT_D_TITLE,
          note: REPORT_NOTE,
        }));
        pdf = await reportFormsPdf(forms, paper);
        name = `aylik-rehberlik-raporu-${month}.pdf`;
      } else {
        // Sınıf adı: ana programın öneki yazılmaz (KURALLAR 3.6)
        const allClasses = (await db.select({ name: classGroups.name }).from(classGroups).where(eq(classGroups.schoolId, req.ctx.schoolId))).map((c) => c.name);
        const main = mainClassProgram(allClasses);
        // Yazılan harfler: okulda O, tatilde T, işletmede X, devamsızlıklar; kontrol edilmemiş (?) ve kapalı (K) boş
        const letter = (c: InternCell) => (c === 'TA' || c === 'T' ? 'T' : c === 'O' || c === 'X' || (INTERN_ABSENCES as readonly string[]).includes(c) ? c : '');
        // Gri: işletme günü olmayan bölümler (hafta sonu, okul, tatil, işletme kapalı)
        const off = (c: InternCell) => c === 'W' || c === 'O' || c === 'TA' || c === 'T' || c === 'K';
        const num = (v: number) => String(v).replace('.', ',');
        const lastDay = String(r.days.length).padStart(2, '0');
        const forms: AttendanceForm[] = [];
        for (const b of chosen) {
          const rows = att
            .filter((x) => x.businessId === b.id)
            .map((x) => {
              const t = internTotals(x.cells);
              return {
                name: formalName(x.fullName),
                no: x.schoolNo,
                area: [x.areaName ? x.areaName.toLocaleUpperCase('tr-TR') : '', b.field].filter(Boolean).join(' / '),
                className: x.className ? classDisplayName(x.className, main) : '',
                // İşletmede olmadığı günler (gelmeden önce, ayrıldıktan sonra) gri ve boş
                cells: x.cells.map(([am, pm], i) => (x.outside[i] ? ['', ''] : [letter(am ?? ''), letter(pm ?? '')]) as [string, string]),
                gray: x.cells.map(([am, pm], i) => [x.outside[i] || off(am ?? ''), x.outside[i] || off(pm ?? '')] as [boolean, boolean]),
                excused: num(t.excused),
                unexcused: num(t.unexcused),
              };
            });
          for (let i = 0; i < Math.max(1, rows.length); i += ATTENDANCE_ROWS)
            forms.push({
              school: schoolLine,
              business: b.name,
              phone: formatPhone(b.phone),
              email: b.email ?? '',
              month: `${month.slice(0, 4)}/${monthTitle}`,
              period: `01.${monthTitle}.${month.slice(0, 4)} - ${lastDay}.${monthTitle}.${month.slice(0, 4)}`,
              daysInMonth: r.days.length,
              issued: trDate(b.dates.at(-1)),
              businessSigner: signer(b),
              teacher: st.internshipCoordinatorSign ? formalName(b.coordinatorName) : null,
              manager: formalName(managerName),
              students: rows.slice(i, i + ATTENDANCE_ROWS),
            });
        }
        pdf = await attendanceFormsPdf(forms, paper);
        name = `aylik-devam-cizelgesi-${month}.pdf`;
      }
    }
    await audit(req, 'export', 'Rehberlik formu', null, name);
    return reply.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="${name}"`).send(pdf);
  });
}
