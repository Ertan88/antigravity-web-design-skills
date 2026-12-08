import { academicHolidays, academicYearOf, addIsoDays, bridgeDays, canonicalHolidayName, holidayFullName, isHalfDayHoliday, officialHolidays, tidyName, zonedParts } from '@okulpano/shared';
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { audit, schoolGuard, UUID_RE } from '../context.ts';
import type { DB } from '../db/client.ts';
import { academicCalendars, lessonCovers, schoolHolidays, schools, transportDuties } from '../db/schema.ts';
import { badRequest, notFound, parse } from '../lib/errors.ts';
import { schoolMembers, sendDataToUsers, tell } from '../lib/push.ts';
import { MONTH_RE, monthRange } from '../lib/months.ts';

type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];

/**
 * Tatilleri kaydeder; aynı tarihte kayıt varsa adı güncellenir. `manual`: idare elle ekledi (Excel'den tanınan değil).
 * Elle eklenmiş bir gün sonradan Excel'de de geçerse elle eklenmiş kalır.
 */
export async function saveHolidays(tx: DB | Tx, schoolId: string, list: { date: string; name: string }[], manual = false): Promise<number> {
  if (!list.length) return 0;
  // Excel'deki yazım ("CUMHURIYET BAYRAMI") o günün resmî tatiliyse resmî adıyla saklanır
  const byDate = new Map(list.map((h) => [h.date, canonicalHolidayName(h.date, tidyName(h.name))]));
  const rows = await tx
    .insert(schoolHolidays)
    .values([...byDate].map(([date, name]) => ({ schoolId, date, name, manual })))
    .onConflictDoUpdate({
      target: [schoolHolidays.schoolId, schoolHolidays.date],
      set: { name: sql`excluded.name`, manual: sql`${schoolHolidays.manual} or excluded.manual` },
    })
    .returning({ id: schoolHolidays.id });
  return rows.length;
}

/** MEB takvimindeki tatil günleri (okul "MEB çalışma takvimini uygula" ayarını kapattıysa boş) */
async function mebHolidaysInRange(db: DB, schoolId: string, from: string, to: string) {
  const [school] = await db.select({ settings: schools.settings }).from(schools).where(eq(schools.id, schoolId));
  if (school?.settings?.followMebCalendar === false) return [];
  const years = await db
    .select()
    .from(academicCalendars)
    .where(and(gte(academicCalendars.startYear, academicYearOf(from) - 1), lte(academicCalendars.startYear, academicYearOf(to))))
    .orderBy(asc(academicCalendars.startYear));
  return years.flatMap((y) => academicHolidays(y.data, y.startYear).filter((h) => h.date >= from && h.date <= to));
}

/**
 * Aralığa düşen ders dönemleri (MEB çalışma takviminde derslerin başladığı ve bittiği gün). Ders başlangıcından
 * önceki ve bitişinden sonraki günler (seminer, yaz tatili) ders günü değildir. Okul MEB takvimini uygulamıyorsa ya
 * da takvim girilmemişse null: dönem bilinmez, bütün günler ders günü sayılır.
 */
export async function lessonTermsInRange(db: DB, schoolId: string, from: string, to: string): Promise<{ start: string; end: string }[] | null> {
  const [school] = await db.select({ settings: schools.settings }).from(schools).where(eq(schools.id, schoolId));
  if (school?.settings?.followMebCalendar === false) return null;
  const years = await db
    .select()
    .from(academicCalendars)
    .where(and(gte(academicCalendars.startYear, academicYearOf(from) - 1), lte(academicCalendars.startYear, academicYearOf(to))));
  const terms = years.map((y) => ({ start: y.data.lessonsStart, end: y.data.lessonsEnd })).filter((t) => t.end >= from && t.start <= to);
  // Aralığa dokunan eğitim yılının takvimi yoksa dönem bilinmez
  for (let y = academicYearOf(from); y <= academicYearOf(to); y++) if (!years.some((r) => r.startYear === y)) return null;
  return terms;
}

