import { BOARD_EXTEND_GRACE_SEC, EXTEND_TOO_EARLY, extendOpen, PLAN_COLOR_KEYS, PLAN_DOOR_MIN, PLAN_ITEM_MAX, PLAN_ITEM_TYPES,
  PLAN_ROOM_DOOR_SIDES, PLAN_AUTO_FLOOR, PLAN_AUTO_NONE, PLAN_AUTO_WORKSHOP, PLAN_AUTO_ZONE, type PlanColor, extendUntil, zonedParts, zoneKey } from '@okulpano/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import { authenticationOptions, relyingParty, verifyPasskey } from '../../lib/passkeys.ts';
import { audit } from '../../context.ts';
import { boardEvents, boardPlanAreas, boards, lessonCovers, schools, timetableEntries, users } from '../../db/schema.ts';
import {
  accessFor,
  activeExam,
  boardDay,
  boardHub,
  classNames,
  matchScanCode,
  offlineCode,
  parseQr,
  periodNow,
  QR_MAX_AGE_SEC,
  todayAt,
  useNonce,
  verifyQr,
  type Board,
} from '../../lib/boards.ts';
import { sha256 } from '../../lib/crypto.ts';
import { badRequest, forbidden, parse } from '../../lib/errors.ts';
import { parseUploadUrl } from '../../lib/storage.ts';
import { boardUsageReport, recordBoardOpen } from '../../lib/boardUsage.ts';
import { exportFileName, newWorkbook, sendXlsx, styleHeader, toBuffer } from '../../lib/excel.ts';
import { versionLess } from './common.ts';
import type { Ctx } from './context.ts';

