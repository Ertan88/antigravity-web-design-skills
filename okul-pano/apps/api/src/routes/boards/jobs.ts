import {
  BOARD_APPS,
  BOARD_APP_IDS,
  BOARD_DEB_MAX_MB,
  BOARD_DEB_MIN_VERSION,
  BOARD_JOB_INFO,
  BOARD_OSUPDATE_MIN_VERSION,
  BOARD_PACKAGE_MIN_VERSION,
  BOARD_PACKAGE_RE,
} from '@okulpano/shared';
import { and, asc, desc, eq, exists, gte, inArray, isNull, lt, ne, notInArray, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { audit, UUID_RE } from '../../context.ts';
import { boardDebs, boardJobResults, boardJobs, boards } from '../../db/schema.ts';
import { boardHub } from '../../lib/boards.ts';
import { saveDeb } from '../../lib/boardDebs.ts';
import { encryptSecret } from '../../lib/crypto.ts';
import { badRequest, forbidden, HttpError, notFound, parse } from '../../lib/errors.ts';
import { PKG_CHECK_WAIT_MS, PKG_CHECK_KEEP_MS, pkgChecks, DEB_KEEP_DAYS, JOB_HISTORY_DAYS, versionLess, boardLink } from './common.ts';
import type { Ctx } from './context.ts';

export function jobsRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, base, manage, jobKey, forgetSecret, forgetDeb } = ctx;

  const INSTALLER_ONLY = 'Programı okul müdürü, müdür yardımcıları ve tahta sorumluları kurar ya da kaldırır.';
  const pkgName = z
    .string()
    .trim()
    .toLowerCase()
    .regex(BOARD_PACKAGE_RE, 'Paket adı geçersiz. Paket deposundaki adı yazın (ör. inkscape).')
    .refine((v) => v !== 'okulyayin-tahta', 'Tahta programı buradan kurulup kaldırılmaz.');
  const jobSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('app'), app: z.enum(BOARD_APP_IDS), floor: z.string().trim().max(40).nullable().optional() }),
    z.object({ kind: z.literal('package'), pkg: pkgName, floor: z.string().trim().max(40).nullable().optional() }),
    z.object({ kind: z.literal('remove'), pkg: pkgName, floor: z.string().trim().max(40).nullable().optional() }),
    /** boardId: önce yalnızca bu tahtaya (deneme kurulumu); yoksa bütün tahtalara ya da kata */
    z.object({ kind: z.literal('deb'), debId: z.uuid(), boardId: z.uuid().nullable().optional(), floor: z.string().trim().max(40).nullable().optional() }),
    z.object({
      kind: z.literal('wifi'),
      ssid: z.string().trim().min(1, 'Ağ adını yazın.').max(32, 'Ağ adı en çok 32 karakter olabilir.'),
      password: z.string().min(8, 'Wi-Fi şifresi en az 8 karakter olmalı.').max(63, 'Wi-Fi şifresi en çok 63 karakter olabilir.'),
      floor: z.string().trim().max(40).nullable().optional(),
    }),
    /** Pardus güncellemeleri: boardId verilirse yalnızca o tahtada (deneme); yoksa denemesi başarılı olduktan sonra bütün tahtalarda */
    z.object({ kind: z.literal('osupdate'), boardId: z.uuid().nullable().optional(), floor: z.string().trim().max(40).nullable().optional() }),
    z.object({ kind: z.literal('homepage'), url: z.string().trim().min(4).max(500), floor: z.string().trim().max(40).nullable().optional() }),
    z.object({ kind: z.literal('shortcut'), name: z.string().trim().min(2, 'Kısayolun adını yazın.').max(40), url: z.string().trim().min(4).max(500), floor: z.string().trim().max(40).nullable().optional() }),
  ]);

  /**
   * Toplu işler: yalnızca bitmemiş işler (bekleyen ya da hata veren tahtası olan) ve denemesi bitip bütün tahtalara
   * gönderilmeyi bekleyenler (`offer`). Biten tahtalar burada listelenmez; Geçmiş sekmesinde görünür.
   */
  app.get(`${base}/jobs`, manage, async (req) => {
    const since = new Date(Date.now() - DEB_KEEP_DAYS * 86400_000);
    const jobs = await db
      .select()
      .from(boardJobs)
      .where(
        and(
          eq(boardJobs.schoolId, req.ctx.schoolId),
          or(
            exists(db.select({ x: sql`1` }).from(boardJobResults).where(and(eq(boardJobResults.jobId, boardJobs.id), ne(boardJobResults.status, 'done')))),
            and(inArray(boardJobs.kind, ['deb', 'osupdate']), gte(boardJobs.createdAt, since)),
          ),
        ),
      )
      .orderBy(desc(boardJobs.createdAt));
    const results = jobs.length
      ? await db
          .select({ jobId: boardJobResults.jobId, boardId: boardJobResults.boardId, boardName: boards.name, status: boardJobResults.status, error: boardJobResults.error, updatedAt: boardJobResults.updatedAt })
          .from(boardJobResults)
          .innerJoin(boards, eq(boards.id, boardJobResults.boardId))
          .where(inArray(boardJobResults.jobId, jobs.map((j) => j.id)))
      : [];
    const debIds = new Set((await db.select({ id: boardDebs.id }).from(boardDebs).where(eq(boardDebs.schoolId, req.ctx.schoolId))).map((d) => d.id));
    const doneOf = (id: string) => results.some((r) => r.jobId === id && r.status === 'done');
    // Aynı dosyanın (ya da Pardus güncellemesinin) en yeni gönderimi biten bir denemeyse sıra bütün tahtalardadır
    const seen = new Set<string>();
    const offers = new Set<string>();
    for (const j of jobs) {
      if (j.kind !== 'deb' && j.kind !== 'osupdate') continue;
      const k = j.kind === 'deb' ? (j.params.debId ?? '') : 'osupdate';
      if (seen.has(k)) continue;
      if (j.params.pilot && !doneOf(j.id)) continue;
      seen.add(k);
      if (j.params.pilot && j.createdAt >= since && (j.kind === 'osupdate' || debIds.has(k))) offers.add(j.id);
    }
    return jobs
      .map((j) => {
        const rows = results.filter((r) => r.jobId === j.id && r.status !== 'done').sort((a, b) => a.boardName.localeCompare(b.boardName, 'tr', { numeric: true }));
        return {
          id: j.id,
          kind: j.kind,
          app: j.kind === 'app' ? j.params.app : null,
          debId: j.kind === 'deb' ? (j.params.debId ?? null) : null,
          pilot: j.kind === 'deb' || j.kind === 'osupdate' ? (j.params.pilot ?? null) : null,
          offer: offers.has(j.id),
          label: j.label,
          floor: j.floor,
          createdAt: j.createdAt.toISOString(),
          pending: rows.filter((r) => r.status === 'pending').length,
          failed: rows.filter((r) => r.status === 'failed').length,
          boards: rows.map((r) => ({ boardId: r.boardId, name: r.boardName, status: r.status, error: r.error, at: r.updatedAt.toISOString() })),
        };
      })
      .filter((j) => j.boards.length || j.offer);
  });

  /** Geçmiş: biten kurulumlar, gönderim gönderim (1 yıl). group: os (Pardus), deb, other (program ve ayarlar) */
  app.get(`${base}/jobs/history`, manage, async (req) => {
    const { group } = parse(z.object({ group: z.enum(['os', 'deb', 'other']) }), req.query);
    const old = new Date(Date.now() - JOB_HISTORY_DAYS * 86400_000);
    const mine = db.select({ id: boardJobs.id }).from(boardJobs).where(eq(boardJobs.schoolId, req.ctx.schoolId));
    await db.delete(boardJobResults).where(and(inArray(boardJobResults.jobId, mine), eq(boardJobResults.status, 'done'), lt(boardJobResults.updatedAt, old)));
    const jobs = await db
      .select()
      .from(boardJobs)
      .where(
        and(
          eq(boardJobs.schoolId, req.ctx.schoolId),
          group === 'os' ? eq(boardJobs.kind, 'osupdate') : group === 'deb' ? eq(boardJobs.kind, 'deb') : notInArray(boardJobs.kind, ['osupdate', 'deb']),
          exists(db.select({ x: sql`1` }).from(boardJobResults).where(and(eq(boardJobResults.jobId, boardJobs.id), eq(boardJobResults.status, 'done')))),
        ),
      )
      .orderBy(desc(boardJobs.createdAt))
      .limit(200);
    const results = jobs.length
      ? await db
          .select({ jobId: boardJobResults.jobId, boardId: boardJobResults.boardId, name: boards.name, note: boardJobResults.note, at: boardJobResults.updatedAt })
          .from(boardJobResults)
          .innerJoin(boards, eq(boards.id, boardJobResults.boardId))
          .where(and(inArray(boardJobResults.jobId, jobs.map((j) => j.id)), eq(boardJobResults.status, 'done')))
      : [];
    return jobs.map((j) => ({
      id: j.id,
      kind: j.kind,
      label: j.label,
      pilot: j.kind === 'deb' || j.kind === 'osupdate' ? (j.params.pilot ?? null) : null,
      floor: j.floor,
      createdAt: j.createdAt.toISOString(),
      boards: results
        .filter((r) => r.jobId === j.id)
        .sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true }))
        .map((r) => ({
          boardId: r.boardId,
          name: r.name,
          // Geçmişte "yeniden başlatılacak" yazmaz: o an geçmiştir
          note: r.note?.replace(' · yeniden başlatılacak', '') ?? null,
          /** Güncelleme yoktu: tahta zaten günceldi */
          upToDate: Boolean(r.note?.startsWith('Güncelleme yoktu')),
          at: r.at.toISOString(),
        })),
    }));
  });

  app.post(`${base}/jobs`, { ...manage, config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (req, reply) => {
    const body = parse(jobSchema, req.body);
    let params: Record<string, string>;
    let label: string;
    if ((body.kind === 'package' || body.kind === 'remove' || body.kind === 'deb' || body.kind === 'osupdate') && !req.ctx.boardInstaller) throw forbidden(INSTALLER_ONLY);
    if (body.kind === 'app') {
      params = { app: body.app };
      label = BOARD_APPS.find((a) => a.id === body.app)!.name;
    } else if (body.kind === 'package' || body.kind === 'remove') {
      params = { pkg: body.pkg };
      label = body.pkg;
    } else if (body.kind === 'deb') {
      const [d] = await db.select().from(boardDebs).where(eq(boardDebs.id, body.debId));
      if (!d || !d.sha256 || (d.schoolId && d.schoolId !== req.ctx.schoolId)) throw notFound('Dosya bulunamadı. Yeniden yükleyin.');
      params = { debId: d.id, sha256: d.sha256 };
      label = d.schoolId ? `${d.pkg ?? d.fileName}${d.version ? ` ${d.version}` : ''}` : d.name;
      if (d.schoolId) {
        const ins = d.inspection as { ok?: boolean } | null;
        if (!ins?.ok) throw badRequest('Önce dosyayı bir tahtada deneyin.');
        if (body.boardId) {
          const [b] = await db.select({ id: boards.id, name: boards.name }).from(boards).where(and(eq(boards.id, body.boardId), eq(boards.schoolId, req.ctx.schoolId)));
          if (!b) throw notFound('Tahta bulunamadı.');
          params.pilot = b.name;
        } else {
          // Bütün tahtalara: önce bir tahtaya kurulmuş ve orada denenmiş olmalı
          const [tried] = await db
            .select({ b: boardJobResults.boardId })
            .from(boardJobResults)
            .innerJoin(boardJobs, eq(boardJobs.id, boardJobResults.jobId))
            .where(and(eq(boardJobs.schoolId, req.ctx.schoolId), eq(boardJobs.kind, 'deb'), sql`${boardJobs.params}->>'debId' = ${d.id}`, eq(boardJobResults.status, 'done')))
            .limit(1);
          if (!tried) throw badRequest('Önce dosyayı bir tahtaya kurup orada deneyin.');
        }
      }
    } else if (body.kind === 'osupdate') {
      params = {};
      label = 'Pardus güncellemeleri';
      if (body.boardId) {
        const [b] = await db.select({ id: boards.id, name: boards.name, agentVersion: boards.agentVersion }).from(boards).where(and(eq(boards.id, body.boardId), eq(boards.schoolId, req.ctx.schoolId)));
        if (!b) throw notFound('Tahta bulunamadı.');
        if (!b.agentVersion || versionLess(b.agentVersion, BOARD_OSUPDATE_MIN_VERSION)) throw badRequest(`Bu tahtada tahta programı ${BOARD_OSUPDATE_MIN_VERSION} ya da daha yeni olmalı.`);
        params.pilot = b.name;
      } else {
        // Bütün tahtalara: son 14 günde bir tahtada denenmiş ve sorunsuz bitmiş olmalı
        const [tried] = await db
          .select({ b: boardJobResults.boardId })
          .from(boardJobResults)
          .innerJoin(boardJobs, eq(boardJobs.id, boardJobResults.jobId))
          .where(and(eq(boardJobs.schoolId, req.ctx.schoolId), eq(boardJobs.kind, 'osupdate'), eq(boardJobResults.status, 'done'), sql`${boardJobs.createdAt} > now() - interval '14 days'`))
          .limit(1);
        if (!tried) throw badRequest('Önce güncellemeyi bir tahtada deneyin.');
      }
    } else if (body.kind === 'wifi') {
      params = { ssid: body.ssid, password: encryptSecret(body.password, jobKey()) };
      label = body.ssid;
    } else {
      const href = boardLink(body.url);
      if (!href) throw badRequest('Geçerli bir site adresi yazın (ör. eba.gov.tr).');
      params = body.kind === 'shortcut' ? { name: body.name.replace(/[\r\n]/g, ' '), url: href } : { url: href };
      label = body.kind === 'shortcut' ? body.name : new URL(href).host;
    }
    const pilotId = (body.kind === 'deb' || body.kind === 'osupdate') && params.pilot ? body.boardId : null;
    const targets = (await db.select({ id: boards.id, floor: boards.floor, agentVersion: boards.agentVersion }).from(boards).where(eq(boards.schoolId, req.ctx.schoolId)))
      .filter((b) => (pilotId ? b.id === pilotId : !body.floor || b.floor === body.floor))
      // Pardus güncellemesini eski tahta programı yapamaz: o tahtalar atlanır (programı güncellenince yeniden gönderilir)
      .filter((b) => body.kind !== 'osupdate' || (b.agentVersion && !versionLess(b.agentVersion, BOARD_OSUPDATE_MIN_VERSION)));
    if (!targets.length && body.kind === 'osupdate') throw badRequest(`Tahta programı ${BOARD_OSUPDATE_MIN_VERSION} ya da daha yeni olan tahta yok. Önce tahta programını güncelleyin.`);
    if (!targets.length) throw badRequest('Kurulacak tahta yok.');
    const [job] = await db.insert(boardJobs).values({ schoolId: req.ctx.schoolId, kind: body.kind, params, label, floor: body.floor || null, createdBy: req.ctx.userId }).returning({ id: boardJobs.id });
    await db.insert(boardJobResults).values(targets.map((b) => ({ jobId: job!.id, boardId: b.id })));
    for (const b of targets) boardHub.send(b.id, { type: 'jobs' });
    const what =
      body.kind === 'app' ? 'Program' : body.kind === 'package' ? 'Program kur' : body.kind === 'remove' ? 'Program kaldır' : body.kind === 'deb' ? (params.pilot ? `.deb dosyası (deneme: ${params.pilot})` : '.deb dosyası') : body.kind === 'osupdate' ? (params.pilot ? `Pardus güncellemesi (deneme: ${params.pilot})` : 'Pardus güncellemesi') : BOARD_JOB_INFO[body.kind].name;
    await audit(req, 'create', 'Tahta kurulumu', job!.id, `${what}: ${label}`);
    return reply.status(201).send({ id: job!.id, count: targets.length });
  });

  /** Okulun kullanılmayan .deb dosyaları: 14 günden eski ve bekleyen kurulumu olmayan */
  async function purgeDebs(schoolId: string) {
    const old = await db
      .select({ id: boardDebs.id })
      .from(boardDebs)
      .where(and(eq(boardDebs.schoolId, schoolId), lt(boardDebs.createdAt, new Date(Date.now() - DEB_KEEP_DAYS * 86400_000))));
    for (const d of old) await forgetDeb(d.id);
  }














  /** .deb yükleme (müdür, müdür yardımcısı, tahta sorumlusu): dosya önce bir tahtada denenir */
  app.post(`${base}/debs`, { ...manage, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req, reply) => {
    if (!req.ctx.boardInstaller) throw forbidden(INSTALLER_ONLY);
    await purgeDebs(req.ctx.schoolId);
    let file;
    try {
      file = await req.file({ limits: { fileSize: BOARD_DEB_MAX_MB * 1024 * 1024, files: 1 } });
    } catch {
      throw badRequest('Dosya okunamadı.');
    }
    if (!file) throw badRequest('Dosya bulunamadı.');
    const d = await saveDeb(db, file, { schoolId: req.ctx.schoolId, name: file.filename.slice(0, 120), createdBy: req.ctx.userId });
    await audit(req, 'create', '.deb dosyası', d.id, `${d.fileName} (${Math.round(d.size / 1024 / 1024)} MB)`);
    return reply.status(201).send(d);
  });

  /** Platformun doğruladığı programlar: listeden doğrudan kurulur */
  app.get(`${base}/debs/catalog`, manage, async () => {
    return db
      .select({ id: boardDebs.id, name: boardDebs.name, hint: boardDebs.hint, pkg: boardDebs.pkg, version: boardDebs.version, size: boardDebs.size })
      .from(boardDebs)
      .where(and(isNull(boardDebs.schoolId), sql`${boardDebs.sha256} <> ''`))
      .orderBy(asc(boardDebs.name));
  });

  /** Paket denemesi: kapsamdaki, internete bağlı ve yeni sürümlü bir tahtada apt-get -s (hiçbir şey kurulmaz) */
  app.post(`${base}/jobs/check`, { ...manage, config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, async (req) => {
    if (!req.ctx.boardInstaller) throw forbidden(INSTALLER_ONLY);
    const body = parse(
      z.union([
        z.object({ pkg: pkgName, action: z.enum(['install', 'remove']), floor: z.string().trim().max(40).nullable().optional() }),
        z.object({ debId: z.uuid(), boardId: z.uuid() }),
      ]),
      req.body,
    );
    for (const [k, v] of pkgChecks) if (Date.now() - v.at > PKG_CHECK_KEEP_MS) pkgChecks.delete(k);
    const rows = await db.select({ id: boards.id, name: boards.name, floor: boards.floor, agentVersion: boards.agentVersion }).from(boards).where(eq(boards.schoolId, req.ctx.schoolId));
    const id = randomUUID();
    if ('debId' in body) {
      // .deb: seçilen tahtada denenir (dosya indirilir, bilgileri okunur, kurulum denenir; hiçbir şey kurulmaz)
      const [d] = await db.select({ sha256: boardDebs.sha256 }).from(boardDebs).where(and(eq(boardDebs.id, body.debId), eq(boardDebs.schoolId, req.ctx.schoolId)));
      if (!d?.sha256) throw notFound('Dosya bulunamadı. Yeniden yükleyin.');
      const b = rows.find((r) => r.id === body.boardId);
      if (!b) throw notFound('Tahta bulunamadı.');
      if (!boardHub.isOnline(b.id)) throw new HttpError(409, 'Tahta şu an internete bağlı değil.');
      if (!b.agentVersion || versionLess(b.agentVersion, BOARD_DEB_MIN_VERSION)) throw new HttpError(409, `Bu tahtada tahta programı ${BOARD_DEB_MIN_VERSION} ya da daha yeni olmalı.`);
      pkgChecks.set(id, { schoolId: req.ctx.schoolId, boardId: b.id, boardName: b.name, debId: body.debId, at: Date.now(), result: null });
      boardHub.send(b.id, { type: 'pkgcheck', id, pkg: '', action: 'deb', debId: body.debId, sha256: d.sha256 });
      return { id, boardName: b.name };
    }
    const scope = rows.filter((b) => !body.floor || b.floor === body.floor);
    if (!scope.length) throw badRequest('Kurulacak tahta yok.');
    const ready = scope.filter((b) => boardHub.isOnline(b.id) && b.agentVersion && !versionLess(b.agentVersion, BOARD_PACKAGE_MIN_VERSION)).sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true }));
    const b = ready[0];
    if (!b) return { id: null, boardName: null };
    pkgChecks.set(id, { schoolId: req.ctx.schoolId, boardId: b.id, boardName: b.name, debId: null, at: Date.now(), result: null });
    boardHub.send(b.id, { type: 'pkgcheck', id, pkg: body.pkg, action: body.action });
    return { id, boardName: b.name };
  });

  app.get(`${base}/jobs/check/:id`, manage, async (req) => {
    const { id } = req.params as { id: string };
    const c = pkgChecks.get(id);
    if (!c || c.schoolId !== req.ctx.schoolId) throw notFound('Deneme bulunamadı. Yeniden deneyin.');
    if (c.result) return { status: 'done' as const, boardName: c.boardName, result: c.result };
    return { status: Date.now() - c.at > PKG_CHECK_WAIT_MS ? ('timeout' as const) : ('waiting' as const), boardName: c.boardName, result: null };
  });

  /** Kurulumu kaldır: bekleyen ve hata veren tahtalarda yapılmaz; biten tahtalar Geçmiş'te kalır */
  app.delete(`${base}/jobs/:jobId`, manage, async (req, reply) => {
    const { jobId } = req.params as { jobId: string };
    if (!UUID_RE.test(jobId)) throw notFound();
    const [job] = await db.select({ label: boardJobs.label, kind: boardJobs.kind, params: boardJobs.params }).from(boardJobs).where(and(eq(boardJobs.id, jobId), eq(boardJobs.schoolId, req.ctx.schoolId)));
    if (!job) throw notFound('Kurulum bulunamadı.');
    await db.transaction(async (tx) => {
      await tx.delete(boardJobResults).where(and(eq(boardJobResults.jobId, jobId), ne(boardJobResults.status, 'done')));
      const [left] = await tx.select({ b: boardJobResults.boardId }).from(boardJobResults).where(eq(boardJobResults.jobId, jobId)).limit(1);
      if (!left) await tx.delete(boardJobs).where(eq(boardJobs.id, jobId));
    });
    await forgetSecret(jobId);
    if (job.kind === 'deb' && job.params.debId && !job.params.pilot) await forgetDeb(job.params.debId, false, true);
    await audit(req, 'delete', 'Tahta kurulumu', jobId, job.label);
    return reply.status(204).send();
  });

  /** Hata veren tahtalarda yeniden dene */
  app.post(`${base}/jobs/:jobId/retry`, manage, async (req) => {
    const { jobId } = req.params as { jobId: string };
    if (!UUID_RE.test(jobId)) throw notFound();
    const [job] = await db.select({ kind: boardJobs.kind, params: boardJobs.params }).from(boardJobs).where(and(eq(boardJobs.id, jobId), eq(boardJobs.schoolId, req.ctx.schoolId)));
    if (!job) throw notFound('Kurulum bulunamadı.');
    if (job.kind === 'wifi' && !job.params.password) throw badRequest('Wi-Fi şifresi güvenlik için silindi. Yeni bir Wi-Fi kurulumu gönderin.');
    if (job.kind === 'deb') {
      const debId = job.params.debId ?? '';
      const [d] = UUID_RE.test(debId) ? await db.select({ id: boardDebs.id }).from(boardDebs).where(eq(boardDebs.id, debId)) : [];
      if (!d) throw badRequest('Dosya sunucudan silindi. Dosyayı yeniden yükleyin.');
    }
    const rows = await db.update(boardJobResults).set({ status: 'pending', error: null, updatedAt: new Date() }).where(and(eq(boardJobResults.jobId, jobId), eq(boardJobResults.status, 'failed'))).returning({ boardId: boardJobResults.boardId });
    for (const r of rows) boardHub.send(r.boardId, { type: 'jobs' });
    return { ok: true, count: rows.length };
  });

  /* ---------- Dersi önceden hazırlama (tasarım 4A) ---------- */
}
