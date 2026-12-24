import {
  clearMonthSchema,
  dutyImportSchema,
  dutySchema,
  dutySupervisorSchema,
  holidayDatesInMonth,
  monthSchema,
  normalizeName,
  tidyName,
  trCompare,
  WEEKDAY_NAMES,
  zonedParts,
  schoolFullName,
} from '@okulpano/shared';
import { z } from 'zod';
import { and, asc, desc, eq, gte, inArray, lte, notInArray, sql, type SQL } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { audit, schoolGuard } from '../context.ts';
import { boardPlanAreas, boards, duties, dutySupervisors, schools, teachers } from '../db/schema.ts';
import { badRequest, conflict, parse } from '../lib/errors.ts';
import { exportFileName, readXlsxUpload, sendXlsx } from '../lib/excel.ts';
import { buildDutiesWorkbook, parseDutiesWorkbook, trDate } from '../lib/sheets/duties.ts';
import { registerResource } from './crud.ts';
import { sheetCalendar } from '../lib/sheetCalendar.ts';
import { rosterSpelling } from '../lib/rosterNames.ts';
import { MONTH_RE, monthRange, remapDate, resolveMonth } from '../lib/months.ts';
import { addTeachersToRoster, isNewTeacher, loadRoster } from '../lib/roster.ts';
import { saveHolidays } from './holidays.ts';

const dutyKey = (weekday: number, area: string, teacherId: string) => `${weekday}|${normalizeName(area)}|${teacherId}`;
/** Nöbet yeri ve kat adı karşılaştırması: büyük/küçük harf ve boşluklar önemsiz ("1.Kat" = "1. kat") */
const areaKey = (s: string) => normalizeName(s).replace(/\s+/g, '');