/** Ay içindeki tatiller: resmi / dini tatiller + MEB çalışma takvimi + okulun eklediği (Excel'den ya da elle) */
export async function holidaysInRange(db: DB, schoolId: string, from: string, to: string) {
  const own = await db
    .select({ id: schoolHolidays.id, date: schoolHolidays.date, name: schoolHolidays.name, manual: schoolHolidays.manual })
    .from(schoolHolidays)
    .where(and(eq(schoolHolidays.schoolId, schoolId), gte(schoolHolidays.date, from), lte(schoolHolidays.date, to)))
    .orderBy(asc(schoolHolidays.date));
  // manual: idarenin elle eklediği tatil (yalnızca bu düzenlenir, silinir ve "Okul" etiketiyle görünür)
  const out = new Map<string, { id: string | null; date: string; name: string; source: 'official' | 'meb' | 'school'; manual: boolean }>();
  // MEB çalışma takvimi: ara tatiller, yarıyıl ve yaz tatili (okul kapatmadıysa)
  for (const h of await mebHolidaysInRange(db, schoolId, from, to)) out.set(h.date, { id: null, date: h.date, name: h.name, source: 'meb', manual: false });
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    for (const [date, name] of officialHolidays(y)) {
      if (date < from || date > to) continue;
      // Arife (yarım gün) ara tatile düşerse gün zaten tatil: tam gün kalır
      if (out.get(date)?.source === 'meb' && name.endsWith('Arifesi')) continue;
      out.set(date, { id: null, date, name, source: 'official', manual: false });
    }
  }
  // Okulun yazdığı ad öncelikli (ör. "29 Ekim Cumhuriyet Bayramı Töreni")
  for (const h of own) out.set(h.date, { ...h, source: 'school' });
  // Sabit tarihli millî bayramlar tam adıyla gider ("29 Ekim Cumhuriyet Bayramı"): pano, panel ve mobil aynı adı gösterir
  return [...out.values()].map((h) => ({ ...h, name: holidayFullName(h.date, h.name) })).sort((a, b) => a.date.localeCompare(b.date));
}

/** Arife resmî kaynaktan geliyorsa yarım gündür; okul aynı güne kendi tatilini eklediyse tam gün sayılır */
const isHalf = (h: { source: 'official' | 'meb' | 'school'; name: string }) => h.source === 'official' && isHalfDayHoliday(h.name);

export async function upcomingHolidays(db: DB, schoolId: string, from: string, days: number) {
  const to = addIsoDays(from, days);
  // Köprü hesabı için aralığın biraz öncesi ve sonrası da gerekir
  const all = await holidaysInRange(db, schoolId, addIsoDays(from, -7), addIsoDays(to, 7));
  const full = all.filter((h) => !isHalf(h));
  const inRange = (d: string) => d >= from && d <= to;
  return {
    holidays: full.filter((h) => inRange(h.date)),
    halfDays: all.filter((h) => isHalf(h) && inRange(h.date)).map((h) => ({ date: h.date, name: h.name })),
    bridges: bridgeDays(from, to, full),
  };
}

