import { and, desc, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import { classDisplayName, freeSpot, mainClassProgram, schoolSettingsSchema, sharedRoomLabels, zoneKey } from '@okulpano/shared';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { audit, UUID_RE } from '../../context.ts';
import { boardEnrollKeys, boardEvents, boardPairings, boardPlanAreas, boards, classGroups, schools } from '../../db/schema.ts';
import type { Board } from '../../lib/boards.ts';
import { boardHub, offlineCode } from '../../lib/boards.ts';
import { canFinish, setupView, SETUP_LATER_OK, SETUP_MANUAL, type BoardSetup } from '../../lib/boardSetup.ts';
import { pairingCode, sha256 } from '../../lib/crypto.ts';
import { badRequest, forbidden, notFound, parse } from '../../lib/errors.ts';
import { beepWav } from '../../lib/beepWav.ts';
import { GRUB_PASSWORD_HELP, GRUB_PASSWORD_RE, grubHash } from '../../lib/grubHash.ts';
import { boardSchema, versionLess } from './common.ts';
import type { Ctx } from './context.ts';

/** Bu sürümden başlayarak tahta ses denemesinde sesi kapalıysa açar ("beep") */
const SOUND_TEST_FROM = '0.24.1';

export function setupRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, voiceClips, secretOf, nowFor, base, member, manage, boardAdmin, loadBoard, toPublic, placeOf } = ctx;

  const ENROLL_KEEP_DAYS = 7;
  app.get(`${base}/enroll-keys`, manage, async (req) => {
    return db
      .select({ id: boardEnrollKeys.id, expiresAt: boardEnrollKeys.expiresAt, used: boardEnrollKeys.used, createdAt: boardEnrollKeys.createdAt })
      .from(boardEnrollKeys)
      .where(and(eq(boardEnrollKeys.schoolId, req.ctx.schoolId), isNull(boardEnrollKeys.revokedAt), gt(boardEnrollKeys.expiresAt, new Date())))
      .orderBy(desc(boardEnrollKeys.createdAt));
  });

  /** Anahtar yalnızca bir kez gösterilir (sunucuda özeti tutulur) */
  app.post(`${base}/enroll-keys`, manage, async (req, reply) => {
    const raw = pairingCode() + pairingCode().slice(0, 6) + pairingCode().slice(0, 4);
    const key = raw.slice(0, 12);
    const expiresAt = new Date(Date.now() + ENROLL_KEEP_DAYS * 86400_000);
    const [row] = await db.insert(boardEnrollKeys).values({ schoolId: req.ctx.schoolId, keyHash: sha256(key), createdBy: req.ctx.userId, expiresAt }).returning({ id: boardEnrollKeys.id });
    await audit(req, 'create', 'Tahta kurulum anahtarı', row!.id, '');
    return reply.status(201).send({ id: row!.id, key: `${key.slice(0, 4)}-${key.slice(4, 8)}-${key.slice(8, 12)}`, expiresAt });
  });

  app.delete(`${base}/enroll-keys/:keyId`, manage, async (req, reply) => {
    const { keyId } = req.params as { keyId: string };
    if (!UUID_RE.test(keyId)) throw notFound();
    await db.update(boardEnrollKeys).set({ revokedAt: new Date() }).where(and(eq(boardEnrollKeys.id, keyId), eq(boardEnrollKeys.schoolId, req.ctx.schoolId)));
    return reply.status(204).send();
  });

  /* ---------- Programı kaldırma ---------- */

  /** Uzaktan kaldır: tahta açıksa hemen, kapalıysa açılınca kaldırır (idare) */
  app.post(`${base}/:id/remove`, member, async (req) => {
    if (!boardAdmin(req)) throw forbidden('Programı tahtadan idare ve tahta sorumluları kaldırır.');
    const b = await loadBoard(req);
    await db.update(boards).set({ removeRequestedAt: new Date() }).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'remove' });
    await audit(req, 'delete', 'Akıllı tahta programı', b.id, b.name);
    return { ok: true, online: boardHub.isOnline(b.id) };
  });

  /** Kaldırma kodu: internet yoksa tahtadaki "kod gir" alanına yazılır (idare; 30 sn) */
  app.post(`${base}/:id/remove-code`, member, async (req) => {
    if (!boardAdmin(req)) throw forbidden('Kaldırma kodunu idare ve tahta sorumluları alır.');
    const b = await loadBoard(req);
    const secret = secretOf(b);
    if (!secret) throw badRequest('Tahta eşleşmemiş.');
    await db.insert(boardEvents).values({ schoolId: b.schoolId, boardId: b.id, userId: req.ctx.userId, action: 'remove-code' });
    return { code: offlineCode(secret, 'remove', nowFor(req).getTime()) };
  });

  /** Tahta adı (krokideki kod) okulda tektir (büyük-küçük harf ayrımı yok); boşsa null */
  /**
   * Görünen ad: sınıf tahtasında sınıfın adı (ana programın öneki yazılmaz, KURALLAR 3.6); sınıf seçilmediyse eski ad ya
   * da "Sınıf tahtası". Atölyede yazılan atölye/laboratuvar adı zorunludur.
   */
  async function displayNameFor(req: FastifyRequest, kind: 'class' | 'workshop', classGroupId: string | null, raw: string | undefined, prev: string | null) {
    if (kind === 'workshop') {
      const name = raw?.trim().replace(/\s+/g, ' ') || (raw === undefined ? prev : null);
      if (!name) throw badRequest(`${sharedRoomLabels(req.ctx.school.name, req.ctx.school.settings?.schoolType).one} adını yazın.`);
      return name;
    }
    if (classGroupId) {
      const names = await db.select({ id: classGroups.id, name: classGroups.name }).from(classGroups).where(eq(classGroups.schoolId, req.ctx.schoolId));
      const own = names.find((c) => c.id === classGroupId)?.name;
      if (own) return classDisplayName(own, mainClassProgram(names.map((c) => c.name)));
    }
    return prev || 'Sınıf tahtası';
  }

  async function placeNameFor(req: FastifyRequest, raw: string | null | undefined, selfId: string | null) {
    const name = raw?.trim().replace(/\s+/g, ' ') || null;
    if (!name) return null;
    const same = await db
      .select({ id: boards.id })
      .from(boards)
      .where(and(eq(boards.schoolId, req.ctx.schoolId), sql`lower(${boards.placeName}) = ${name.toLocaleLowerCase('tr')}`));
    if (same.some((x) => x.id !== selfId)) throw badRequest(`“${name}” tahta adı başka bir tahtada kullanılıyor.`);
    return name;
  }

  /** Atölye alanı: okulda aynı alan başka yazımla girildiyse (ör. "atölye binası") o yazım kullanılır; boşsa null */
  async function zoneFor(req: FastifyRequest, raw: string | null | undefined) {
    const name = raw?.trim().replace(/\s+/g, ' ') || null;
    if (!name) return null;
    const rows = await db.selectDistinct({ zone: boards.zone }).from(boards).where(and(eq(boards.schoolId, req.ctx.schoolId), isNotNull(boards.zone)));
    return rows.find((r) => r.zone && zoneKey(r.zone) === zoneKey(name))?.zone ?? name;
  }

  /**
   * Elle kurulmuş kat planında tahtanın yeri: atölye alanının, sınıf katının adıyla aynı alanda boş bir yere konur. Atölye
   * alanı planda yoksa bu adla yeni alan açılır; sınıfın katı adında alan yoksa tahta "Yerleştirilmemiş"te kalır. Plan
   * hiç düzenlenmemiş okulda bir şey yazılmaz (plan katlara ve alanlara göre kendiliğinden kurulur). Panelde elle başka
   * bir alana taşınmış tahtaya, alanı ya da katı değişmedikçe dokunulmaz.
   */
  async function autoPlace(b: Board, before: Board | null): Promise<Board> {
    const target = (b.kind === 'workshop' ? b.zone : b.floor)?.trim();
    const areas = await db.select().from(boardPlanAreas).where(eq(boardPlanAreas.schoolId, b.schoolId));
    if (!areas.length) return b;
    const current = b.plan ? areas.find((a) => a.id === b.plan!.areaId) : undefined;
    if (current && target && zoneKey(current.name) === zoneKey(target)) return b;
    // Tahta eski alanının ya da katının adındaki alanda duruyorsa yeni yerine taşınır; gidecek yer yoksa plandan çıkar
    const prev = before ? (before.kind === 'workshop' ? before.zone : before.floor) : null;
    const followsPrev = Boolean(current && prev && zoneKey(current.name) === zoneKey(prev));
    const unplace = async () => (await db.update(boards).set({ plan: null }).where(eq(boards.id, b.id)).returning())[0] ?? b;
    // Alan ya da kat değişmediyse panelde elle verilen yer korunur; değiştiyse tahta yeni alanına gider
    const changed = !before || zoneKey(prev ?? '') !== zoneKey(target ?? '');
    if (current && !changed) return b;
    if (!target) return followsPrev ? unplace() : b;
    let area = areas.find((a) => zoneKey(a.name) === zoneKey(target));
    if (!area) {
      if (b.kind !== 'workshop') return followsPrev ? unplace() : b;
      [area] = await db
        .insert(boardPlanAreas)
        .values({ schoolId: b.schoolId, name: target, color: 'fuchsia', doors: [{ x: 0, y: 50, vertical: true }], sort: Math.max(0, ...areas.map((a) => a.sort)) + 1 })
        .returning();
    }
    const others = await db.select({ id: boards.id, plan: boards.plan }).from(boards).where(eq(boards.schoolId, b.schoolId));
    const spots = others.filter((o) => o.id !== b.id && o.plan?.areaId === area!.id).map((o) => o.plan!);
    const [placed] = await db.update(boards).set({ plan: { areaId: area!.id, ...freeSpot(spots) } }).where(eq(boards.id, b.id)).returning();
    return placed ?? b;
  }

  /** Tahtada görünen 6 haneli kodla eşleştirme */
  app.post(`${base}/pair`, manage, async (req, reply) => {
    const body = parse(boardSchema.extend({ code: z.string().trim().toUpperCase().length(6, 'Tahtadaki 6 haneli kodu girin.') }), req.body);
    const [pairing] = await db.select().from(boardPairings).where(and(eq(boardPairings.code, body.code), isNull(boardPairings.boardId), gt(boardPairings.expiresAt, new Date())));
    if (!pairing) throw badRequest('Kod bulunamadı ya da süresi doldu. Tahtadaki güncel kodu girin.');
    const place = placeOf(body);
    const [inserted] = await db
      .insert(boards)
      .values({
        schoolId: req.ctx.schoolId,
        ...place,
        name: await displayNameFor(req, place.kind, place.classGroupId, body.name, null),
        floor: body.floor || null,
        zone: place.kind === 'workshop' ? await zoneFor(req, body.zone) : null,
        placeName: await placeNameFor(req, body.placeName, null),
        breakExempt: body.breakExempt ?? false,
        ...(body.volumeMax !== undefined ? { volumeMax: body.volumeMax } : {}),
        ...(body.noiseOff !== undefined ? { noiseOff: body.noiseOff } : {}),
        ...(body.panoOff !== undefined ? { panoOff: body.panoOff } : {}),
        channel: schoolSettingsSchema.parse(req.ctx.school.settings ?? {}).boardChannel,
      })
      .returning();
    const board = await autoPlace(inserted!, null);
    await db.update(boardPairings).set({ boardId: board!.id }).where(eq(boardPairings.id, pairing.id));
    await audit(req, 'create', 'Akıllı tahta', board!.id, board!.name);
    return reply.status(201).send((await toPublic([board!], req))[0]);
  });

  app.put(`${base}/:id`, manage, async (req) => {
    const b = await loadBoard(req);
    const body = parse(boardSchema, req.body);
    const place = body.kind !== undefined || body.classGroupId !== undefined ? placeOf(body) : null;
    const kind = place?.kind ?? b.kind;
    const name = await displayNameFor(req, kind, place ? place.classGroupId : b.classGroupId, body.name, b.kind === kind ? b.name : null);
    const [saved] = await db
      .update(boards)
      .set({
        name,
        needsSetup: false,
        ...(place ?? {}),
        ...(kind === 'class' ? { zone: null } : body.zone !== undefined ? { zone: await zoneFor(req, body.zone) } : {}),
        ...(body.floor !== undefined ? { floor: body.floor || null } : {}),
        ...(body.placeName !== undefined ? { placeName: await placeNameFor(req, body.placeName, b.id) } : {}),
        ...(body.breakExempt !== undefined ? { breakExempt: body.breakExempt } : {}),
        ...(body.volumeMax !== undefined ? { volumeMax: body.volumeMax } : {}),
        ...(body.noiseOff !== undefined ? { noiseOff: body.noiseOff } : {}),
        ...(body.panoOff !== undefined ? { panoOff: body.panoOff } : {}),
      })
      .where(eq(boards.id, b.id))
      .returning();
    const updated = await autoPlace(saved!, b);
    await audit(req, 'update', 'Akıllı tahta', b.id, name);
    boardHub.send(b.id, { type: 'plan' });
    return (await toPublic([updated!], req))[0];
  });

  /* ---------- İlk kurulum kontrol listesi (tasarım B) ---------- */

  /** Elle işaretlenen adım: güvenlik adımları "Tamam" ya da "Sonra"; denemeler yalnızca "Tamam"; null geri alır */
  app.put(`${base}/:id/setup`, manage, async (req) => {
    const b = await loadBoard(req);
    const body = parse(z.object({ item: z.enum(SETUP_MANUAL), value: z.enum(['ok', 'later']).nullable() }), req.body);
    if (body.value === 'later' && !SETUP_LATER_OK.includes(body.item)) throw badRequest('Bu adım sonraya bırakılamaz.');
    const cur = (b.setup ?? {}) as BoardSetup;
    const items = { ...(cur.items ?? {}) };
    if (body.value) items[body.item] = body.value;
    else delete items[body.item];
    const [updated] = await db.update(boards).set({ setup: { ...cur, items } }).where(eq(boards.id, b.id)).returning();
    return (await toPublic([updated!], req))[0];
  });

  /* ---------- Açılış menüsü (GRUB) şifresi (isteğe bağlı) ---------- */

  const grubPassword = z.string().regex(GRUB_PASSWORD_RE, GRUB_PASSWORD_HELP);
  const refreshAll = async (schoolId: string) => {
    const rows = await db.select({ id: boards.id }).from(boards).where(eq(boards.schoolId, schoolId));
    for (const r of rows) boardHub.send(r.id, { type: 'plan' });
  };

  /** Okulun seçimi: şifre konduysa bütün tahtalara kendiliğinden kurulur (şifrenin kendisi gösterilmez) */
  app.get(`${base}/grub`, manage, async (req) => ({ set: Boolean(req.ctx.school.boardGrubHash) }));

  /** "Şifre koy" (yeni şifre) ya da "Kullanma" (null): sunucuda yalnızca GRUB özeti tutulur */
  app.put(`${base}/grub`, { ...manage, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const body = parse(z.object({ password: grubPassword.nullable() }), req.body);
    const hash = body.password ? grubHash(body.password) : null;
    await db.update(schools).set({ boardGrubHash: hash }).where(eq(schools.id, req.ctx.schoolId));
    await audit(req, 'update', 'Tahta açılış menüsü şifresi', req.ctx.schoolId, hash ? 'Şifre konuldu' : 'Kullanılmıyor');
    await refreshAll(req.ctx.schoolId);
    return { set: Boolean(hash) };
  });

  /**
   * Kurulum sihirbazındaki isteğe bağlı adım: bu tahtaya şifre koy ya da adımı atla. Okulun şifresi varsa o kullanılır
   * (tahtaya özel şifre okulunkini geçmez; bkz. plan).
   */
  app.put(`${base}/:id/grub`, { ...manage, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const b = await loadBoard(req);
    const body = parse(z.union([z.object({ password: grubPassword }), z.object({ skip: z.boolean() })]), req.body);
    const cur = (b.setup ?? {}) as BoardSetup;
    const patch =
      'password' in body
        ? { grubHash: grubHash(body.password), setup: { ...cur, grubSkip: false } }
        : { ...(body.skip ? { grubHash: null } : {}), setup: { ...cur, grubSkip: body.skip } };
    const [updated] = await db.update(boards).set(patch).where(eq(boards.id, b.id)).returning();
    if ('password' in body) await audit(req, 'update', 'Tahta açılış menüsü şifresi', b.id, b.name);
    boardHub.send(b.id, { type: 'plan' });
    return (await toPublic([updated!], req))[0];
  });

  /**
   * Ses denemesi: tahta üç kez uyarı sesi çalar ve bandında "Ses denemesi" yazar; telefonda "Duydum" işaretlenir.
   * Ses, sesli anons gibi kayıt olarak gönderilir: anonsu çalabilen her tahta sürümü bunu da çalar (uyarı sesi
   * yalnızca 0.20 ve sonrasında vardı, kararlı kanaldaki eski sürümler sessiz kalıyordu). 0.24.1 ve sonrası
   * "beep" ile sesi kapalıysa açar ve kayıt inmezse kendi uyarı sesini çalar.
   */
  app.post(`${base}/:id/setup/sound`, { ...manage, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const b = await loadBoard(req);
    if (!boardHub.isOnline(b.id)) throw badRequest('Tahta şu an bağlı değil.');
    const id = randomBytes(12).toString('base64url');
    voiceClips.set(id, { data: beepWav(), ext: 'wav', boards: new Set([b.id]), expires: Date.now() + 10 * 60_000 });
    for (const [k, v] of voiceClips) if (v.expires < Date.now()) voiceClips.delete(k);
    const beep = !b.agentVersion || !versionLess(b.agentVersion, SOUND_TEST_FROM);
    boardHub.send(b.id, { type: 'notice', text: 'Ses denemesi', full: false, seconds: 20, by: null, voice: `${id}.wav`, beep });
    return { ok: true };
  });

  /** Kurulumu bitir: zorunlu adımlar tamamsa; "Sonra" denenler panelde "Kurulum eksik" olarak kalır */
  app.post(`${base}/:id/setup/finish`, manage, async (req) => {
    const b = await loadBoard(req);
    const why = canFinish(setupView(b, boardHub.isOnline(b.id), Boolean(req.ctx.school.boardGrubHash)));
    if (why) throw badRequest(why);
    const cur = (b.setup ?? {}) as BoardSetup;
    const [updated] = await db.update(boards).set({ setup: { ...cur, legacy: false, doneAt: new Date().toISOString() } }).where(eq(boards.id, b.id)).returning();
    await audit(req, 'update', 'Akıllı tahta kurulumu', b.id, b.name);
    return (await toPublic([updated!], req))[0];
  });

  app.delete(`${base}/:id`, manage, async (req, reply) => {
    const b = await loadBoard(req);
    await db.delete(boards).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'lock', reason: 'key' });
    await audit(req, 'delete', 'Akıllı tahta', b.id, b.name);
    return reply.status(204).send();
  });

  /** Anahtarı yenile: eski anahtar ve karekod sırrı geçersiz olur, tahta yeniden eşleştirilir */
  app.post(`${base}/:id/reset`, manage, async (req) => {
    const b = await loadBoard(req);
    await db.update(boards).set({ tokenHash: null, secret: null, unlockedUntil: null, unlockedBy: null }).where(eq(boards.id, b.id));
    boardHub.send(b.id, { type: 'lock', reason: 'key' });
    await audit(req, 'update', 'Akıllı tahta anahtarı', b.id, b.name);
    return { ok: true };
  });
}