export async function dutyRoutes(app: FastifyInstance) {
  const { db, bus } = app.deps;
  const base = '/api/schools/:schoolId/duties';
  const read = { preHandler: [app.authenticate, schoolGuard()] };
  const write = { preHandler: [app.authenticate, schoolGuard('duties.manage')] };

  registerResource(app, {
    path: 'duties',
    entity: 'Nöbet',
    table: duties,
    permission: 'duties.manage',
    schema: dutySchema,
    orderBy: [asc(duties.month), asc(duties.weekday), asc(duties.sortOrder), asc(duties.area)],
    refs: { teacherId: teachers },
    summary: (r) => `${WEEKDAY_NAMES[r.weekday as number] ?? ''} · ${r.area}`,
  });

  /** Nöbetçi müdür yardımcısı: tarih başına tek kayıt. ?month=YYYY-AA ile o ay listelenir. */
  registerResource(app, {
    path: 'duty-supervisors',
    entity: 'Nöbetçi müdür yardımcısı',
    table: dutySupervisors,
    permission: 'duties.manage',
    schema: dutySupervisorSchema,
    toRow: (i) => ({ date: i.date, name: tidyName(i.name) }),
    summary: (r) => `${trDate(String(r.date))} · ${r.name}`,
    validate: async (req, row, id) => {
      // Ad kadrodaki yazımla kaydedilir ("DERYA GÜLER", "Md. Yrd. Derya Güler" → "Derya Güler")
      row.name = (await rosterSpelling(db, req.ctx.schoolId))(row.name as string);
      const [other] = await db
        .select({ id: dutySupervisors.id })
        .from(dutySupervisors)
        .where(and(eq(dutySupervisors.schoolId, req.ctx.schoolId), eq(dutySupervisors.date, row.date as string)));
      if (other && other.id !== id) throw conflict(`${trDate(row.date as string)} için zaten bir nöbetçi müdür yardımcısı var.`);
    },
    list: async (req) => {
      const { month } = req.query as { month?: string };
      const where: SQL[] = [eq(dutySupervisors.schoolId, req.ctx.schoolId)];
      if (month) {
        if (!MONTH_RE.test(month)) throw badRequest('Ay YYYY-AA biçiminde olmalı.');
        const [from, to] = monthRange(month);
        where.push(gte(dutySupervisors.date, from), lte(dutySupervisors.date, to));
      }
      const [rows, spell] = await Promise.all([db.select().from(dutySupervisors).where(and(...where)).orderBy(asc(dutySupervisors.date)), rosterSpelling(db, req.ctx.schoolId)]);
      return rows.map((r) => ({ ...r, name: spell(r.name) }));
    },
  });

  async function currentDuties(schoolId: string, month: string) {
    return db
      .select({ id: duties.id, weekday: duties.weekday, area: duties.area, teacherId: duties.teacherId, sortOrder: duties.sortOrder, teacherName: teachers.fullName })
      .from(duties)
      .innerJoin(teachers, eq(teachers.id, duties.teacherId))
      .where(and(eq(duties.schoolId, schoolId), eq(duties.month, month)))
      .orderBy(asc(duties.weekday), asc(duties.sortOrder), asc(duties.area));
  }

  /** Verilen aya en yakın (önceki, yoksa sonraki) çizelgesi olan ay */
  async function nearestMonth(schoolId: string, month: string): Promise<string | null> {
    const [before] = await db
      .select({ month: duties.month })
      .from(duties)
      .where(and(eq(duties.schoolId, schoolId), lte(duties.month, month)))
      .orderBy(desc(duties.month))
      .limit(1);
    if (before) return before.month;
    const [after] = await db.select({ month: duties.month }).from(duties).where(eq(duties.schoolId, schoolId)).orderBy(asc(duties.month)).limit(1);
    return after?.month ?? null;
  }

  /**
   * Çizelge satır sırası: Pazartesi'den başlayıp her günün kendi sırasıyla okunduğunda nöbet yerinin
   * ilk göründüğü yer.
   */
  function areaOrder(rows: { area: string }[]): string[] {
    const seen = new Map<string, string>();
    for (const r of rows) if (!seen.has(normalizeName(r.area))) seen.set(normalizeName(r.area), r.area);
    return [...seen.values()];
  }

  /**
   * Önizleme: ay başlıktaki "AİT OLDUĞU AY"dan bulunur, tarihlerle karşılaştırılır (?month= ile seçilebilir).
   * Başka aya ait tarihler (eski aydan kalmış) seçilen aydaki aynı hafta gününe taşınır.
   */
  app.post(`${base}/import/preview`, { ...write, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { month: chosen } = req.query as { month?: string };
    const parsed = await parseDutiesWorkbook(await readXlsxUpload(req));
    const schoolId = req.ctx.schoolId;
    const today = zonedParts(new Date(), req.ctx.school.timezone).isoDate;
    const resolution = resolveMonth({
      titleText: parsed.titleText,
      dates: [...parsed.supervisors.map((x) => x.date), ...parsed.holidays.flatMap((h) => (h.date ? [h.date] : []))],
      chosen,
      today,
    });
    const month = resolution.month;
    const [year, monthNo] = month.split('-').map(Number) as [number, number];
    const issues = [...parsed.issues];

    // Müdür yardımcıları: tarihler seçilen aya taşınır
    const supervisorMap = new Map<string, { date: string; name: string; from: string | null }>();
    for (const x of parsed.supervisors) {
      const date = remapDate(x.date, month);
      if (!date) {
        issues.push({ row: x.row, message: `${x.date.split('-').reverse().join('.')} tarihinin ${monthNo}. ayda karşılığı yok; atlandı` });
        continue;
      }
      supervisorMap.set(date, { date, name: x.name, from: date === x.date ? null : x.date });
    }

    // Tatiller: yanında tarih varsa o tarih, yoksa adından (ör. Cumhuriyet Bayramı -> 29 Ekim) bulunur
    const holidayMap = new Map<string, { date: string; name: string }>();
    const undatedHolidays: { name: string; day: string | null }[] = [];
    for (const h of parsed.holidays) {
      // Tatil hafta gününe göre başka aya taşınmaz: tarih bu aydaysa o, değilse adından bu aydaki tarihi aranır
      const dates = h.date?.startsWith(month)
        ? [h.date]
        : holidayDatesInMonth(h.name, year, monthNo).filter(
            (d) => !h.weekday || ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1 === h.weekday,
          );
      if (dates.length) for (const d of dates) holidayMap.set(d, { date: d, name: h.name });
      else if (!undatedHolidays.some((u) => u.name === h.name)) undatedHolidays.push({ name: h.name, day: h.weekday ? (WEEKDAY_NAMES[h.weekday] ?? null) : null });
      // Tatil yazılmış tarihte müdür yardımcısı olmaz
      for (const d of dates) supervisorMap.delete(d);
    }

    const supDates = [...supervisorMap.keys()];
    const [roster, existing, existingSup] = await Promise.all([
      loadRoster(db, schoolId),
      currentDuties(schoolId, month),
      supDates.length
        ? db
            .select({ date: dutySupervisors.date, name: dutySupervisors.name })
            .from(dutySupervisors)
            .where(and(eq(dutySupervisors.schoolId, schoolId), inArray(dutySupervisors.date, supDates)))
        : Promise.resolve([]),
    ]);
    const supByDate = new Map(existingSup.map((x) => [x.date, x.name]));
    const supervisors = [...supervisorMap.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((x) => ({
        ...x,
        status: !supByDate.has(x.date) ? ('new' as const) : supByDate.get(x.date) === x.name ? ('unchanged' as const) : ('update' as const),
      }));
    const existingKeys = new Set(existing.map((d) => dutyKey(d.weekday, d.area, d.teacherId)));
    const knownAreas = new Set(existing.map((d) => normalizeName(d.area)));
    const newAreas = new Map<string, string>();
    const fileKeys = new Set<string>();

    const newTeachers = new Map<string, string>();
    const rows = parsed.entries.flatMap((e) => {
      const teacher = roster.find(e.teacherName);
      // Kadroda hiç benzeri olmayan isim: kaydederken kadroya eklenebilir (önizlemede ayrıca gösterilir)
      if (!teacher && isNewTeacher(roster, e.teacherName)) {
        const name = tidyName(e.teacherName);
        const key = dutyKey(e.weekday, e.area, `yeni:${normalizeName(name)}`);
        if (fileKeys.has(key)) return [];
        fileKeys.add(key);
        if (!newTeachers.has(normalizeName(name))) newTeachers.set(normalizeName(name), name);
        if (!knownAreas.has(normalizeName(e.area))) newAreas.set(normalizeName(e.area), e.area);
        return [
          { row: e.row, weekday: e.weekday, day: WEEKDAY_NAMES[e.weekday], area: e.area, teacherName: name, teacherInactive: false, teacherNew: true, status: 'new' as const },
        ];
      }
      if (!teacher) {
        const hint = roster.suggest(e.teacherName);
        issues.push({
          row: e.row,
          message: `"${e.teacherName}" kadroda yok${hint ? ` (${hint} mi?)` : '; önce Öğretmen Kadrosu\'na ekleyin'}`,
        });
        return [];
      }
      const key = dutyKey(e.weekday, e.area, teacher.id);
      if (fileKeys.has(key)) return [];
      fileKeys.add(key);
      if (!knownAreas.has(normalizeName(e.area))) newAreas.set(normalizeName(e.area), e.area);
      return [
        {
          row: e.row,
          weekday: e.weekday,
          day: WEEKDAY_NAMES[e.weekday],
          area: e.area,
          teacherName: teacher.fullName,
          teacherInactive: !teacher.isActive,
          teacherNew: false,
          status: existingKeys.has(key) ? ('unchanged' as const) : ('new' as const),
        },
      ];
    });

    // "Değiştir" seçilirse: o ayın, dosyadaki günlerinde dosyada olmayan nöbetleri silinir
    const removed = existing
      .filter((d) => parsed.weekdays.includes(d.weekday) && !fileKeys.has(dutyKey(d.weekday, d.area, d.teacherId)))
      .map((d) => ({ day: WEEKDAY_NAMES[d.weekday], area: d.area, teacherName: d.teacherName }));

    issues.sort((a, b) => a.row - b.row);
    return {
      sheetName: parsed.sheetName,
      layout: parsed.layout,
      month: resolution,
      weekdays: parsed.weekdays,
      rows,
      issues,
      newTeachers: [...newTeachers.values()],
      removed,
      supervisors,
      holidays: [...holidayMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
      undatedHolidays,
      additions: newAreas.size ? [{ label: 'Yeni nöbet yerleri', values: [...newAreas.values()] }] : [],
      totals: {
        new: rows.filter((r) => r.status === 'new').length,
        update: 0,
        unchanged: rows.filter((r) => r.status === 'unchanged').length,
        skipped: issues.length,
        removed: removed.length,
        supervisors: supervisors.filter((x) => x.status !== 'unchanged').length,
      },
    };
  });

  app.post(`${base}/import`, write, async (req) => {
    const body = parse(dutyImportSchema, req.body);
    const schoolId = req.ctx.schoolId;
    // Müdür yardımcısı adları kadrodaki yazımla (işlemden önce okunur: işlem içinde ikinci bağlantı beklemesin)
    const spell = await rosterSpelling(db, schoolId);
    const result = await db.transaction(async (tx) => {
      // İstenirse kadroda olmayan öğretmenler önce kadroya eklenir
      const { roster, added: teachersAdded } = body.addTeachers
        ? await addTeachersToRoster(tx, schoolId, await loadRoster(tx, schoolId), body.rows.map((r) => r.teacherName))
        : { roster: await loadRoster(tx, schoolId), added: 0 };
      let removed = 0;
      if (body.mode === 'replace' && body.weekdays.length) {
        const del = await tx
          .delete(duties)
          .where(and(eq(duties.schoolId, schoolId), eq(duties.month, body.month), inArray(duties.weekday, body.weekdays)))
          .returning({ id: duties.id });
        removed = del.length;
      }
      const existing = await tx
        .select({ id: duties.id, weekday: duties.weekday, area: duties.area, teacherId: duties.teacherId, sortOrder: duties.sortOrder })
        .from(duties)
        .where(and(eq(duties.schoolId, schoolId), eq(duties.month, body.month)));
      const keys = new Map(existing.map((d) => [dutyKey(d.weekday, d.area, d.teacherId), d]));
      // Aynı yerin farklı yazımları ("bahçe" / "Bahçe") tek yazıma indirgenir
      const spelling = new Map(existing.map((d) => [normalizeName(d.area), d.area]));
      // Sıra, her günün Excel'deki satır sırasıdır (S.No): günler farklı yer sırası taşıyabilir
      // (ör. bir gün "Ana Bina Kat 1-2" tek satır). Panelde, mobilde ve panoda aynı sırayla görünür.
      const dayPosition = new Map<number, number>();

      const inserts: (typeof duties.$inferInsert)[] = [];
      let skipped = 0;
      let unchanged = 0;
      for (const r of body.rows) {
        const teacher = roster.find(r.teacherName);
        if (!teacher) {
          skipped++;
          continue;
        }
        const areaKey = normalizeName(r.area);
        if (!spelling.has(areaKey)) spelling.set(areaKey, tidyName(r.area));
        const sortOrder = dayPosition.get(r.weekday) ?? 0;
        dayPosition.set(r.weekday, sortOrder + 1);
        const area = spelling.get(areaKey)!;
        const key = dutyKey(r.weekday, area, teacher.id);
        const same = keys.get(key);
        if (same) {
          // Kayıt zaten var: yalnızca sırası dosyadakine getirilir
          if (same.id && same.sortOrder !== sortOrder) await tx.update(duties).set({ sortOrder }).where(eq(duties.id, same.id));
          unchanged++;
          continue;
        }
        keys.set(key, { id: '', weekday: r.weekday, area, teacherId: teacher.id, sortOrder });
        inserts.push({ schoolId, month: body.month, weekday: r.weekday, area, teacherId: teacher.id, sortOrder });
      }
      if (inserts.length) await tx.insert(duties).values(inserts);

      // Müdür yardımcıları yalnızca seçilen ayın tarihlerine yazılır; "değiştir"de o ayın dosyada olmayan tarihleri silinir
      const supervisorsInMonth = body.supervisors.filter((x) => x.date.startsWith(body.month));
      let supervisors = 0;
      if (body.mode === 'replace' && supervisorsInMonth.length) {
        const [from, to] = monthRange(body.month);
        await tx
          .delete(dutySupervisors)
          .where(
            and(
              eq(dutySupervisors.schoolId, schoolId),
              gte(dutySupervisors.date, from),
              lte(dutySupervisors.date, to),
              notInArray(dutySupervisors.date, supervisorsInMonth.map((x) => x.date)),
            ),
          );
      }
      if (supervisorsInMonth.length) {
        const byDate = new Map(supervisorsInMonth.map((x) => [x.date, spell(x.name)]));
        const written = await tx
          .insert(dutySupervisors)
          .values([...byDate].map(([date, name]) => ({ schoolId, date, name })))
          .onConflictDoUpdate({
            target: [dutySupervisors.schoolId, dutySupervisors.date],
            set: { name: sql`excluded.name`, updatedAt: new Date() },
          })
          .returning({ id: dutySupervisors.id });
        supervisors = written.length;
      }
      const holidays = await saveHolidays(tx, schoolId, body.holidays);
      return { created: inserts.length, removed, unchanged, skipped, supervisors, holidays, teachersAdded };
    });

    await audit(
      req,
      'update',
      'Nöbet',
      null,
      `Excel'den ${body.month} nöbet çizelgesi (${body.mode === 'replace' ? 'değiştir' : 'ekle'}): ${result.created} eklendi, ${result.removed} kaldırıldı${result.teachersAdded ? `, kadroya ${result.teachersAdded} öğretmen eklendi` : ''}`,
    );
    bus.contentChanged(schoolId);
    return result;
  });

  /**
   * Geçerli nöbet ayı: bu ayın listesi yoksa önceki son ay (panodaki ve nöbetteki kuralla aynı). Nöbet yerlerinin
   * adı bu aydan başlayarak değişir; geçmiş aylar kayıt olarak kalır.
   */
  async function currentDutyMonth(schoolId: string, tz: string) {
    const month = zonedParts(new Date(), tz).isoDate.slice(0, 7);
    const rows = await db.selectDistinct({ month: duties.month }).from(duties).where(eq(duties.schoolId, schoolId));
    const months = rows.map((r) => r.month).sort();
    return months.filter((m) => m <= month).pop() ?? months[0] ?? month;
  }

  /** Nöbet yerleri: geçerli aydan başlayarak, kaç nöbette geçtiğiyle (ad değiştirme penceresi) */
  app.get(`${base}/areas`, read, async (req) => {
    const schoolId = req.ctx.schoolId;
    const from = await currentDutyMonth(schoolId, req.ctx.school.timezone);
    const rows = await db.select({ area: duties.area }).from(duties).where(and(eq(duties.schoolId, schoolId), gte(duties.month, from)));
    const byKey = new Map<string, { name: string; count: number }>();
    for (const r of rows) {
      const name = r.area.trim().replace(/\s+/g, ' ');
      if (!name) continue;
      const cur = byKey.get(areaKey(name)) ?? { name, count: 0 };
      cur.count++;
      byKey.set(areaKey(name), cur);
    }
    return { from, areas: [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true })) };
  });

  /**
   * Nöbet yerinin adını değiştirir (geçerli ay ve sonrası). Aynı adı taşıyan sınıf tahtalarının katı, kat planındaki
   * alan ve "bina dışı" listesi de yeni adı alır; yoksa o kattaki nöbetçi tahtaları açamaz. Yeni ad başka bir yerin
   * adıysa iki yer birleşir ve var olan yazım korunur.
   */
  app.post(`${base}/areas/rename`, write, async (req) => {
    const body = parse(z.object({ from: z.string().trim().min(1).max(60), to: z.string().trim().min(1).max(60) }), req.body);
    const schoolId = req.ctx.schoolId;
    const to = body.to.replace(/\s+/g, ' ');
    const fromMonth = await currentDutyMonth(schoolId, req.ctx.school.timezone);
    const rows = await db.select({ id: duties.id, area: duties.area }).from(duties).where(and(eq(duties.schoolId, schoolId), gte(duties.month, fromMonth)));
    const hit = rows.filter((r) => areaKey(r.area) === areaKey(body.from));
    if (!hit.length) throw badRequest('Bu adda bir nöbet yeri bulunamadı.');
    const same = areaKey(to) === areaKey(body.from);
    // Birleşmede var olan yerin yazımı korunur
    const other = same ? undefined : rows.find((r) => areaKey(r.area) === areaKey(to))?.area.trim().replace(/\s+/g, ' ');
    const name = other ?? to;
    const school = req.ctx.school as typeof schools.$inferSelect;
    const result = await db.transaction(async (tx) => {
      await tx.update(duties).set({ area: name }).where(inArray(duties.id, hit.map((r) => r.id)));
      // Sınıf tahtalarının katı
      const classBoards = await tx.select({ id: boards.id, floor: boards.floor, plan: boards.plan }).from(boards).where(and(eq(boards.schoolId, schoolId), eq(boards.kind, 'class')));
      const onFloor = classBoards.filter((b) => b.floor && areaKey(b.floor) === areaKey(body.from));
      // Kat planı: eski adlı alan yeni adı alır; birleşmede tahtalar var olan alana taşınır, çizimi olmayan eski alan silinir
      const planAreas = await tx.select({ id: boardPlanAreas.id, name: boardPlanAreas.name, items: boardPlanAreas.items, imageUrl: boardPlanAreas.imageUrl }).from(boardPlanAreas).where(eq(boardPlanAreas.schoolId, schoolId));
      const fromAreas = planAreas.filter((a) => areaKey(a.name) === areaKey(body.from));
      const target = same ? undefined : planAreas.find((a) => areaKey(a.name) === areaKey(to));
      for (const b of onFloor) {
        const moved = target && b.plan && fromAreas.some((a) => a.id === b.plan!.areaId) ? { ...b.plan, areaId: target.id } : b.plan;
        await tx.update(boards).set({ floor: name, plan: moved }).where(eq(boards.id, b.id));
      }
      for (const a of fromAreas) {
        if (target) {
          if (!a.items.length && !a.imageUrl) {
            await tx
              .update(boards)
              .set({ plan: sql`jsonb_set(${boards.plan}, '{areaId}', to_jsonb(${target.id}::text))` })
              .where(and(eq(boards.schoolId, schoolId), sql`${boards.plan}->>'areaId' = ${a.id}`));
            await tx.delete(boardPlanAreas).where(eq(boardPlanAreas.id, a.id));
          } else await tx.update(boardPlanAreas).set({ name }).where(eq(boardPlanAreas.id, a.id));
        } else await tx.update(boardPlanAreas).set({ name }).where(eq(boardPlanAreas.id, a.id));
      }
      // Bina dışı yerler (kat listesinde görünmeyenler)
      const outdoor = school.settings?.boardOutdoorAreas ?? [];
      if (outdoor.some((a) => areaKey(a) === areaKey(body.from))) {
        const next = [...new Map(outdoor.map((a) => (areaKey(a) === areaKey(body.from) ? name : a)).map((a) => [areaKey(a), a])).values()];
        await tx.update(schools).set({ settings: { ...school.settings, boardOutdoorAreas: next } }).where(eq(schools.id, schoolId));
      }
      return { boards: onFloor.length };
    });
    await audit(req, 'update', 'Nöbet yeri', null, `${body.from} → ${name}`);
    bus.contentChanged(schoolId);
    return { duties: hit.length, boards: result.boards, name, merged: Boolean(other), from: fromMonth };
  });

  /**
   * Nöbet yerini siler: geçerli ay ve sonrasındaki nöbetleriyle birlikte. Geçmiş aylar kayıt olarak kalır; aynı adlı
   * kattaki sınıf tahtaları ve kat planı değişmez. `count` panelde onaylanan sayıdır: bu arada değişmişse silinmez.
   */
  app.post(`${base}/areas/remove`, write, async (req) => {
    const body = parse(z.object({ name: z.string().trim().min(1).max(60), count: z.number().int().min(1) }), req.body);
    const schoolId = req.ctx.schoolId;
    const from = await currentDutyMonth(schoolId, req.ctx.school.timezone);
    const removed = await db.transaction(async (tx) => {
      const rows = await tx.select({ id: duties.id, area: duties.area }).from(duties).where(and(eq(duties.schoolId, schoolId), gte(duties.month, from)));
      const hit = rows.filter((r) => areaKey(r.area) === areaKey(body.name));
      if (!hit.length) throw badRequest('Bu adda bir nöbet yeri bulunamadı.');
      if (hit.length !== body.count) throw conflict('Bu yerin nöbetleri bu arada değişti. Listeyi yenileyip tekrar deneyin.');
      await tx.delete(duties).where(inArray(duties.id, hit.map((r) => r.id)));
      return hit.length;
    });
    await audit(req, 'delete', 'Nöbet yeri', null, `${body.name}: ${from} ve sonrası (${removed} nöbet)`);
    bus.contentChanged(schoolId);
    return { removed };
  });

  /** Bir ayın nöbet listesini başka aydan kopyalar (yeni ay için hazır başlangıç) */
  app.post(`${base}/copy`, write, async (req) => {
    const body = parse(z.object({ from: monthSchema, to: monthSchema }), req.body);
    const schoolId = req.ctx.schoolId;
    const source = await db.select().from(duties).where(and(eq(duties.schoolId, schoolId), eq(duties.month, body.from)));
    const copied = await db.transaction(async (tx) => {
      await tx.delete(duties).where(and(eq(duties.schoolId, schoolId), eq(duties.month, body.to)));
      if (!source.length) return 0;
      await tx.insert(duties).values(
        source.map((d) => ({ schoolId, month: body.to, weekday: d.weekday, area: d.area, teacherId: d.teacherId, sortOrder: d.sortOrder })),
      );
      return source.length;
    });
    await audit(req, 'update', 'Nöbet', null, `${body.from} nöbet çizelgesi ${body.to} ayına kopyalandı (${copied})`);
    bus.contentChanged(schoolId);
    return { copied };
  });

  /** Bir ayın tüm nöbetlerini siler */
  app.post(`${base}/clear`, write, async (req) => {
    const { month } = parse(clearMonthSchema, req.body);
    const schoolId = req.ctx.schoolId;
    const del = await db.delete(duties).where(and(eq(duties.schoolId, schoolId), eq(duties.month, month))).returning({ id: duties.id });
    await audit(req, 'delete', 'Nöbet', null, `${month} nöbet çizelgesi temizlendi (${del.length})`);
    bus.contentChanged(schoolId);
    return { removed: del.length };
  });

  /** Bir ayın tüm nöbetçi müdür yardımcısı kayıtlarını siler */
  app.post('/api/schools/:schoolId/duty-supervisors/clear', write, async (req) => {
    const { month } = parse(clearMonthSchema, req.body);
    const schoolId = req.ctx.schoolId;
    const [from, to] = monthRange(month);
    const del = await db
      .delete(dutySupervisors)
      .where(and(eq(dutySupervisors.schoolId, schoolId), gte(dutySupervisors.date, from), lte(dutySupervisors.date, to)))
      .returning({ id: dutySupervisors.id });
    await audit(req, 'delete', 'Nöbetçi müdür yardımcısı', null, `${month} temizlendi (${del.length})`);
    bus.contentChanged(schoolId);
    return { removed: del.length };
  });

  async function workbook(req: { ctx: { schoolId: string; school: { name: string; timezone: string; settings?: { schoolType?: string } | null } }; query: unknown }, withData: boolean) {
    const { schoolId, school } = req.ctx;
    const { month: q } = req.query as { month?: string };
    if (q && !MONTH_RE.test(q)) throw badRequest('Ay YYYY-AA biçiminde olmalı.');
    const month = q ?? zonedParts(new Date(), school.timezone).isoDate.slice(0, 7);
    // Nöbet yerleri o ayın, yoksa en yakın ayın çizelgesinden gelir
    const areaMonth = (await nearestMonth(schoolId, month)) ?? month;
    const [roster, rows, areaRows, calendar] = await Promise.all([
      loadRoster(db, schoolId),
      currentDuties(schoolId, month),
      currentDuties(schoolId, areaMonth),
      sheetCalendar(db, schoolId, month, withData),
    ]);
    const days = new Map<number, { area: string; teacherName: string }[]>();
    if (withData) for (const r of rows) days.set(r.weekday, [...(days.get(r.weekday) ?? []), { area: r.area, teacherName: r.teacherName }]);
    return buildDutiesWorkbook({
      schoolName: schoolFullName(school.name, school.settings?.schoolType),
      teachers: roster.rows.filter((t) => t.isActive).map((t) => t.fullName).sort(trCompare),
      areas: areaOrder(rows.length ? rows : areaRows),
      // Okul nöbet çizelgesi hafta içi günlerinden oluşur
      weekdays: [1, 2, 3, 4, 5],
      year: Number(month.slice(0, 4)),
      month: Number(month.slice(5, 7)),
      days,
      ...calendar,
    });
  }

  app.get(`${base}/template`, read, async (req, reply) =>
    sendXlsx(reply, await workbook(req, false), 'nobet-cizelgesi-sablonu.xlsx'),
  );

  app.get(`${base}/export`, read, async (req, reply) =>
    sendXlsx(reply, await workbook(req, true), exportFileName('nobet-cizelgesi', req.ctx.school.name)),
  );
}
