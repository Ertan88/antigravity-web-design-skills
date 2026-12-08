import {
  internHalfText,
  internKey,
  internMarksSchema,
  addIsoDays,
  type InternHalf,
  type InternMark,
  type InternStored,
  internFillSchema,
  internSendSchema,
  INTERN_ABSENCES,
} from '@okulpano/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { audit } from '../../context.ts';
import { internshipMarks, memberships } from '../../db/schema.ts';
import { badRequest, forbidden, parse } from '../../lib/errors.ts';
import {
  settingsOf,
  today,
  dateText,
  scope,
  internStudents,
  schoolWeekdays,
  classCells,
  marksInRange,
  isAbsence,
  monthDays,
  userName,
  INTERN_HALVES_LIST,
  pendingRows,
  sendInternshipNotice,
} from './common.ts';
import type { Ctx } from './context.ts';

export function marksRoutes(app: FastifyInstance, ctx: Ctx) {
  const { deps, db, base, member } = ctx;

  /**
   * İşaretleri kaydet. 'X' işletmede, '-' işareti kaldırır. 'T' işletmeye giden bütün öğrencilere, 'K' öğrencinin işletmesindeki bütün
   * öğrencilere uygulanır (kaldırınca da aynı kapsamdan kalkar). D ve R koordinatör müdür yardımcısına bildirilir.
   */
  app.post(`${base}/marks`, member, async (req) => {
    const s = await scope(deps, req);
    const { date, until, items } = parse(internMarksSchema, req.body);
    const last = until && until > date ? until : date;
    const dates: string[] = [];
    for (let d = date; d <= last; d = addIsoDays(d, 1)) dates.push(d);
    if (dates.length > 31) throw badRequest('En çok 31 günlük aralık girilebilir.');
    const now = today(req);
    if (last > now && items.some((i) => i.code === 'D')) throw badRequest('İleri tarihe özürsüz devamsızlık (D) girilemez; izin (İ), rapor (R), sevk (H), tatil (T) ya da işletme kapalı (K) girilebilir.');
    if (last > now && items.some((i) => i.code === 'X')) throw badRequest('İleri tarih "İşletmede" işaretlenemez; gün gelince kontrol edip işaretleyin.');
    const single = dates.length === 1;
    const list = await internStudents(deps, req.ctx.schoolId);
    const byId = new Map(list.map((x) => [x.id, x]));
    for (const it of items) {
      const st = byId.get(it.studentId);
      if (!st) throw badRequest('Öğrenci işletmeye bağlı değil.');
      if (!s.canEdit(st.businessId)) throw forbidden(`${st.fullName} sizin koordinatör olduğunuz bir işletmede değil.`);
    }
    const months = [...new Set(dates.map((d) => d.slice(0, 7)))];
    const [monthList, weekdays, before] = await Promise.all([
      Promise.all(months.map((m) => monthDays(deps, req.ctx.schoolId, m))),
      schoolWeekdays(deps, req.ctx.schoolId, [...new Set(list.map((x) => x.classId).filter((x): x is string => Boolean(x)))]),
      marksInRange(deps, req.ctx.schoolId, date, last),
    ]);
    const dayOf = new Map(monthList.flat().map((d) => [d.date, d]));

    // Değişiklikler: öğrenci, gün, bölüm, yeni kod (null: kaldır)
    const changed: { studentId: string; date: string; half: InternHalf; code: InternStored | null }[] = [];
    for (const dt of dates) {
      const day = dayOf.get(dt)!;
      const prev = (studentId: string, half: InternHalf) => before.get(studentId)?.get(internKey(dt, half)) ?? null;
      /** İşletme günü mü (okul günü, hafta sonu ve takvim tatili değil) */
      const workHalf = (studentId: string, half: InternHalf) => {
        const st = byId.get(studentId)!;
        const [c] = classCells(req, [day], st.classId, weekdays, new Map(), '9999-12-31');
        return c![half === 'am' ? 0 : 1] === '?';
      };
      const next = new Map<string, InternStored | null>();
      const set = (studentId: string, half: InternHalf, code: InternStored | null) => {
        if (workHalf(studentId, half)) next.set(`${studentId}|${half}`, code);
      };
      for (const it of items) {
        const st = byId.get(it.studentId)!;
        if (!workHalf(st.id, it.half)) {
          // Aralıkta okul günleri ve tatiller atlanır; tek günde uyarılır
          if (single) throw badRequest(`${dateText(dt)} ${internHalfText([it.half])} okul günü ya da tatil; işaretlenemez.`);
          continue;
        }
        const old = prev(st.id, it.half);
        if (it.code === 'T') {
          for (const x of list) set(x.id, it.half, 'T');
        } else if (it.code === 'K') {
          for (const x of list) if (x.businessId === st.businessId) set(x.id, it.half, 'K');
        } else if (it.code === '-' && old === 'T') {
          for (const x of list) if (prev(x.id, it.half) === 'T') set(x.id, it.half, null);
        } else if (it.code === '-' && old === 'K') {
          for (const x of list) if (x.businessId === st.businessId && prev(x.id, it.half) === 'K') set(x.id, it.half, null);
        } else {
          set(st.id, it.half, it.code === '-' ? null : it.code);
        }
      }
      // Öğrencinin kendi satırındaki seçim, toplu (T, K) uygulamadan sonra gelir
      for (const it of items) if (INTERN_ABSENCES.includes(it.code as InternMark)) set(it.studentId, it.half, it.code as InternMark);
      for (const [k, code] of next) {
        const [studentId, half] = k.split('|') as [string, InternHalf];
        if (prev(studentId, half) !== code) changed.push({ studentId, date: dt, half, code });
      }
    }
    if (!changed.length) {
      if (!single) throw badRequest('Seçilen günlerde işaretlenecek işletme günü yok (okul günü ya da tatil).');
      return { changed: 0 };
    }
    const name = await userName(deps, req.ctx.userId);
    await db.transaction(async (tx) => {
      for (const c of changed) {
        await tx
          .delete(internshipMarks)
          .where(and(eq(internshipMarks.studentId, c.studentId), eq(internshipMarks.date, c.date), eq(internshipMarks.half, c.half)));
        if (c.code) await tx.insert(internshipMarks).values({ schoolId: req.ctx.schoolId, studentId: c.studentId, date: c.date, half: c.half, code: c.code, userId: req.ctx.userId, userName: name });
      }
    });

    await audit(req, 'update', 'İşletmede devam', null, `${dateText(date)}${single ? '' : ` – ${dateText(last)}`}: ${changed.length} işaret`);
    // Devamsızlıklar hemen bildirilmez: koordinatör "Gönder" deyince gider (bkz. /send)
    const pending = changed.filter((c) => c.code && isAbsence(c.code)).length;
    return { changed: changed.length, pending };
  });

  /** Toplu "İşletmede": aralıktaki işaretsiz (?) işletme günleri X olur; var olan işaretlere dokunulmaz */
  app.post(`${base}/marks/fill`, member, async (req) => {
    const s = await scope(deps, req);
    const { from, until, businessId } = parse(internFillSchema, req.body);
    const now = today(req);
    const last = until < now ? until : now;
    if (from > last) throw badRequest('İleri tarih "İşletmede" işaretlenemez.');
    const dates: string[] = [];
    for (let d = from; d <= last; d = addIsoDays(d, 1)) dates.push(d);
    if (dates.length > 62) throw badRequest('En çok iki aylık aralık seçilebilir.');
    const list = (await internStudents(deps, req.ctx.schoolId)).filter((st) => s.canEdit(st.businessId) && (!businessId || st.businessId === businessId));
    if (!list.length) throw badRequest('İşaretlenecek öğrenci yok.');
    const months = [...new Set(dates.map((d) => d.slice(0, 7)))];
    const [monthList, weekdays, before] = await Promise.all([
      Promise.all(months.map((m) => monthDays(deps, req.ctx.schoolId, m))),
      schoolWeekdays(deps, req.ctx.schoolId, [...new Set(list.map((x) => x.classId).filter((x): x is string => Boolean(x)))]),
      marksInRange(deps, req.ctx.schoolId, from, last),
    ]);
    const days = monthList.flat().filter((d) => d.date >= from && d.date <= last);
    const rows: (typeof internshipMarks.$inferInsert)[] = [];
    const name = await userName(deps, req.ctx.userId);
    for (const st of list) {
      const cells = classCells(req, days, st.classId, weekdays, before.get(st.id) ?? new Map(), now);
      days.forEach((d, i) =>
        INTERN_HALVES_LIST.forEach((half, hi) => {
          if (cells[i]![hi] === '?') rows.push({ schoolId: req.ctx.schoolId, studentId: st.id, date: d.date, half, code: 'X', userId: req.ctx.userId, userName: name });
        }),
      );
    }
    if (rows.length) {
      await db.transaction(async (tx) => {
        for (let i = 0; i < rows.length; i += 500) await tx.insert(internshipMarks).values(rows.slice(i, i + 500)).onConflictDoNothing();
      });
      await audit(req, 'update', 'İşletmede devam', null, `${dateText(from)} – ${dateText(last)}: ${rows.length} bölüm işletmede işaretlendi`);
    }
    return { changed: rows.length };
  });

  /** Gönderilmemiş devamsızlıklar (koordinatörün düzenleyebildiği öğrencilerde) */
  app.get(`${base}/pending`, member, async (req) => {
    const s = await scope(deps, req);
    const rows = await pendingRows(deps, req.ctx.schoolId);
    return rows
      .filter((r) => s.canEdit(r.businessId))
      .map((r) => ({ id: r.id, studentId: r.studentId, fullName: r.fullName, className: r.className, businessName: r.businessName, date: r.date, half: r.half, code: r.code, userName: r.userName }));
  });

  /** Seçilen devamsızlıkları koordinatör müdür yardımcısına gönder (bildirim kutusu ve anlık bildirim) */
  app.post(`${base}/send`, member, async (req) => {
    const s = await scope(deps, req);
    const { ids, note } = parse(internSendSchema, req.body);
    const rows = (await pendingRows(deps, req.ctx.schoolId)).filter((r) => ids.includes(r.id));
    if (!rows.length) throw badRequest('Gönderilecek devamsızlık yok (daha önce gönderilmiş olabilir).');
    for (const r of rows) if (!s.canEdit(r.businessId)) throw forbidden(`${r.fullName} sizin koordinatör olduğunuz bir işletmede değil.`);
    const vp = settingsOf(req).internshipManagerUserId;
    if (!vp) throw badRequest('Okul ayarlarında işletmelerden sorumlu müdür yardımcısı seçilmemiş; idareye bildirin.');
    const [m] = await db.select({ id: memberships.id }).from(memberships).where(and(eq(memberships.schoolId, req.ctx.schoolId), eq(memberships.userId, vp)));
    if (!m) throw badRequest('Seçilen müdür yardımcısı artık okulda değil; okul ayarlarından yeniden seçilmeli.');
    const sender = await userName(deps, req.ctx.userId);
    if (vp !== req.ctx.userId) await sendInternshipNotice(deps, { schoolId: req.ctx.schoolId, vp, sender, note: note || null, rows });
    await db
      .update(internshipMarks)
      .set({ notifiedAt: new Date() })
      .where(inArray(internshipMarks.id, rows.map((r) => r.id)));
    await audit(req, 'update', 'İşletmede devam', null, `${rows.length} devamsızlık müdür yardımcısına gönderildi`);
    return { sent: rows.length };
  });
}