export async function holidayRoutes(app: FastifyInstance) {
  const { db, bus } = app.deps;
  const base = '/api/schools/:schoolId/holidays';
  const read = { preHandler: [app.authenticate, schoolGuard()] };
  const write = { preHandler: [app.authenticate, schoolGuard('duties.manage')] };

  app.get(base, read, async (req) => {
    const { month } = req.query as { month?: string };
    if (!month || !MONTH_RE.test(month)) throw badRequest('Ay YYYY-AA biçiminde olmalı.');
    const [from, to] = monthRange(month);
    return holidaysInRange(db, req.ctx.schoolId, from, to);
  });

  /**
   * Yaklaşan tatiller (bugünden itibaren): tam gün tatiller, arifeler (yarım gün) ve olası köprü günleri.
   * Köprü günü kendiliğinden tatil sayılmaz; idari izin ilan edilirse okul "tatil olarak işaretle" der.
   */
  app.get(`${base}/upcoming`, read, async (req) => {
    const today = zonedParts(new Date(), req.ctx.school.timezone).isoDate;
    // Zil Saatleri'ndeki hafta şeridi için başlangıç (bu haftanın pazartesisi) ve gün sayısı verilebilir
    const q = parse(z.object({ from: z.iso.date().optional(), days: z.coerce.number().int().min(1).max(400).default(150) }), req.query ?? {});
    return upcomingHolidays(db, req.ctx.schoolId, q.from ?? today, q.days);
  });

  /** Seçilen günlere girilmiş taşımalı nöbet ve ders görevlendirmesi kayıtları (tatil olursa istatistiğe sayılmaz) */
  app.get(`${base}/impact`, write, async (req) => {
    const q = parse(z.object({ from: z.iso.date(), to: z.iso.date() }), req.query ?? {});
    const range = (t: typeof transportDuties | typeof lessonCovers) =>
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(t)
        .where(and(eq(t.schoolId, req.ctx.schoolId), gte(t.date, q.from), lte(t.date, q.to)));
    const [[transport], [covers]] = await Promise.all([range(transportDuties), range(lessonCovers)]);
    return { transport: transport?.n ?? 0, covers: covers?.n ?? 0 };
  });

  const input = z.object({ date: z.iso.date(), end: z.iso.date().optional(), name: z.string().trim().min(2).max(120), notify: z.boolean().optional() });

  /**
   * Tatili kaydeder. Düzenlemede `replace`: eski tatilin günleri (okulun kayıtları) silinir, yeni aralık yazılır.
   * Bildirim yalnızca bugün ve sonrası için gider; düzenlemede tatilden çıkan ileri günler "okul açık" diye bildirilir.
   */
  async function saveRange(req: FastifyRequest, body: z.infer<typeof input>, replace: string[] = []) {
    const end = body.end ?? body.date;
    if (end < body.date) throw badRequest('Bitiş tarihi başlangıçtan önce olamaz.');
    const dates: string[] = [];
    for (let d = body.date; d <= end; d = addIsoDays(d, 1)) dates.push(d);
    if (dates.length > 31) throw badRequest('Tek seferde en çok 31 gün eklenebilir.');
    const schoolId = req.ctx.schoolId;
    const removed = await db.transaction(async (tx) => {
      const old = replace.length
        ? await tx
            .delete(schoolHolidays)
            .where(and(eq(schoolHolidays.schoolId, schoolId), eq(schoolHolidays.manual, true), inArray(schoolHolidays.id, replace)))
            .returning({ date: schoolHolidays.date, name: schoolHolidays.name })
        : [];
      if (replace.length && old.length !== replace.length) throw notFound();
      await saveHolidays(tx, schoolId, dates.map((date) => ({ date, name: body.name })), true);
      return old;
    });
    const span = `${body.date}${end !== body.date ? ` – ${end}` : ''} · ${body.name}`;
    await audit(req, replace.length ? 'update' : 'create', 'Tatil', null, replace.length ? `${removed.map((r) => r.date).sort().join(', ')} → ${span}` : span);
    bus.contentChanged(schoolId);
    const today = zonedParts(new Date(), req.ctx.school.timezone).isoDate;
    const ahead = dates.filter((d) => d >= today);
    const reopened = removed.map((r) => r.date).filter((d) => d >= today && !dates.includes(d)).sort();
    let notified = 0;
    if (body.notify && (ahead.length || reopened.length)) {
      const to = (await schoolMembers(app.deps, schoolId)).filter((id) => id !== req.ctx.userId);
      notified = to.length;
      await tell(app.deps, schoolId, to, {
        kind: 'school-holiday',
        title: replace.length ? `${body.name} güncellendi` : body.name,
        body: [ahead.length ? holidayMessage(ahead[0]!, ahead[ahead.length - 1]!) : '', reopened.length ? reopenMessage(reopened) : ''].filter(Boolean).join(' '),
        to: '/tatil-takvimi',
        url: '/tatiller',
      });
      // Uygulamayı açmayan öğretmen: telefondaki arka plan görevi bu günlerin nöbet hatırlatmalarını ve alarmlarını siler
      if (ahead.length) sendDataToUsers(app.deps, to, { type: 'school-holiday', dates: ahead.join(',') });
    }
    return { date: body.date, end, name: body.name, days: dates.length, notified };
  }

  /**
   * Okulun tatili: tek gün ya da aralık (ör. kar tatili, idari izin). Geçmiş gün de işlenebilir (kayıt ve istatistik
   * için). `notify`: okul üyelerine bildirim gider; yalnızca bugün ve sonrası için (geçmiş gün bildirilmez).
   */
  app.post(base, write, async (req, reply) => reply.status(201).send(await saveRange(req, parse(input, req.body))));

  /** Tatili düzenle: `replace` eski tatilin kayıtları (tarih aralığı ve ad değişebilir) */
  app.put(base, write, async (req) => {
    const body = parse(input.extend({ replace: z.array(z.string().regex(UUID_RE)).min(1).max(31) }), req.body);
    return saveRange(req, body, body.replace);
  });

  app.delete(`${base}/:id`, write, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    const [row] = await db
      .delete(schoolHolidays)
      // Excel'den ya da çalışma takviminden gelen tatil silinmez; yalnızca idarenin elle eklediği
      .where(and(eq(schoolHolidays.id, id), eq(schoolHolidays.schoolId, req.ctx.schoolId), eq(schoolHolidays.manual, true)))
      .returning();
    if (!row) throw notFound();
    await audit(req, 'delete', 'Tatil', id, `${row.date} · ${row.name}`);
    bus.contentChanged(req.ctx.schoolId);
    return reply.status(204).send();
  });
}

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const dayText = (iso: string) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${DAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()]}`;

/** Düzenlemede tatilden çıkan günler: "9 Aralık Çarşamba günü okul açıktır; ders ve nöbet vardır." */
export function reopenMessage(dates: readonly string[]): string {
  if (dates.length === 1) return `${dayText(dates[0]!)} günü okul açıktır; ders ve nöbet vardır.`;
  return `${dates.map(dayText).join(', ')} günleri okul açıktır; ders ve nöbet vardır.`;
}

/** "8 Aralık Salı günü okul tatildir. Ders ve nöbet yoktur." · aralıkta "8 Aralık Salı – 9 Aralık Çarşamba tarihlerinde …" */
export function holidayMessage(from: string, to: string): string {
  if (from === to) return `${dayText(from)} günü okul tatildir. Ders ve nöbet yoktur.`;
  return `${dayText(from)} – ${dayText(to)} tarihlerinde okul tatildir. Bu günlerde ders ve nöbet yoktur.`;
}
