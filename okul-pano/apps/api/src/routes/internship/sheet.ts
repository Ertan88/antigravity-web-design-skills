import { internTotals, monthSchema, trCompare } from '@okulpano/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { businesses } from '../../db/schema.ts';
import { parse } from '../../lib/errors.ts';
import { settingsOf, today, scope, internStudents, schoolWeekdays, classCells, marksInRange, monthLast, monthDays } from './common.ts';
import type { Ctx } from './context.ts';

export function sheetRoutes(app: FastifyInstance, ctx: Ctx) {
  const { deps, db, base, member } = ctx;

  /* ---------- Devam çizelgesi ---------- */

  /** Aylık çizelge (web): sınıf ya da işletmeye göre süzülebilir */
  app.get(`${base}/sheet`, member, async (req) => {
    const s = await scope(deps, req);
    const q = req.query as { month?: string; classId?: string; businessId?: string; areaId?: string };
    const month = q.month ? parse(monthSchema, q.month) : today(req).slice(0, 7);
    const list = (await internStudents(deps, req.ctx.schoolId)).filter((st) => s.sees(st.businessId));
    const classes = [...new Map(list.filter((x) => x.classId).map((x) => [x.classId!, { id: x.classId!, name: x.className ?? '' }])).values()];
    const bizs = [...new Map(list.map((x) => [x.businessId!, { id: x.businessId!, name: x.businessName }])).values()].sort((a, b) => trCompare(a.name, b.name));
    const shown = list.filter((x) => (!q.classId || x.classId === q.classId) && (!q.businessId || x.businessId === q.businessId) && (!q.areaId || x.areaId === q.areaId));
    const [days, weekdays, marks] = await Promise.all([
      monthDays(deps, req.ctx.schoolId, month),
      schoolWeekdays(deps, req.ctx.schoolId, classes.map((c) => c.id)),
      marksInRange(deps, req.ctx.schoolId, `${month}-01`, monthLast(month)),
    ]);
    const now = today(req);
    const settings = settingsOf(req);
    return {
      month,
      today: now,
      days,
      classes,
      businesses: bizs,
      areas: [...new Map(list.filter((x) => x.areaId).map((x) => [x.areaId!, { id: x.areaId!, name: x.areaName ?? '' }])).values()].sort((a, b) => trCompare(a.name, b.name)),
      managerAssigned: Boolean(settings.internshipManagerUserId),
      students: shown.map((st) => {
        const cells = classCells(req, days, st.classId, weekdays, marks.get(st.id) ?? new Map(), now);
        return {
          id: st.id,
          fullName: st.fullName,
          schoolNo: st.schoolNo,
          listNo: st.listNo,
          classId: st.classId,
          className: st.className,
          businessId: st.businessId,
          businessName: st.businessName,
          areaId: st.areaId,
          editable: s.canEdit(st.businessId),
          mine: s.mine.has(st.businessId!),
          cells,
          unsent: marks.unsent.get(st.id) ?? [],
          totals: internTotals(cells),
        };
      }),
    };
  });

  /** Ziyaret günü (mobil): o gün işletmelere göre öğrenciler ve iki bölümün kodu */
  app.get(`${base}/day`, member, async (req) => {
    const s = await scope(deps, req);
    const q = req.query as { date?: string };
    const date = q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? q.date : today(req);
    const list = (await internStudents(deps, req.ctx.schoolId)).filter((st) => s.sees(st.businessId));
    const month = date.slice(0, 7);
    const classIds = [...new Set(list.map((x) => x.classId).filter((x): x is string => Boolean(x)))];
    const [days, weekdays, marks, infoRows] = await Promise.all([
      monthDays(deps, req.ctx.schoolId, month),
      schoolWeekdays(deps, req.ctx.schoolId, classIds),
      marksInRange(deps, req.ctx.schoolId, date, date),
      db
        .select({
          id: businesses.id,
          phone: businesses.phone,
          address: businesses.address,
          contactName: businesses.contactName,
          trainerName: businesses.trainerName,
          formSigner: businesses.formSigner,
          email: businesses.email,
          field: businesses.field,
          notes: businesses.notes,
        })
        .from(businesses)
        .where(eq(businesses.schoolId, req.ctx.schoolId)),
    ]);
    const info = new Map(infoRows.map(({ id, ...rest }) => [id, rest]));
    const day = days.find((d) => d.date === date)!;
    const now = today(req);
    const groups = new Map<string, { id: string; name: string; own: boolean; editable: boolean; info: unknown; students: unknown[] }>();
    for (const st of list) {
      const [cell] = classCells(req, [day], st.classId, weekdays, marks.get(st.id) ?? new Map(), now);
      const g = groups.get(st.businessId!) ?? {
        id: st.businessId!,
        name: st.businessName,
        own: s.own.has(st.businessId!),
        editable: s.canEdit(st.businessId),
        info: info.get(st.businessId!) ?? null,
        students: [],
      };
      g.students.push({ id: st.id, fullName: st.fullName, schoolNo: st.schoolNo, className: st.className, am: cell![0], pm: cell![1], unsent: marks.unsent.get(st.id) ?? [], editable: s.canEdit(st.businessId) });
      groups.set(g.id, g);
    }
    return {
      date,
      today: now,
      day,
      managerAssigned: Boolean(settingsOf(req).internshipManagerUserId),
      // Kendi işletmeleri önce
      businesses: [...groups.values()].sort((a, b) => Number(b.own) - Number(a.own) || trCompare(a.name, b.name)),
    };
  });
}
