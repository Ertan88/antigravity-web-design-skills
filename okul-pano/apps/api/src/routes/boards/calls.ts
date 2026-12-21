import { BOARD_FAULT_KINDS, BOARD_FAULT_LABELS, faultCause, branchIsVocational, classDisplayName, mainClassProgram, normalizeName, zonedParts, zoneNames } from '@okulpano/shared';
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { audit, UUID_RE } from '../../context.ts';
import {
  boardCalls,
  boardEvents,
  boardFaults,
  boards,
  classGroups,
  duties,
  memberships,
  schools,
  students,
  teacherBranches,
  teachers,
  timetableEntries,
  users,
} from '../../db/schema.ts';
import { boardDay, boardHub, periodNow, roomConflicts } from '../../lib/boards.ts';
import { badRequest, forbidden, notFound, parse } from '../../lib/errors.ts';
import { tell } from '../../lib/push.ts';
import { CALL_SEEN_MS } from './common.ts';
import type { Ctx } from './context.ts';

export function callsRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, nowFor, base, member, isAdmin, loadBoard, purge, toPublic, roomTimetable } = ctx;

  /** Okulun seçtiği tahta sorumluları (hâlâ üyeyse) ve idare */
  async function faultPeople(req: FastifyRequest) {
    const rows = await db.select({ userId: memberships.userId, role: memberships.role }).from(memberships).where(eq(memberships.schoolId, req.ctx.schoolId));
    const ids = new Set(rows.map((r) => r.userId));
    const contacts = ((req.ctx.school as typeof schools.$inferSelect).settings?.boardFaultContacts ?? []).filter((id) => ids.has(id));
    const admins = rows.filter((r) => r.role === 'owner' || r.role === 'admin').map((r) => r.userId);
    return { contacts, admins };
  }
  async function canSeeFaults(req: FastifyRequest) {
    if (req.ctx.boardManager) return true;
    return (await faultPeople(req)).contacts.includes(req.ctx.userId);
  }

  /** Öğretmen telefondan arıza bildirir; aynı tahtada aynı türden açık arıza varsa yenisi açılmaz */
  app.post(`${base}/:id/faults`, { ...member, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req) => {
    const b = await loadBoard(req);
    const body = parse(z.object({ category: z.enum(BOARD_FAULT_KINDS), note: z.string().trim().max(300).optional() }), req.body);
    const [dup] = await db.select({ id: boardFaults.id }).from(boardFaults).where(and(eq(boardFaults.boardId, b.id), eq(boardFaults.category, body.category), isNull(boardFaults.resolvedAt)));
    if (dup) return { ok: true, duplicate: true };
    const [fault] = await db.insert(boardFaults).values({ schoolId: b.schoolId, boardId: b.id, category: body.category, note: body.note || null, reportedBy: req.ctx.userId }).returning({ id: boardFaults.id });
    // Tahta açık ve bağlıysa kendini test eder; sonuç birkaç saniyede arızanın yanına yazılır
    const tested = boardHub.isOnline(b.id);
    if (tested) boardHub.send(b.id, { type: 'diagnose', faultId: fault!.id });
    const [me] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, req.ctx.userId));
    const people = await faultPeople(req);
    const to = (people.contacts.length ? people.contacts : people.admins).filter((id) => id !== req.ctx.userId);
    const label = BOARD_FAULT_LABELS[body.category];
    await tell(app.deps, b.schoolId, to, {
      kind: 'board-fault',
      title: `${b.name}: ${label.toLocaleLowerCase('tr')}`,
      body: `${me?.fullName ?? 'Bir öğretmen'} arıza bildirdi${body.note ? `: “${body.note}”` : '.'}`,
      to: '/akilli-tahtalar?sekme=arizalar',
      url: '/tahta/arizalar',
      push: { body: 'Bir öğretmen arıza bildirdi. Ayrıntı uygulamada.' },
    });
    return { ok: true, duplicate: false, tested };
  });

  /** Arıza listesi: açıklar ve son 90 günde giderilenler (idare, tahta yönetimi ve tahta sorumluları) */
  app.get(`${base}/faults`, member, async (req) => {
    if (!(await canSeeFaults(req))) throw forbidden('Arızaları idare ve tahta sorumluları görür.');
    const since = new Date(Date.now() - 90 * 86400_000);
    const rows = await db
      .select({ f: boardFaults, boardName: boards.name, lastSeenAt: boards.lastSeenAt, unlockedUntil: boards.unlockedUntil })
      .from(boardFaults)
      .innerJoin(boards, eq(boards.id, boardFaults.boardId))
      .where(and(eq(boardFaults.schoolId, req.ctx.schoolId), gte(boardFaults.createdAt, since)))
      .orderBy(desc(boardFaults.createdAt));
    const userIds = [...new Set(rows.flatMap((r) => [r.f.reportedBy, r.f.resolvedBy]).filter((x): x is string => Boolean(x)))];
    const names = new Map(userIds.length ? (await db.select({ id: users.id, fullName: users.fullName }).from(users).where(inArray(users.id, userIds))).map((u) => [u.id, u.fullName]) : []);
    const now = new Date();
    return rows.map(({ f, boardName, lastSeenAt, unlockedUntil }) => ({
      id: f.id,
      boardId: f.boardId,
      boardName,
      category: f.category,
      note: f.note,
      // Tahtanın testi: olası neden, servis bilgisi ve ayrıntılar (tahta kapalıysa yok, son görülme gösterilir)
      diagnosis: f.diagnosis ? { ...f.diagnosis, cause: faultCause(f.category, f.diagnosis.checks), at: f.diagnosedAt?.toISOString() ?? null } : null,
      online: boardHub.isOnline(f.boardId),
      locked: !(unlockedUntil && unlockedUntil > now),
      lastSeenAt: lastSeenAt?.toISOString() ?? null,
      reportedBy: f.reportedBy ? (names.get(f.reportedBy) ?? null) : null,
      createdAt: f.createdAt.toISOString(),
      resolvedAt: f.resolvedAt?.toISOString() ?? null,
      resolvedBy: f.resolvedBy ? (names.get(f.resolvedBy) ?? null) : null,
    }));
  });

  app.post(`${base}/faults/:faultId/resolve`, member, async (req) => {
    if (!(await canSeeFaults(req))) throw forbidden('Arızayı idare ve tahta sorumluları giderildi olarak işaretler.');
    const { faultId } = req.params as { faultId: string };
    if (!UUID_RE.test(faultId)) throw notFound();
    const [f] = await db
      .update(boardFaults)
      .set({ resolvedAt: new Date(), resolvedBy: req.ctx.userId })
      .where(and(eq(boardFaults.id, faultId), eq(boardFaults.schoolId, req.ctx.schoolId), isNull(boardFaults.resolvedAt)))
      .returning({ id: boardFaults.id });
    if (!f) throw notFound('Arıza bulunamadı ya da zaten giderildi.');
    await purge();
    return { ok: true };
  });

  /**
   * Arızadan tahtayı yeniden başlatma (idare ve tahta sorumluları). Ders sürerken açık tahta kapanmasın diye yalnızca
   * kilitliyken; tahta da komutu aldığında kendisi kilitli olduğunu yeniden denetler.
   */
  app.post(`${base}/:id/restart`, { ...member, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req) => {
    if (!(await canSeeFaults(req))) throw forbidden('Tahtayı idare ve tahta sorumluları yeniden başlatır.');
    const b = await loadBoard(req);
    if (!boardHub.isOnline(b.id)) throw badRequest('Tahtaya şu an ulaşılamıyor.');
    if (b.unlockedUntil && b.unlockedUntil > new Date()) throw badRequest('Tahta şu an kullanılıyor. Kilitlenince yeniden başlatılabilir.');
    boardHub.send(b.id, { type: 'restart' });
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'restart' });
    await audit(req, 'update', 'Akıllı tahta yeniden başlatma', b.id, b.name);
    return { ok: true };
  });

  /* ---------- Sınıfa çağrı ---------- */

  const callSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('student'), classGroupId: z.string().regex(UUID_RE), schoolNo: z.string().trim().min(1, 'Okul numarasını yazın.').max(12), place: z.string().trim().min(2, 'Nereye çağrıldığını yazın.').max(60) }),
    z.object({ kind: z.literal('note'), classGroupId: z.string().regex(UUID_RE), note: z.string().trim().min(2, 'Notu yazın.').max(140) }),
  ]);

  /** Tahtada görünen metin: öğrenci adı yazmaz */
  const callText = (c: { kind: 'student' | 'note'; schoolNo: string | null; place: string | null; note: string | null }) =>
    c.kind === 'student' ? `${c.schoolNo} numaralı öğrenci ${c.place}` : (c.note ?? '');

  /**
   * İdare sınıfa çağrı gönderir. Tahta kilitli ya da bağlı değilse çağrı tahtaya gitmez, hemen "Görülmedi" olur.
   * Öğrencinin adı yalnızca tahtayı açan öğretmenin bildirim kutusuna gider; telefon bildirimi adsızdır.
   */
  app.post(`${base}/calls`, { ...member, config: { rateLimit: { max: 60, timeWindow: '1 hour' } } }, async (req, reply) => {
    if (!isAdmin(req)) throw forbidden('Sınıfa çağrıyı idare gönderir.');
    const body = parse(callSchema, req.body);
    const [cls] = await db.select({ id: classGroups.id, name: classGroups.name }).from(classGroups).where(and(eq(classGroups.id, body.classGroupId), eq(classGroups.schoolId, req.ctx.schoolId)));
    if (!cls) throw notFound('Sınıf bulunamadı.');
    const now = nowFor(req);
    // Sınıf şu an atölyede ya da laboratuvarda dersteyse çağrı oradaki tahtaya gider; değilse sınıfın kendi tahtasına
    const rows = await db.select().from(boards).where(eq(boards.schoolId, req.ctx.schoolId));
    const rooms = rows.filter((x) => x.kind === 'workshop' && (x.roomClassIds ?? []).includes(cls.id));
    let b: (typeof rows)[number] | undefined;
    for (const w of rooms) {
      const day = await boardDay(db, req.ctx.school as typeof schools.$inferSelect, w, now);
      const p = periodNow(day);
      if (p && day.lessons.get(p.no)?.className === cls.name) {
        b = w;
        break;
      }
    }
    b ??= rows.find((x) => x.kind === 'class' && x.classGroupId === cls.id);
    if (!b) throw badRequest(rooms.length ? 'Sınıfın dersliğinde akıllı tahta yok ve sınıf şu an akıllı tahtalı bir atölyede değil.' : 'Bu sınıfta akıllı tahta yok.');
    let student: { fullName: string } | undefined;
    if (body.kind === 'student') {
      [student] = await db.select({ fullName: students.fullName }).from(students).where(and(eq(students.schoolId, req.ctx.schoolId), eq(students.schoolNo, body.schoolNo), eq(students.classGroupId, cls.id)));
      if (!student) throw badRequest(`${body.schoolNo} numaralı öğrenci bu sınıfta yok.`);
    }
    const delivered = boardHub.isOnline(b.id) && Boolean(b.unlockedUntil && b.unlockedUntil > now);
    const values = { kind: body.kind, schoolNo: body.kind === 'student' ? body.schoolNo : null, place: body.kind === 'student' ? body.place : null, note: body.kind === 'note' ? body.note : null };
    const [row] = await db.insert(boardCalls).values({ schoolId: req.ctx.schoolId, boardId: b.id, classGroupId: cls.id, ...values, sentBy: req.ctx.userId, delivered }).returning();
    await db.delete(boardCalls).where(and(eq(boardCalls.schoolId, req.ctx.schoolId), lt(boardCalls.createdAt, new Date(Date.now() - 86400_000))));
    if (delivered) {
      boardHub.send(b.id, { type: 'call', id: row!.id, title: body.kind === 'student' ? 'İdareden çağrı' : 'İdareden not', text: callText(row!) });
      if (b.unlockedBy && b.unlockedBy !== req.ctx.userId) {
        const all = await db.select({ name: classGroups.name }).from(classGroups).where(eq(classGroups.schoolId, req.ctx.schoolId));
        const label = classDisplayName(cls.name, mainClassProgram(all.map((c) => c.name)));
        await tell(app.deps, req.ctx.schoolId, [b.unlockedBy], {
          kind: 'board-call',
          title: `İdareden ${body.kind === 'student' ? 'çağrı' : 'not'} · ${label}`,
          body: body.kind === 'student' ? `${student!.fullName} (${body.schoolNo}) ${body.place} çağrılıyor.` : body.note,
          to: '/',
          url: '/',
          push: { body: body.kind === 'student' ? 'Sınıfınızdan bir öğrenci çağrılıyor. Ayrıntı uygulamada.' : 'İdareden not var. Ayrıntı uygulamada.' },
        });
      }
    }
    return reply.status(201).send({ id: row!.id, delivered });
  });

  /** Bugün gönderilen çağrılar: Görüldü / Görülmedi / Gönderildi (2 dakika dolmadıysa) */
  app.get(`${base}/calls`, member, async (req) => {
    if (!isAdmin(req)) throw forbidden('Çağrıları idare görür.');
    const rows = await db
      .select({ c: boardCalls, className: classGroups.name })
      .from(boardCalls)
      .leftJoin(classGroups, eq(classGroups.id, boardCalls.classGroupId))
      .where(and(eq(boardCalls.schoolId, req.ctx.schoolId), gte(boardCalls.createdAt, new Date(Date.now() - 12 * 3600_000))))
      .orderBy(desc(boardCalls.createdAt))
      .limit(50);
    const all = await db.select({ name: classGroups.name }).from(classGroups).where(eq(classGroups.schoolId, req.ctx.schoolId));
    const main = mainClassProgram(all.map((c) => c.name));
    const now = Date.now();
    return rows.map(({ c, className }) => ({
      id: c.id,
      className: className ? classDisplayName(className, main) : null,
      kind: c.kind,
      text: callText(c),
      createdAt: c.createdAt.toISOString(),
      seenAt: c.seenAt?.toISOString() ?? null,
      status: c.seenAt ? 'seen' : !c.delivered || now - c.createdAt.getTime() > CALL_SEEN_MS ? 'missed' : 'sent',
    }));
  });









  /** Meslek alanı branşlı öğretmen (atölye tahtasının sınıflarını ve derslerini düzenler) */
  async function isVocationalTeacher(req: FastifyRequest) {
    const t = req.ctx.teacherId;
    if (!t) return false;
    const [row] = await db
      .select({ name: teacherBranches.name, vocational: teacherBranches.vocational })
      .from(teachers)
      .innerJoin(teacherBranches, eq(teacherBranches.id, teachers.branchId))
      .where(and(eq(teachers.id, t), eq(teachers.schoolId, req.ctx.schoolId)));
    return Boolean(row && branchIsVocational(row));
  }

  /** Tahta formu için: kat listesi (nöbet yerleri, bina dışındakiler hariç), sınıflar, dersler */
  app.get(`${base}/options`, member, async (req) => {
    const school = req.ctx.school as typeof schools.$inferSelect;
    // Geçerli nöbet ayı ve sonrası: eski aylarda kalan (adı değiştirilmiş) yerler listeye girmez
    const monthRows = await db.selectDistinct({ month: duties.month }).from(duties).where(eq(duties.schoolId, school.id));
    const months = monthRows.map((r) => r.month).sort();
    const thisMonth = zonedParts(nowFor(req), school.timezone).isoDate.slice(0, 7);
    const fromMonth = months.filter((m) => m <= thisMonth).pop() ?? months[0] ?? thisMonth;
    const areaRows = await db.selectDistinct({ area: duties.area }).from(duties).where(and(eq(duties.schoolId, school.id), gte(duties.month, fromMonth)));
    const outdoor = new Set((school.settings?.boardOutdoorAreas ?? []).map((a) => normalizeName(a)));
    // Aynı yer farklı yazılmış olabilir ("Bahçe" / "BAHÇE", fazladan boşluk): bir kez listelenir
    const byKey = new Map<string, string>();
    for (const r of areaRows) {
      const name = r.area.trim().replace(/\s+/g, ' ');
      if (name && !byKey.has(normalizeName(name))) byKey.set(normalizeName(name), name);
    }
    const areas = [...byKey.values()].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
    const classes = await db.select({ id: classGroups.id, name: classGroups.name }).from(classGroups).where(eq(classGroups.schoolId, school.id));
    const subjectRows = await db.selectDistinct({ subject: timetableEntries.subject, classGroupId: timetableEntries.classGroupId }).from(timetableEntries).where(eq(timetableEntries.schoolId, school.id));
    // Atölye formunda yalnızca seçilen sınıfların dersleri gösterilir
    const classSubjects: Record<string, string[]> = {};
    for (const r of subjectRows) {
      const list = (classSubjects[r.classGroupId] ??= []);
      if (r.subject.trim() && !list.includes(r.subject.trim())) list.push(r.subject.trim());
    }
    for (const k of Object.keys(classSubjects)) classSubjects[k]!.sort((a, b) => a.localeCompare(b, 'tr'));
    // Atölye alanları (ör. "Atölye binası"): daha önce girilenler, yeni tahtada listeden seçilir
    const zoneRows = await db.select({ kind: boards.kind, zone: boards.zone }).from(boards).where(and(eq(boards.schoolId, school.id), isNotNull(boards.zone)));
    return {
      areas,
      zones: zoneNames(zoneRows),
      floors: areas.filter((a) => !outdoor.has(normalizeName(a))),
      // Seçili olanlar listedeki yazımla döner (seçim düğmeleri doğru işaretlensin)
      outdoorAreas: areas.filter((a) => outdoor.has(normalizeName(a))),
      classes: classes.sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true })),
      subjects: [...new Set(subjectRows.map((r) => r.subject.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr')),
      classSubjects,
      canManage: req.ctx.boardManager,
      canEditRoom: req.ctx.boardManager || (await isVocationalTeacher(req)),
    };
  });

  /** Atölye tahtasının sınıfları ve dersleri: idare ve meslek öğretmenleri */
  app.put(`${base}/:id/room`, member, async (req) => {
    const b = await loadBoard(req);
    if (!(req.ctx.boardManager || (await isVocationalTeacher(req)))) throw forbidden('Atölye ayarını idare ve meslek öğretmenleri değiştirir.');
    if (b.kind !== 'workshop') throw badRequest('Bu bir sınıf tahtası; atölye ayarı yok.');
    const body = parse(z.object({ roomClassIds: z.array(z.uuid()).max(60), roomSubjects: z.array(z.string().trim().min(1).max(80)).max(60) }), req.body);
    const [updated] = await db.update(boards).set({ roomClassIds: body.roomClassIds, roomSubjects: body.roomSubjects }).where(eq(boards.id, b.id)).returning();
    await audit(req, 'update', 'Akıllı tahta atölye ayarı', b.id, b.name);
    boardHub.send(b.id, { type: 'plan' });
    return (await toPublic([updated!], req))[0];
  });

  /** Atölye çakışmaları: aynı saatte birden çok sınıfın seçili dersi olan saatler ve seçilen sınıf */
  app.get(`${base}/:id/room-conflicts`, member, async (req) => {
    const b = await loadBoard(req);
    if (b.kind !== 'workshop') return { conflicts: [] };
    const { lessons, names } = await roomTimetable(req.ctx.schoolId);
    const conflicts = roomConflicts(lessons, b, names);
    const staffIds = [...new Set(conflicts.flatMap((c) => c.options.flatMap((o) => o.teacherIds)))];
    const staff = staffIds.length ? await db.select({ id: teachers.id, fullName: teachers.fullName }).from(teachers).where(inArray(teachers.id, staffIds)) : [];
    const who = new Map(staff.map((x) => [x.id, x.fullName]));
    const main = mainClassProgram([...names.values()]);
    return {
      conflicts: conflicts.map((c) => ({
        weekday: c.weekday,
        periods: c.periods,
        chosen: c.chosen,
        options: c.options.map((o) => ({ classGroupId: o.classGroupId, className: classDisplayName(o.className, main), subject: o.subject, teachers: o.teacherIds.map((t) => who.get(t) ?? '').filter(Boolean) })),
      })),
    };
  });

  /** Çakışan saatte atölyedeki sınıfı seçer (null: seçimi kaldırır); idare ve meslek öğretmenleri */
  app.put(`${base}/:id/room-slots`, member, async (req) => {
    const b = await loadBoard(req);
    if (!(req.ctx.boardManager || (await isVocationalTeacher(req)))) throw forbidden('Atölye ayarını idare ve meslek öğretmenleri değiştirir.');
    if (b.kind !== 'workshop') throw badRequest('Bu bir sınıf tahtası; atölye ayarı yok.');
    const body = parse(
      z.object({ weekday: z.number().int().min(1).max(7), periods: z.array(z.number().int().min(0).max(30)).min(1).max(20), classGroupId: z.uuid().nullable() }),
      req.body,
    );
    if (body.classGroupId && !(b.roomClassIds ?? []).includes(body.classGroupId)) throw badRequest('Bu sınıf atölyeyi kullanan sınıflardan değil.');
    const slots = { ...(b.roomSlots ?? {}) };
    for (const p of body.periods) {
      const key = `${body.weekday}-${p}`;
      if (body.classGroupId) slots[key] = body.classGroupId;
      else delete slots[key];
    }
    // Artık atölyenin sınıfı olmayan seçimler atılır
    for (const [k, v] of Object.entries(slots)) if (!(b.roomClassIds ?? []).includes(v)) delete slots[k];
    await db.update(boards).set({ roomSlots: slots }).where(eq(boards.id, b.id));
    await audit(req, 'update', 'Akıllı tahta atölye çakışması', b.id, b.name);
    boardHub.send(b.id, { type: 'plan' });
    return { ok: true };
  });

  /* ---------- Kurulum anahtarı (toplu kurulum) ---------- */
}