export function unlockRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, secretOf, nowFor, lockedNow, base, member, manage, boardAdmin, actorOf, loadBoard, purge, sendPreps } = ctx;

  /** Açma: kural (ders / görevlendirme / nöbet / idare); tahtaya canlı komut */
  async function unlock(req: FastifyRequest, b: Board, how: 'scan' | 'remote' | 'bio', wantCode = false) {
    const school = req.ctx.school as typeof schools.$inferSelect;
    const now = nowFor(req);
    const day = await boardDay(db, school, b, now);
    // "Bütün öğretmenler" (varsayılan) yalnızca karekodla: uzaktan açmada dersin öğretmeni, nöbetçi ve idare
    const anyTeacher = how === 'scan' && (school.settings?.boardOpeners ?? 'all') === 'all';
    let access = accessFor(day, b, actorOf(req), anyTeacher);
    // Parmak iziyle (karekodsuz): yalnızca o saatte o sınıfta dersi olan ya da o derse görevlendirilen öğretmen
    if (how === 'bio') {
      if (school.settings?.boardBioUnlock === false) throw forbidden('Okulunuzda parmak iziyle açma kapalı. Tahtadaki karekodu okutun.');
      const own = accessFor(day, b, { admin: false, teacherId: req.ctx.teacherId ?? null }, false);
      if (!own.allowed || (own.as !== 'lesson' && own.as !== 'cover'))
        access = { allowed: false, phase: own.phase, reason: 'Parmak iziyle yalnızca şu an dersiniz olan sınıfın tahtası açılır. Tahtadaki karekodu okutun.', nextOpen: null };
      else access = own;
    }
    // İnternet kesildiğinde tahtanın bağlantısı sunucuda dakikalarca açık görünebilir: tahta son 90 saniyede durum
    // bildirmediyse (dakikada bir bildirir) bağlı sayılmaz, telefona internetsiz kod verilir
    const fresh = Boolean(b.lastSeenAt && now.getTime() - b.lastSeenAt.getTime() < 90_000);
    const online = boardHub.isOnline(b.id) && fresh;
    if (!access.allowed) return { ok: false as const, board: b.name, phase: access.phase, reason: access.reason, nextOpen: access.nextOpen, online };
    // Sonuç yalnızca gerçekte olanı söyler: komut ulaşmayacaksa tahta "açık" kaydedilmez. Uzaktan açmada (panel, telefon)
    // internetsiz kod ayrıca istenir; karekod ve parmak izinde kişi tahtanın yanındadır, kod hemen verilir.
    const secret = secretOf(b);
    if (!online && (!secret || (how === 'remote' && !wantCode))) {
      return { ok: false as const, offline: true as const, board: b.name, phase: access.phase, reason: secret ? 'Tahta kapalı ya da internete bağlı değil; uzaktan açılamaz.' : 'Tahta kapalı ya da internete bağlı değil; açılamaz.', nextOpen: null, online, canCode: Boolean(secret) };
    }
    // Tahta zaten açık ve açık olduğunu bildirmişse (süre yenileme) yeni durum bildirimi gelmez; doğrulama beklenmez
    const h = (b.health ?? {}) as Record<string, unknown>;
    const alreadyOpen = Boolean(b.unlockedUntil && b.unlockedUntil > now && h.locked === false);
    const ack = online && !alreadyOpen ? boardHub.confirm(b.id, false) : null;
    const until = todayAt(now, school.timezone, access.until);
    // Blokta açılış süresi bloğun sonuna uzadıysa "+2 dk uzat" da bloğun sonuna göre hesaplanır
    const periodEnd = periodNow(day)?.end ?? null;
    const lessonEnd = periodEnd && (access.as === 'lesson' || access.as === 'cover') && access.until > periodEnd ? access.until : periodEnd;
    await db.update(boards).set({ unlockedUntil: until, unlockedBy: req.ctx.userId, lessonEnd }).where(eq(boards.id, b.id));
    await recordBoardOpen(db, b, (req.ctx.school as typeof schools.$inferSelect).timezone, now).catch(() => undefined);
    // Açanın adı tahtadaki "Tahta açık" kartında görünür (sınıfta zaten bulunan öğretmen ya da idareci)
    const [opener] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, req.ctx.userId));
    boardHub.send(b.id, { type: 'unlock', until: until.toISOString(), by: opener?.fullName ?? null, lessonEnd, admin: access.as === 'admin', who: sha256(`${b.id}:${req.ctx.userId}`).slice(0, 16) });
    await db.insert(boardEvents).values({
      schoolId: b.schoolId,
      boardId: b.id,
      userId: req.ctx.userId,
      action: 'unlock',
      via: access.as,
      // Tahta çevrimdışıysa açılış telefona verilen internetsiz kodla olur (panelde "internetsiz kodla"); komut tahtaya ulaşmaz
      note: how === 'bio' ? 'parmak izi' : !online && secretOf(b) ? 'internetsiz kod' : how === 'remote' ? 'uzaktan' : null,
    });
    // Dersi önceden hazırlama: dersin kendi öğretmeni açtıysa o derse eklediği içerik tahtaya gider. Dersi olan idareci
    // (müdür yardımcısı) "idare" olarak açar; onun hazırladıkları da gitsin diye ders öğretmeni olup olmadığına ayrıca bakılır.
    const p = periodNow(day);
    const mine = access.as === 'lesson' ? access : req.ctx.teacherId ? accessFor(day, b, { admin: false, teacherId: req.ctx.teacherId }, false) : null;
    const ownLesson = Boolean(mine?.allowed && mine.as === 'lesson');
    if (ownLesson && p && req.ctx.teacherId) await sendPreps(b, req.ctx.userId, req.ctx.teacherId, day, p.no);
    await purge();
    // Tahta çevrimdışıysa: internetsiz kod (yetki az önce denetlendi)
    const code = !online && secret ? offlineCode(secret, access.as === 'admin' && access.phase !== 'lesson' ? 'admin' : 'lesson', now.getTime()) : null;
    // confirmed: tahta açıldığını kendisi bildirdi; ui: kilit ekranı yanıt vermiyor (komut gitti ama ekran bilinmiyor)
    const confirmed = alreadyOpen || (ack ? await ack : false);
    return { ok: true as const, board: b.name, as: access.as, until: until.toISOString(), lessonEnd, online, confirmed, ui: h.uiAlive === false, offlineCode: code };
  }

  app.post(`${base}/scan`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { text } = parse(z.object({ text: z.string().max(400) }), req.body);
    const qr = parseQr(text);
    if (!qr) throw badRequest('Bu karekod bir Okul Yayın tahtasına ait değil.');
    const b = await loadBoard(req, qr.boardId).catch(() => {
      throw badRequest('Bu tahta okulunuza kayıtlı değil.');
    });
    const secret = secretOf(b);
    if (!secret || !verifyQr(secret, qr)) throw badRequest('Karekod geçersiz. Tahtadaki güncel karekodu okutun.');
    const nowSec = Math.floor(nowFor(req).getTime() / 1000);
    if (qr.exp < nowSec || qr.exp > nowSec + QR_MAX_AGE_SEC) throw badRequest('Karekodun süresi doldu. Tahtadaki güncel karekodu okutun.');
    if (!(await useNonce(db, qr.nonce, qr.exp, nowFor(req)))) throw badRequest('Bu karekod zaten kullanıldı. Tahtadaki yeni karekodu okutun.');
    // Kurulum anahtarıyla bağlanmış, adı verilmemiş tahta: idare okutunca kurulum formu açılır
    if (b.needsSetup) {
      if (req.ctx.boardManager) return reply.send({ setup: true, boardId: b.id, board: b.name });
      return reply.send({ ok: false, boardId: b.id, board: b.name, phase: 'setup', reason: 'Bu tahta henüz kurulmadı; idare okutarak sınıfını ve katını seçer.', nextOpen: null, online: boardHub.isOnline(b.id) });
    }
    // Kural gereği açılmadıysa da 200: sonuçta neden ve ne zaman açılabileceği yazar (ok: false)
    const r = await unlock(req, b, 'scan');
    return reply.send({ ...r, boardId: b.id });
  });

  /**
   * Kilit ekranındaki sayıyla açma (kamera okumazsa "Sayıyı yaz"): sayı karekodla aynı sırdan türer, 30 sn geçerli,
   * bir kez kullanılır. Açma kuralı karekodla aynıdır.
   */
  app.post(`${base}/scan-code`, { ...member, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { code } = parse(z.object({ code: z.string().trim().max(20) }), req.body);
    const rows = await db.select().from(boards).where(eq(boards.schoolId, req.ctx.schoolId));
    const list = rows.flatMap((b) => {
      const secret = secretOf(b);
      return secret ? [{ id: b.id, secret }] : [];
    });
    const hits = matchScanCode(list, code, nowFor(req).getTime());
    if (!hits.length) throw badRequest('Sayı yanlış ya da süresi geçti. Tahtadaki güncel sayıyı yazın.');
    if (hits.length > 1) throw badRequest('Bu sayı birden çok tahtaya uyuyor. Tahtadaki yeni sayıyı yazın.');
    const hit = hits[0]!;
    const digits = code.replace(/\s/g, '');
    if (!(await useNonce(db, `sayi:${hit.id}:${hit.step}:${digits}`, (hit.step + 1) * 30, nowFor(req))))
      throw badRequest('Bu sayı zaten kullanıldı. Tahtadaki yeni sayıyı yazın.');
    const b = rows.find((x) => x.id === hit.id)!;
    if (b.needsSetup) {
      if (req.ctx.boardManager) return reply.send({ setup: true, boardId: b.id, board: b.name });
      return reply.send({ ok: false, boardId: b.id, board: b.name, phase: 'setup', reason: 'Bu tahta henüz kurulmadı; idare okutarak sınıfını ve katını seçer.', nextOpen: null, online: boardHub.isOnline(b.id) });
    }
    const r = await unlock(req, b, 'scan');
    return reply.send({ ...r, boardId: b.id });
  });

  /** Web sürümünde Face ID ile açma: cihaza imzalatılacak meydan okuma (yalnızca kullanıcının tanıttığı cihazlar) */
  app.post(`${base}/:id/unlock/passkey-options`, { ...member, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    await loadBoard(req);
    return authenticationOptions(db, relyingParty(app.deps.env.PUBLIC_URL, req), req.ctx.userId);
  });

  app.post(`${base}/:id/unlock`, member, async (req, reply) => {
    const b = await loadBoard(req);
    const { bio, passkey, code } = parse(z.object({ bio: z.boolean().optional(), passkey: z.record(z.string(), z.unknown()).optional(), code: z.boolean().optional() }), req.body ?? {});
    // Telefonun web sürümünde Face ID / parmak izi: cihazın imzası sunucuda doğrulanır, sonra parmak iziyle açma kuralı
    if (passkey) await verifyPasskey(db, relyingParty(app.deps.env.PUBLIC_URL, req), req.ctx.userId, passkey as unknown as AuthenticationResponseJSON);
    const r = await unlock(req, b, bio || passkey ? 'bio' : 'remote', Boolean(code));
    return reply.send({ ...r, boardId: b.id });
  });

  /**
   * Öğretmenin şu anki dersinin tahtası (parmak iziyle açma, tasarım 4B): o saatte o sınıfta dersi olan ya da o derse
   * görevlendirilen öğretmen. Okul kapattıysa ya da şu an dersi yoksa board: null.
   */
  app.get(`${base}/my-lesson`, member, async (req) => {
    const school = req.ctx.school as typeof schools.$inferSelect;
    const t = req.ctx.teacherId;
    if (!t || school.settings?.boardBioUnlock === false) return { board: null };
    const now = nowFor(req);
    const z0 = zonedParts(now, school.timezone);
    // Aday sınıflar: bugün dersi ya da görevlendirmesi olanlar (her tahta için gün hesabı yapılmasın)
    const lessonClasses = await db
      .selectDistinct({ id: timetableEntries.classGroupId })
      .from(timetableEntries)
      .where(and(eq(timetableEntries.schoolId, school.id), eq(timetableEntries.teacherId, t), eq(timetableEntries.weekday, z0.weekday)));
    const coverClasses = await db
      .selectDistinct({ id: lessonCovers.classGroupId })
      .from(lessonCovers)
      .where(and(eq(lessonCovers.schoolId, school.id), eq(lessonCovers.teacherId, t), eq(lessonCovers.date, z0.isoDate)));
    const ids = new Set([...lessonClasses, ...coverClasses].map((r) => r.id).filter((x): x is string => Boolean(x)));
    if (!ids.size) return { board: null };
    const rows = await db.select().from(boards).where(eq(boards.schoolId, school.id));
    // Önce dersi kesin olarak orada işlenen tahta: ders seçili atölye/laboratuvar, sonra sınıfın dersliği, en son ders seçilmemiş
    // atölye. Sınıfın dersliğindeki tahta sınıfın bütün derslerini bilir; önce o denenirse laboratuvardaki ders de derslikte açılır.
    const rank = (b: Board) => (b.kind !== 'workshop' ? 1 : (b.roomSubjects ?? []).length ? 0 : 2);
    const cands = rows
      .filter((b) => b.tokenHash && !b.needsSetup && (b.kind === 'workshop' ? (b.roomClassIds ?? []).some((c) => ids.has(c)) : b.classGroupId && ids.has(b.classGroupId)))
      .sort((a, b) => rank(a) - rank(b));
    // Çakışması seçilmemiş atölye (o saatte başka sınıfın da dersi var) yalnızca başka tahta bulunmazsa önerilir
    let unsure: { b: Board; a: { periodNo: number | null; until: string } } | null = null;
    const found = async (b: Board, a: { periodNo: number | null; until: string }) => {
      const names = await classNames(db, b.classGroupId ? [b.classGroupId] : []);
      const open = Boolean(b.unlockedUntil && b.unlockedUntil > now);
      return { board: { id: b.id, name: b.name, className: b.classGroupId ? (names.get(b.classGroupId) ?? null) : null, kind: b.kind, periodNo: a.periodNo, until: a.until, open } };
    };
    for (const b of cands) {
      const day = await boardDay(db, school, b, now);
      const a = accessFor(day, b, { admin: false, teacherId: t }, false);
      if (a.allowed && (a.as === 'lesson' || a.as === 'cover')) {
        if (a.as === 'lesson' && a.periodNo != null && day.lessons.get(a.periodNo)?.options) {
          unsure ??= { b, a };
          continue;
        }
        return found(b, a);
      }
    }
    return unsure ? found(unsure.b, unsure.a) : { board: null };
  });

  /** Kilitle: idare, bugünün nöbetçisi, o an açabilen kişi */
  async function canLock(req: FastifyRequest, b: Board) {
    if (boardAdmin(req)) return true;
    // Tahtayı açan kişi kendi açtığını kilitler
    if (b.unlockedBy && b.unlockedBy === req.ctx.userId) return true;
    const school = req.ctx.school as typeof schools.$inferSelect;
    const day = await boardDay(db, school, b, nowFor(req));
    const t = req.ctx.teacherId;
    if (t && day.dutyTeacherIds.includes(t)) return true;
    return accessFor(day, b, actorOf(req)).allowed;
  }

  app.post(`${base}/:id/lock`, member, async (req) => {
    const b = await loadBoard(req);
    if (!(await canLock(req, b))) throw forbidden('Bu tahtayı kilitleme yetkiniz yok.');
    const online = boardHub.isOnline(b.id);
    const h = (b.health ?? {}) as Record<string, unknown>;
    // Tahta zaten kilitli olduğunu bildirmişse yeni bildirim gelmez; doğrulama beklenmez
    const already = h.locked === true && !(b.unlockedUntil && b.unlockedUntil > nowFor(req));
    const ack = online && !already ? boardHub.confirm(b.id, true) : null;
    await db.update(boards).set(lockedNow(b)).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'lock', reason: 'manual' });
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'lock' });
    // delivered: tahta bağlı, komut gitti; confirmed: tahta kilitlendiğini bildirdi. Bağlı değilse bağlanınca kilitlenir.
    const confirmed = online && (already || (ack ? await ack : false));
    return { ok: true, delivered: online, confirmed };
  });

  /** Kat planı (krokiden): okulun alanları; tahtaların yeri tahta listesinde (plan) */
  app.get(`${base}/plan`, member, async (req) => {
    const rows = await db.select().from(boardPlanAreas).where(eq(boardPlanAreas.schoolId, req.ctx.schoolId)).orderBy(asc(boardPlanAreas.sort), asc(boardPlanAreas.createdAt));
    return rows.map((a) => ({ id: a.id, name: a.name, building: a.building, color: (PLAN_COLOR_KEYS as string[]).includes(a.color) ? a.color : 'indigo', doors: a.doors ?? [], items: a.items ?? [], imageUrl: a.imageUrl, sort: a.sort }));
  });

  const pct = z.number().min(0).max(100);
  const planSchema = z.object({
    areas: z
      .array(
        z.object({
          /** Var olan alanın kimliği ya da yeni alan için geçici anahtar */
          key: z.string().min(1).max(60),
          name: z.string().trim().min(1, 'Alana bir ad verin.').max(60),
          building: z.string().trim().max(40).nullable().optional(),
          color: z.enum(PLAN_COLOR_KEYS as [PlanColor, ...PlanColor[]]),
          doors: z.array(z.object({ x: pct, y: pct, vertical: z.boolean(), size: z.number().min(PLAN_DOOR_MIN).max(100).optional(), labelFlip: z.boolean().optional() })).max(6),
          items: z
            .array(z.object({ id: z.string().min(1).max(40), type: z.enum(PLAN_ITEM_TYPES), x: pct, y: pct, w: z.number().min(1).max(100), h: z.number().min(1).max(100), name: z.string().trim().max(40).nullable(), door: z.object({ side: z.enum(PLAN_ROOM_DOOR_SIDES), at: pct }).nullable().optional() }))
            .max(PLAN_ITEM_MAX, `Bir alanda en çok ${PLAN_ITEM_MAX} öğe olabilir.`)
            .optional(),
          imageUrl: z.string().max(300).nullable().optional(),
          /** Kendiliğinden dizilmiş alandan geldiyse ilk kimliği ve adı (ilk düzenlemede alan yeni kaydedilir) */
          origin: z.object({ id: z.string().max(200), name: z.string().max(80) }).nullable().optional(),
        }),
      )
      .max(80),
    boards: z.array(z.object({ id: z.uuid(), area: z.string().min(1).max(60).nullable(), x: pct, y: pct, vertical: z.boolean() })).max(600),
  });

  /** Planı bütünüyle kaydeder: listede olmayan alanlar silinir, tahtaların yeri yazılır */
  app.put(`${base}/plan`, manage, async (req) => {
    const body = parse(planSchema, req.body);
    const school = req.ctx.schoolId;
    const keys = new Set<string>();
    for (const a of body.areas) {
      if (keys.has(a.key)) throw badRequest('Plan geçersiz.');
      keys.add(a.key);
      if (a.imageUrl && parseUploadUrl(a.imageUrl)?.schoolId !== school) throw badRequest('Kroki resmi geçersiz.');
    }
    const existing = await db.select({ id: boardPlanAreas.id, name: boardPlanAreas.name }).from(boardPlanAreas).where(eq(boardPlanAreas.schoolId, school));
    const own = new Set(existing.map((a) => a.id));
    const mine = await db.select({ id: boards.id, kind: boards.kind, floor: boards.floor, zone: boards.zone }).from(boards).where(eq(boards.schoolId, school));
    const myBoards = new Set(mine.map((b) => b.id));
    await db.transaction(async (tx) => {
      const idOf = new Map<string, string>();
      for (const [i, a] of body.areas.entries()) {
        const values = { name: a.name, building: a.building?.trim() || null, color: a.color, doors: a.doors, items: (a.items ?? []).map((it) => ({ ...it, name: it.name || null })), imageUrl: a.imageUrl || null, sort: i };
        if (own.has(a.key)) {
          await tx.update(boardPlanAreas).set(values).where(eq(boardPlanAreas.id, a.key));
          // Alanın adı değişti: adı alanla aynı olan kat (sınıf tahtaları) ve atölye alanı da yeni adı alır; tahta
          // listesindeki başlık ve kilit ekranı planla aynı kalır
          const before = existing.find((e) => e.id === a.key)?.name;
          if (before !== undefined && before.trim() !== a.name) {
            for (const b of mine) {
              const place = b.kind === 'workshop' ? b.zone : b.floor;
              if (!place || zoneKey(place) !== zoneKey(before)) continue;
              await tx.update(boards).set(b.kind === 'workshop' ? { zone: a.name } : { floor: a.name }).where(eq(boards.id, b.id));
            }
          }
          idOf.set(a.key, a.key);
        } else {
          const [row] = await tx.insert(boardPlanAreas).values({ schoolId: school, ...values }).returning({ id: boardPlanAreas.id });
          idOf.set(a.key, row!.id);
          // Kendiliğinden dizilmiş alan ilk kez kaydedilirken adı değiştiyse tahtalar da yeni adı alır (liste, telefon
          // ve kilit ekranı planla aynı kalsın). Alansız atölyeler ve katı seçilmemiş sınıflar bu adı alan ya da kat yapar.
          const o = a.origin;
          if (o && o.name.trim() !== a.name) {
            const id = o.id;
            for (const b of mine) {
              let hit = false;
              if (id.startsWith(PLAN_AUTO_FLOOR)) hit = b.kind === 'class' && Boolean(b.floor) && zoneKey(b.floor!) === zoneKey(id.slice(PLAN_AUTO_FLOOR.length));
              else if (id.startsWith(PLAN_AUTO_ZONE)) hit = b.kind === 'workshop' && Boolean(b.zone) && zoneKey(b.zone!) === zoneKey(id.slice(PLAN_AUTO_ZONE.length));
              else if (id === PLAN_AUTO_WORKSHOP) hit = b.kind === 'workshop' && !b.zone?.trim();
              else if (id === PLAN_AUTO_NONE) hit = b.kind === 'class' && !b.floor?.trim();
              if (hit) await tx.update(boards).set(b.kind === 'workshop' ? { zone: a.name } : { floor: a.name }).where(eq(boards.id, b.id));
            }
          }
        }
      }
      const kept = [...idOf.values()];
      await tx.delete(boardPlanAreas).where(and(eq(boardPlanAreas.schoolId, school), kept.length ? sql`${boardPlanAreas.id} not in (${sql.join(kept.map((k) => sql`${k}::uuid`), sql`, `)})` : sql`true`));
      const placed = new Set<string>();
      for (const p of body.boards) {
        if (!myBoards.has(p.id) || placed.has(p.id)) continue;
        const area = p.area ? idOf.get(p.area) : undefined;
        if (!area) continue;
        placed.add(p.id);
        await tx.update(boards).set({ plan: { areaId: area, x: p.x, y: p.y, vertical: p.vertical } }).where(eq(boards.id, p.id));
      }
      // Listede olmayan tahtalar plandan çıkar (Plana yerleştirilmemiş)
      const ids = [...placed];
      await tx.update(boards).set({ plan: null }).where(and(eq(boards.schoolId, school), ids.length ? sql`${boards.id} not in (${sql.join(ids.map((k) => sql`${k}::uuid`), sql`, `)})` : sql`true`));
    });
    await audit(req, 'update', 'Kat planı', null, `${body.areas.length} alan`);
    return { ok: true };
  });

  /**
   * Atölye alanının adını değiştirir: o alandaki bütün tahtalar ve kat planındaki aynı adlı alan birlikte yeni adı alır.
   * Yeni ad başka bir alanda varsa iki alan birleşir (tahtalar o alana geçer, boş kalan eski alan silinir).
   */
  app.post(`${base}/zones/rename`, manage, async (req) => {
    const body = parse(z.object({ from: z.string().trim().min(1).max(40), to: z.string().trim().min(1).max(40) }), req.body);
    const to = body.to.replace(/\s+/g, ' ');
    const school = req.ctx.schoolId;
    const rows = await db.select({ id: boards.id, zone: boards.zone, plan: boards.plan }).from(boards).where(and(eq(boards.schoolId, school), eq(boards.kind, 'workshop')));
    const hit = rows.filter((b) => b.zone && zoneKey(b.zone) === zoneKey(body.from));
    if (!hit.length) throw badRequest('Bu adda bir alan bulunamadı.');
    const areas = await db.select({ id: boardPlanAreas.id, name: boardPlanAreas.name, items: boardPlanAreas.items, imageUrl: boardPlanAreas.imageUrl }).from(boardPlanAreas).where(eq(boardPlanAreas.schoolId, school));
    const fromAreas = areas.filter((a) => zoneKey(a.name) === zoneKey(body.from));
    // Yalnızca büyük/küçük harf ya da boşluk değiştiyse birleşme yoktur, aynı alanın yazımı düzelir
    const same = zoneKey(to) === zoneKey(body.from);
    const target = same ? undefined : areas.find((a) => zoneKey(a.name) === zoneKey(to));
    // Birleşmede var olan alanın yazımı korunur
    const other = same ? undefined : rows.find((b) => b.zone && zoneKey(b.zone) === zoneKey(to))?.zone;
    const name = target?.name ?? other ?? to;
    await db.transaction(async (tx) => {
      for (const b of hit) {
        const moved = target && b.plan && fromAreas.some((a) => a.id === b.plan!.areaId) ? { ...b.plan, areaId: target.id } : b.plan;
        await tx.update(boards).set({ zone: name, plan: moved }).where(eq(boards.id, b.id));
      }
      for (const a of fromAreas) {
        // Birleşmede çizimi olmayan eski alan silinir; çizimi olan alan kaybolmasın diye kalır ve yeni adı alır
        if (target && !a.items.length && !a.imageUrl) await tx.delete(boardPlanAreas).where(eq(boardPlanAreas.id, a.id));
        else await tx.update(boardPlanAreas).set({ name }).where(eq(boardPlanAreas.id, a.id));
      }
    });
    await audit(req, 'update', 'Tahta alanı', null, `${body.from} → ${name}`);
    return { boards: hit.length, name, merged: Boolean(target || other) };
  });

  /** Kullanım raporu: kişi bilgisi yok; tahta tahta ve gün × ders saati (idare) */
  const reportRange = (req: FastifyRequest) => {
    const q = parse(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }), req.query ?? {});
    const today = zonedParts(nowFor(req), req.ctx.school.timezone).isoDate;
    const from = q.from ?? new Date(Date.parse(`${today}T12:00:00Z`) - 29 * 86400_000).toISOString().slice(0, 10);
    return { from, to: q.to ?? today };
  };
  app.get(`${base}/report`, manage, async (req) => {
    const { from, to } = reportRange(req);
    return boardUsageReport(db, req.ctx.schoolId, from, to);
  });
  app.get(`${base}/report.xlsx`, manage, async (req, reply) => {
    const { from, to } = reportRange(req);
    const r = await boardUsageReport(db, req.ctx.schoolId, from, to);
    const wb = newWorkbook();
    const ws = wb.addWorksheet('Tahta kullanımı');
    ws.columns = [
      { header: 'Tahta', width: 28 },
      { header: 'Derslerde açık (%)', width: 18 },
      { header: 'Açık (dakika)', width: 14 },
      { header: 'Ders (dakika)', width: 14 },
      { header: 'Açılma', width: 10 },
    ];
    styleHeader(ws);
    for (const b of r.boards) ws.addRow([b.name, b.share ?? '', b.openMin, b.lessonMin, b.opens]);
    ws.addRow([]);
    ws.addRow([`${from} – ${to}. Öğretmen adı içermez; derslerde tahtanın açık olduğu süreden hesaplanır.`]);
    const hw = wb.addWorksheet('Gün ve ders saati');
    const days = ['', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma'];
    hw.columns = [{ header: 'Gün', width: 14 }, ...r.periods.map((p) => ({ header: `${p}. ders (%)`, width: 12 }))];
    styleHeader(hw);
    for (let d = 1; d <= 5; d++) hw.addRow([days[d], ...r.periods.map((p) => r.heat.find((h) => h.weekday === d && h.periodNo === p)?.share ?? '')]);
    await audit(req, 'export', 'Akıllı tahta kullanım raporu', null, `${from} – ${to}`);
    return sendXlsx(reply, await toBuffer(wb), exportFileName('tahta-kullanimi', req.ctx.school.name));
  });

  /** Kattaki (ya da okuldaki) bütün tahtaları kilitle: idare ve bugünün nöbetçisi */
  app.post(`${base}/lock-all`, member, async (req) => {
    // zone: listedeki alan başlığı (atölye alanı; boş yazı: alanı girilmemiş atölyeler)
    const { floor, kind, zone } = parse(z.object({ floor: z.string().trim().max(40).nullable().optional(), kind: z.enum(['class', 'workshop']).nullable().optional(), zone: z.string().max(40).optional() }), req.body ?? {});
    const rows = await db.select().from(boards).where(eq(boards.schoolId, req.ctx.schoolId));
    const target = rows.filter((b) => (!floor || b.floor === floor) && (!kind || b.kind === kind) && (zone === undefined || (b.kind === 'workshop' && zoneKey(b.zone ?? '') === zoneKey(zone))));
    if (!boardAdmin(req)) {
      // Toplu kilitleme yalnızca idarenin ve o günün nöbetçisinin işi: tek tahtayı açmış olmak yetmez
      const t = req.ctx.teacherId;
      const day = t && target.length ? await boardDay(db, req.ctx.school as typeof schools.$inferSelect, target[0]!, nowFor(req)) : null;
      if (!t || !day?.dutyTeacherIds.includes(t)) throw forbidden('Bütün tahtaları yalnızca idare ve o günün nöbetçi öğretmenleri kilitler.');
    }
    for (const b of target) {
      await db.update(boards).set(lockedNow(b)).where(eq(boards.id, b.id));
      boardHub.send(b.id, { type: 'lock', reason: 'manual' });
      await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'lock', note: 'toplu' });
    }
    // Toplu kilitlemede doğrulama beklenmez: bağlı tahtalara komut gider, kapalı olanlar bağlanınca kilitlenir
    return { ok: true, count: target.length, online: target.filter((b) => boardHub.isOnline(b.id)).length };
  });

  /* ---------- Uzaktan kapatma (tahta 0.30.0) ---------- */

  /** Uzaktan kapatmayı bilen ilk tahta programı sürümü */
  const SHUTDOWN_FROM = '0.30.0';
  const isOpenNow = (b: Board, now: Date) => Boolean(b.unlockedUntil && b.unlockedUntil > now) || ((b.health ?? {}) as Record<string, unknown>).locked === false;
  const oldAgent = (b: Board) => !b.agentVersion || versionLess(b.agentVersion, SHUTDOWN_FROM);
  const nameOf = async (userId: string) => (await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, userId)))[0]?.fullName ?? null;

  /**
   * Komutu gönderir ve tahtanın sonucunu bekler (KURALLAR 3.8): "off" yalnızca tahta kapandığını bildirince;
   * "refused" tahta kapanmadı (neden: sınav, acil durum, güncelleme); "silent" komut gitti ama tahta bildirmedi.
   */
  async function shutdownOne(req: FastifyRequest, b: Board, by: string | null, bulk: boolean) {
    const wait = boardHub.awaitEvent(b.id, ['remote-off', 'remote-off-refused']);
    boardHub.send(b.id, { type: 'shutdown', by, bulk });
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'shutdown-cmd', note: bulk ? 'toplu' : null });
    const r = await wait;
    if (r?.action === 'remote-off') {
      await db.update(boards).set(lockedNow(b)).where(eq(boards.id, b.id));
      return { state: 'off' as const, reason: null };
    }
    if (r) return { state: 'refused' as const, reason: r.note };
    return { state: 'silent' as const, reason: null };
  }

  /** Tek tahtayı kapat: idare ve tahta sorumluları; öğretmen yalnızca kendi açtığı ve hâlâ açık olan tahtayı */
  app.post(`${base}/:id/shutdown`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (req) => {
    const b = await loadBoard(req);
    const now = nowFor(req);
    const mine = b.unlockedBy === req.ctx.userId && Boolean(b.unlockedUntil && b.unlockedUntil > now);
    if (!boardAdmin(req) && !mine) throw forbidden('Tahtayı idare ve tahtayı açan öğretmen ders sürerken kapatır.');
    const school = req.ctx.school as typeof schools.$inferSelect;
    if (school.emergency) throw badRequest('Acil durum sürerken tahta kapatılmaz.');
    if (!boardHub.isOnline(b.id)) throw badRequest('Tahta zaten kapalı ya da internete bağlı değil; kapatılamadı.');
    if (oldAgent(b)) throw badRequest('Tahtanın programı eski; uzaktan kapatma için tahta programını güncelleyin.');
    if (activeExam(b, now)) throw badRequest('Tahtada sınav sürüyor; sınav bitince kapatılabilir.');
    const r = await shutdownOne(req, b, await nameOf(req.ctx.userId), false);
    await audit(req, 'update', 'Akıllı tahta uzaktan kapatma', b.id, b.name);
    // confirmed: tahta kapandığını bildirdi; refused: tahta kapanmadı (neden reason'da); ikisi de değilse komut gitti
    return { ok: r.state !== 'refused', delivered: true, confirmed: r.state === 'off', refused: r.state === 'refused', reason: r.reason };
  });

  /**
   * Kattaki (ya da okuldaki) tahtaları kapat: yalnızca idare ve tahta sorumluları. Açık (derste kullanılan), sınavdaki,
   * bağlı olmayan ve programı eski tahtalar kapatılmaz, ayrı sayılır. preview: yalnızca sayılar (onayda yazılacak sayı);
   * count: onayda yazılan sayı, kapatılacak tahta sayısıyla tutmalı (bu arada değiştiyse yeniden onay istenir).
   */
  app.post(`${base}/shutdown-all`, { ...member, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req) => {
    if (!boardAdmin(req)) throw forbidden('Bütün tahtaları idare ve tahta sorumluları kapatır.');
    const { floor, kind, zone, preview, count } = parse(
      z.object({ floor: z.string().trim().max(40).nullable().optional(), kind: z.enum(['class', 'workshop']).nullable().optional(), zone: z.string().max(40).optional(), preview: z.boolean().optional(), count: z.number().int().min(0).optional() }),
      req.body ?? {},
    );
    const school = req.ctx.school as typeof schools.$inferSelect;
    if (school.emergency) throw badRequest('Acil durum sürerken tahtalar kapatılmaz.');
    const now = nowFor(req);
    const rows = await db.select().from(boards).where(eq(boards.schoolId, req.ctx.schoolId));
    const target = rows.filter((b) => (!floor || b.floor === floor) && (!kind || b.kind === kind) && (zone === undefined || (b.kind === 'workshop' && zoneKey(b.zone ?? '') === zoneKey(zone))));
    const offline: Board[] = [];
    const old: Board[] = [];
    const exam: Board[] = [];
    const open: Board[] = [];
    const eligible: Board[] = [];
    for (const b of target) {
      if (!boardHub.isOnline(b.id)) offline.push(b);
      else if (oldAgent(b)) old.push(b);
      else if (activeExam(b, now)) exam.push(b);
      else if (isOpenNow(b, now)) open.push(b);
      else eligible.push(b);
    }
    const skipped = { open: open.length, offline: offline.length, old: old.length, exam: exam.length };
    if (preview) return { ok: true, count: eligible.length, total: target.length, ...skipped };
    if (count !== eligible.length) throw badRequest(`Kapatılacak tahta sayısı değişti (şimdi ${eligible.length}). Yeniden deneyin.`);
    const by = await nameOf(req.ctx.userId);
    const results = await Promise.all(eligible.map((b) => shutdownOne(req, b, by, true)));
    const refusedReasons: Record<string, number> = {};
    for (const r of results) if (r.state === 'refused') refusedReasons[r.reason ?? 'bilinmiyor'] = (refusedReasons[r.reason ?? 'bilinmiyor'] ?? 0) + 1;
    await audit(req, 'update', 'Akıllı tahtaları toplu kapatma', null, `${eligible.length} tahta`);
    return {
      ok: true,
      sent: eligible.length,
      off: results.filter((r) => r.state === 'off').length,
      silent: results.filter((r) => r.state === 'silent').length,
      refused: results.filter((r) => r.state === 'refused').length,
      refusedReasons,
      ...skipped,
    };
  });

  /** +2 dk: açık tahtada, açabilen kişi; kilitlenmeye 1 dk kala açılır, dersin bitişinden en çok 10 dk sonrasına kadar */
  app.post(`${base}/:id/extend`, member, async (req) => {
    const b = await loadBoard(req);
    const school = req.ctx.school as typeof schools.$inferSelect;
    const now = nowFor(req);
    if (!b.unlockedUntil || b.unlockedUntil <= now || !b.lessonEnd) throw badRequest('Tahta açık değil.');
    const day = await boardDay(db, school, b, now);
    const allowed = boardAdmin(req) || accessFor(day, b, actorOf(req)).allowed || (req.ctx.teacherId && b.unlockedBy === req.ctx.userId);
    if (!allowed) throw forbidden('Bu tahtanın süresini uzatma yetkiniz yok.');
    if (!extendOpen(b.unlockedUntil.getTime(), now.getTime(), BOARD_EXTEND_GRACE_SEC)) throw badRequest(EXTEND_TOO_EARLY);
    const cur = zonedParts(b.unlockedUntil, school.timezone);
    const hhmm = `${String(cur.hour).padStart(2, '0')}:${String(cur.minute).padStart(2, '0')}`;
    const next = todayAt(now, school.timezone, extendUntil(hhmm, b.lessonEnd));
    await db.update(boards).set({ unlockedUntil: next }).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'unlock', until: next.toISOString(), by: null, lessonEnd: b.lessonEnd });
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'extend' });
    return { ok: true, until: next.toISOString() };
  });

  /* ---------- Sınav sayacı ---------- */
}
