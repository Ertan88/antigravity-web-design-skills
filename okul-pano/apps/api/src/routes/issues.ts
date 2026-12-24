import { randomUUID } from 'node:crypto';
import {
  ISSUE_CATEGORIES,
  ISSUE_PHOTO_RETENTION_DAYS,
  ISSUE_STATUSES,
  SUPPORT_DAILY_LIMIT,
  SUPPORT_KINDS,
  issueCreateSchema,
  issueUpdateSchema,
  messageSchema,
  issueRecipientsFor,
  schoolSettingsSchema,
  supportCreateSchema,
  supportStatusSchema,
  type IssueCategory,
  type IssueStatus,
  type SchoolIssue,
  type SupportTicket,
  schoolFullName,
} from '@okulpano/shared';
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../context.ts';
import { accessUser, UUID_RE, schoolGuard } from '../context.ts';
import { memberships, schoolIssueMessages, schoolIssues, schools, supportMessages, supportTickets, users } from '../db/schema.ts';
import { issuePhotoAllowed, issuePhotoUrl, issueUploadUrl, readIssueUpload } from '../lib/issuePhoto.ts';
import { badRequest, forbidden, HttpError, notFound, parse } from '../lib/errors.ts';
import { notifyUsers } from '../lib/push.ts';
import { addToInbox } from './notifications.ts';

/*
 * 1. Okul sorunları: her üye idareye (müdür + yöneticiler) bildirir; kategori sorumlusu okul ayarında
 *    (issueOwners). Bildiren yalnızca kendi bildirimlerini görür; idare hepsini görür, durumu değiştirir.
 * 2. Destek talepleri: yalnızca okul müdürü ve yöneticiler platform yöneticisine yazar.
 * Her yeni kayıt, yanıt ve durum değişikliği ilgili kişilere telefon bildirimi + bildirim kutusu olarak gider.
 */

const isManager = (role: string) => role === 'owner' || role === 'admin';

/** Bildirim kutusu ve telefon (`push`: telefona giden adsız metin, bkz. lib/push.ts tell) */
export async function tell(
  deps: AppDeps,
  userIds: (string | null | undefined)[],
  n: { kind: string; title: string; body: string; to: string; schoolId?: string | null; push?: { title?: string; body?: string } },
) {
  const ids = [...new Set(userIds.filter((x): x is string => Boolean(x)))];
  if (!ids.length) return;
  await addToInbox(deps.db, ids, { key: `${n.kind}:${randomUUID()}`, kind: n.kind, title: n.title, body: n.body, to: n.to, schoolId: n.schoolId ?? null });
  notifyUsers(deps, ids, { kind: n.kind, title: n.push?.title ?? n.title, body: n.push?.body ?? n.body, url: n.to });
}

const short = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export async function issueRoutes(app: FastifyInstance) {
  const { db, storage } = app.deps;
  const base = '/api/schools/:schoolId/issues';
  const member = { preHandler: [app.authenticate, schoolGuard()] };

  async function managers(schoolId: string) {
    const rows = await db.select({ userId: memberships.userId, role: memberships.role }).from(memberships).where(eq(memberships.schoolId, schoolId));
    return rows.filter((r) => isManager(r.role)).map((r) => r.userId);
  }

  async function issueSettings(schoolId: string) {
    const [school] = await db.select({ settings: schools.settings }).from(schools).where(eq(schools.id, schoolId));
    const s = schoolSettingsSchema.parse(school?.settings ?? {});
    return { owners: s.issueOwners, helpers: s.issueHelpers, fallback: s.responsibilities.issues };
  }

  /** Kategorinin ek sorumluları (okulda hâlâ üye olanlar) */
  async function helpersOf(schoolId: string, category: string): Promise<string[]> {
    const ids = (await issueSettings(schoolId)).helpers[category] ?? [];
    if (!ids.length) return [];
    const rows = await db
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.schoolId, schoolId), inArray(memberships.userId, ids)));
    return rows.map((r) => r.userId);
  }

  /** Kategorinin sorumlu idarecisi (ya da idarecisi seçilmeyen kategorilerin sorumluları / bütün idareciler) ve ek sorumluları */
  async function recipients(schoolId: string, category: string): Promise<string[]> {
    const { owners, fallback } = await issueSettings(schoolId);
    return issueRecipientsFor(owners[category], fallback, await managers(schoolId), await helpersOf(schoolId, category));
  }

  /** Kullanıcının ek sorumlu olduğu kategoriler */
  async function myCategories(schoolId: string, userId: string): Promise<string[]> {
    const { helpers } = await issueSettings(schoolId);
    return Object.entries(helpers)
      .filter(([, ids]) => ids.includes(userId))
      .map(([c]) => c);
  }

  /** Durumu değiştirebilir: idareci, kategorinin ek sorumlusu ya da sorunun atandığı kişi */
  async function canHandle(req: FastifyRequest, row: typeof schoolIssues.$inferSelect) {
    if (isManager(req.ctx.role) || row.assigneeUserId === req.ctx.userId) return true;
    return (await myCategories(req.ctx.schoolId, req.ctx.userId)).includes(row.category);
  }

  async function nameMap(ids: (string | null)[]) {
    const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    if (!list.length) return new Map<string, string>();
    const rows = await db.select({ id: users.id, fullName: users.fullName }).from(users).where(inArray(users.id, list));
    return new Map(rows.map((r) => [r.id, r.fullName]));
  }

  async function load(req: FastifyRequest, id: string) {
    const [row] = await db.select().from(schoolIssues).where(and(eq(schoolIssues.id, id), eq(schoolIssues.schoolId, req.ctx.schoolId)));
    if (!row) throw notFound('Bildirim bulunamadı.');
    if (row.reporterUserId !== req.ctx.userId && !(await canHandle(req, row))) throw notFound('Bildirim bulunamadı.');
    return row;
  }

  async function present(rows: (typeof schoolIssues.$inferSelect)[], me: string, withMessages = false, req?: FastifyRequest): Promise<SchoolIssue[]> {
    const handled = req ? (isManager(req.ctx.role) ? null : new Set(await myCategories(req.ctx.schoolId, me))) : new Set<string>();
    const ids = rows.map((r) => r.id);
    const msgs = ids.length ? await db.select().from(schoolIssueMessages).where(inArray(schoolIssueMessages.issueId, ids)).orderBy(asc(schoolIssueMessages.createdAt)) : [];
    const names = await nameMap([...rows.flatMap((r) => [r.reporterUserId, r.assigneeUserId]), ...msgs.map((m) => m.userId)]);
    return rows.map((r) => {
      const mine = msgs.filter((m) => m.issueId === r.id);
      const last = [...mine].reverse().find((m) => !m.system);
      return {
        id: r.id,
        category: r.category as IssueCategory,
        location: r.location,
        description: r.description,
        urgent: r.urgent,
        photoUrl: r.photoUrl ? issuePhotoUrl(r.id, app.deps.env.JWT_SECRET) : null,
        status: r.status as IssueStatus,
        reporterName: names.get(r.reporterUserId ?? '') ?? 'Silinmiş kullanıcı',
        mine: r.reporterUserId === me,
        assigneeUserId: r.assigneeUserId,
        assigneeName: r.assigneeUserId ? (names.get(r.assigneeUserId) ?? null) : null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        resolvedAt: r.resolvedAt?.toISOString() ?? null,
        canUpdate: handled === null || handled.has(r.category) || r.assigneeUserId === me,
        lastMessage: last ? `${names.get(last.userId ?? '') ?? ''}: ${short(last.body)}` : null,
        ...(withMessages
          ? { messages: mine.map((m) => ({ id: m.id, userName: names.get(m.userId ?? '') ?? '', mine: m.userId === me, system: m.system, body: m.body, at: m.createdAt.toISOString() })) }
          : {}),
      };
    });
  }

  /**
   * Liste: idare için bütün okul (scope=all). Herkes için (scope=mine) kendi bildirimleri; ek sorumluya ayrıca
   * sorumlu olduğu kategorilerdeki ve kendisine atanan bildirimler.
   */
  app.get(base, member, async (req) => {
    const { scope } = parse(z.object({ scope: z.enum(['mine', 'all']).default('mine') }), req.query);
    const all = scope === 'all';
    if (all && !isManager(req.ctx.role)) throw forbidden('Okulun bütün bildirimlerini yalnızca idareciler görür.');
    const cats = all ? [] : await myCategories(req.ctx.schoolId, req.ctx.userId);
    const mine = or(
      eq(schoolIssues.reporterUserId, req.ctx.userId),
      eq(schoolIssues.assigneeUserId, req.ctx.userId),
      ...(cats.length ? [inArray(schoolIssues.category, cats)] : []),
    );
    const rows = await db
      .select()
      .from(schoolIssues)
      .where(and(eq(schoolIssues.schoolId, req.ctx.schoolId), ...(all ? [] : [mine!])))
      .orderBy(desc(schoolIssues.createdAt))
      .limit(300);
    return present(rows, req.ctx.userId, false, req);
  });

  /** Sorumlu seçimi: idareciler ve (kategori verilirse) o kategorinin ek sorumluları */
  app.get(`${base}/managers`, member, async (req) => {
    const { category } = parse(z.object({ category: z.string().max(20).optional() }), req.query);
    const ids = await managers(req.ctx.schoolId);
    const helpers = category ? (await helpersOf(req.ctx.schoolId, category)).filter((h) => !ids.includes(h)) : [];
    const names = await nameMap([...ids, ...helpers]);
    return [...ids.map((id) => ({ id, fullName: names.get(id) ?? '', helper: false })), ...helpers.map((id) => ({ id, fullName: names.get(id) ?? '', helper: true }))].sort(
      (a, b) => Number(a.helper) - Number(b.helper) || a.fullName.localeCompare(b.fullName, 'tr'),
    );
  });

  app.get(`${base}/:id`, member, async (req) => {
    const row = await load(req, (req.params as { id: string }).id);
    return (await present([row], req.ctx.userId, true, req))[0];
  });

  /** Fotoğrafın kendisi: oturum yerine yanıttaki süreli imza denetlenir (görsel etiketi oturum anahtarı gönderemez) */
  app.get('/api/issue-photos/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { until, sig } = parse(z.object({ until: z.coerce.number().int(), sig: z.string().max(100) }), req.query);
    if (!UUID_RE.test(id) || !issuePhotoAllowed(id, until, sig, app.deps.env.JWT_SECRET)) throw notFound('Fotoğraf bulunamadı.');
    const [row] = await db.select({ photoUrl: schoolIssues.photoUrl }).from(schoolIssues).where(eq(schoolIssues.id, id));
    const file = row?.photoUrl ? await storage.readImage(row.photoUrl) : null;
    if (!file) throw notFound('Fotoğraf bulunamadı.');
    return reply.header('Cache-Control', 'private, max-age=3600').type(file.contentType).send(file.data);
  });

  /** Fotoğraf: her üye yükleyebilir (yalnızca sorun bildirimi için) */
  app.post(`${base}/photo`, { ...member, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const file = await req.file();
    if (!file) throw badRequest('Dosya bulunamadı.');
    const url = await storage.saveImage(req.ctx.schoolId, await file.toBuffer());
    return reply.status(201).send({ url: issueUploadUrl(url, app.deps.env.JWT_SECRET) });
  });

  app.post(base, { ...member, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(issueCreateSchema, req.body);
    const photoUrl = body.photoUrl ? readIssueUpload(body.photoUrl, app.deps.env.JWT_SECRET) : null;
    if (body.photoUrl && !photoUrl?.startsWith(`/uploads/${req.ctx.schoolId}/`)) throw badRequest('Fotoğraf okunamadı. Fotoğrafı yeniden ekleyin.');
    const [row] = await db
      .insert(schoolIssues)
      .values({ schoolId: req.ctx.schoolId, reporterUserId: req.ctx.userId, category: body.category, location: body.location, description: body.description, urgent: body.urgent, photoUrl })
      .returning();
    const [me] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, req.ctx.userId));
    const to = await recipients(req.ctx.schoolId, body.category);
    await tell(app.deps, to.filter((u) => u !== req.ctx.userId), {
      kind: 'issue',
      title: `${body.urgent ? 'ACİL · ' : ''}Yeni sorun · ${ISSUE_CATEGORIES[body.category]}`,
      body: `${me?.fullName ?? 'Bir öğretmen'} (${body.location}): ${short(body.description)}`,
      to: `/sorunlar?id=${row!.id}`,
      schoolId: req.ctx.schoolId,
      push: { body: `${body.location}. Ayrıntı uygulamada.` },
    });
    return reply.status(201).send((await present([row!], req.ctx.userId, true))[0]);
  });

  /** Durum: idare ve kategorinin ek sorumlusu (ya da atanan kişi) değiştirir. Sorumlu atamayı yalnızca idare yapar. */
  app.patch(`${base}/:id`, member, async (req) => {
    const row = await load(req, (req.params as { id: string }).id);
    if (!(await canHandle(req, row))) throw forbidden('Durumu idareciler ve kategorinin sorumluları değiştirir.');
    const body = parse(issueUpdateSchema, req.body);
    if (body.assigneeUserId !== undefined && !isManager(req.ctx.role)) throw forbidden('Sorumlu atamayı idareciler yapar.');
    const all = [...(await managers(req.ctx.schoolId)), ...(await helpersOf(req.ctx.schoolId, row.category))];
    if (body.assigneeUserId && !all.includes(body.assigneeUserId)) throw badRequest('Sorumlu bir idareci ya da kategorinin ek sorumlusu olmalı.');
    const statusChanged = body.status && body.status !== row.status;
    const assigneeChanged = body.assigneeUserId !== undefined && body.assigneeUserId !== row.assigneeUserId;
    const [updated] = await db
      .update(schoolIssues)
      .set({
        ...(body.status ? { status: body.status, resolvedAt: body.status === 'resolved' ? new Date() : null } : {}),
        ...(body.assigneeUserId !== undefined ? { assigneeUserId: body.assigneeUserId } : {}),
        updatedAt: new Date(),
      })
      .where(eq(schoolIssues.id, row.id))
      .returning();
    const names = await nameMap([req.ctx.userId, body.assigneeUserId ?? null]);
    const actor = names.get(req.ctx.userId) ?? 'İdare';
    const notes: string[] = [];
    if (statusChanged) notes.push(`${actor} durumu "${ISSUE_STATUSES[body.status!]}" yaptı`);
    if (assigneeChanged) notes.push(body.assigneeUserId ? `Sorumlu: ${names.get(body.assigneeUserId) ?? ''}` : 'Sorumlu kaldırıldı');
    if (notes.length) await db.insert(schoolIssueMessages).values(notes.map((n) => ({ issueId: row.id, userId: req.ctx.userId, body: n, system: true })));
    const title = `${ISSUE_CATEGORIES[row.category as IssueCategory]} · ${row.location}`;
    if (statusChanged && row.reporterUserId !== req.ctx.userId) {
      await tell(app.deps, [row.reporterUserId], {
        kind: 'issue',
        title: body.status === 'resolved' ? 'Bildiriminiz çözüldü' : body.status === 'in_progress' ? 'Bildiriminiz işleme alındı' : 'Bildiriminiz yeniden açıldı',
        body: `${title} — ${actor}`,
        to: `/sorunlar?id=${row.id}`,
        schoolId: req.ctx.schoolId,
        push: { body: title },
      });
    }
    // Ek sorumlu durumu değiştirdiyse kategorinin idarecisi de haberdar olur
    if (statusChanged && !isManager(req.ctx.role)) {
      const owners = (await recipients(req.ctx.schoolId, row.category)).filter((u) => u !== req.ctx.userId && u !== row.reporterUserId);
      await tell(app.deps, owners, {
        kind: 'issue',
        title: `${actor}: ${ISSUE_STATUSES[body.status!]}`,
        body: title,
        to: `/sorunlar?id=${row.id}`,
        schoolId: req.ctx.schoolId,
        push: { title: `Sorun: ${ISSUE_STATUSES[body.status!]}` },
      });
    }
    if (assigneeChanged && body.assigneeUserId && body.assigneeUserId !== req.ctx.userId) {
      await tell(app.deps, [body.assigneeUserId], {
        kind: 'issue',
        title: 'Size bir sorun atandı',
        body: `${title}: ${short(row.description)}`,
        to: `/sorunlar?id=${row.id}`,
        schoolId: req.ctx.schoolId,
        push: { body: title },
      });
    }
    return (await present([updated!], req.ctx.userId, true, req))[0];
  });

  /** Yazışma: bildiren ve idare yanıt yazar; karşı taraf haberdar olur */
  app.post(`${base}/:id/messages`, { ...member, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const row = await load(req, (req.params as { id: string }).id);
    const { body } = parse(messageSchema, req.body);
    await db.insert(schoolIssueMessages).values({ issueId: row.id, userId: req.ctx.userId, body });
    await db.update(schoolIssues).set({ updatedAt: new Date() }).where(eq(schoolIssues.id, row.id));
    const names = await nameMap([req.ctx.userId]);
    const fromReporter = row.reporterUserId === req.ctx.userId;
    const to = fromReporter ? (row.assigneeUserId ? [row.assigneeUserId] : await recipients(req.ctx.schoolId, row.category)) : [row.reporterUserId];
    await tell(
      app.deps,
      to.filter((u) => u !== req.ctx.userId),
      {
        kind: 'issue',
        title: `${names.get(req.ctx.userId) ?? ''} yanıt yazdı`,
        body: `${ISSUE_CATEGORIES[row.category as IssueCategory]} · ${row.location}: ${short(body)}`,
        to: `/sorunlar?id=${row.id}`,
        schoolId: req.ctx.schoolId,
        push: { title: 'Yeni yanıt', body: `${ISSUE_CATEGORIES[row.category as IssueCategory]} · ${row.location}` },
      },
    );
    return reply.status(201).send((await present([row], req.ctx.userId, true, req))[0]);
  });

  /* ---------- Destek talepleri (okuldaki herkes → platform) ---------- */

  const support = '/api/schools/:schoolId/support';
  // Okulun bütün üyeleri yazar (destek hesabı hariç). Okulun bütün taleplerini müdür, müdür yardımcıları ve "Platforma
  // yazar" yetkisi verilenler görür; öğretmen yalnızca kendi taleplerini görür (yazışma öğretmen ile platform arasında).
  const memberOnly = async (req: FastifyRequest) => {
    if (req.ctx.isSupport) throw forbidden();
  };
  const seesAll = (req: FastifyRequest) => isManager(req.ctx.role) || req.ctx.permissions.includes('support.contact');
  const supportGuard = { preHandler: [app.authenticate, schoolGuard(), memberOnly] };
  const ownTicket = (req: FastifyRequest, row: { userId: string | null }) => {
    if (!seesAll(req) && row.userId !== req.ctx.userId) throw notFound('Talep bulunamadı.');
  };

  async function superAdmins() {
    return (await db.select({ id: users.id }).from(users).where(eq(users.isSuperAdmin, true))).map((u) => u.id);
  }

  async function presentTickets(rows: (typeof supportTickets.$inferSelect)[], me: string, withMessages = false): Promise<SupportTicket[]> {
    const ids = rows.map((r) => r.id);
    const msgs = ids.length ? await db.select().from(supportMessages).where(inArray(supportMessages.ticketId, ids)).orderBy(asc(supportMessages.createdAt)) : [];
    const schoolRows = rows.length ? await db.select({ id: schools.id, name: schools.name, settings: schools.settings }).from(schools).where(inArray(schools.id, [...new Set(rows.map((r) => r.schoolId))])) : [];
    const schoolName = new Map(schoolRows.map((s) => [s.id, schoolFullName(s.name, s.settings?.schoolType)]));
    const names = await nameMap([...rows.map((r) => r.userId), ...msgs.map((m) => m.userId)]);
    return rows.map((r) => {
      const mine = msgs.filter((m) => m.ticketId === r.id);
      const last = [...mine].reverse().find((m) => !m.system);
      return {
        id: r.id,
        kind: r.kind as SupportTicket['kind'],
        area: r.area as SupportTicket['area'],
        subject: r.subject,
        status: r.status as SupportTicket['status'],
        schoolId: r.schoolId,
        schoolName: schoolName.get(r.schoolId) ?? '',
        userName: names.get(r.userId ?? '') ?? '',
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        lastMessage: last ? short(last.body) : null,
        ...(withMessages
          ? {
              messages: mine.map((m) => ({
                id: m.id,
                userName: m.fromPlatform ? 'Okul Yayın Destek' : (names.get(m.userId ?? '') ?? ''),
                mine: m.userId === me,
                system: m.system,
                fromPlatform: m.fromPlatform,
                attachmentUrl: m.attachmentUrl,
                body: m.body,
                at: m.createdAt.toISOString(),
              })),
            }
          : {}),
      };
    });
  }

  app.get(support, supportGuard, async (req) => {
    const rows = await db
      .select()
      .from(supportTickets)
      .where(and(eq(supportTickets.schoolId, req.ctx.schoolId), seesAll(req) ? undefined : eq(supportTickets.userId, req.ctx.userId)))
      .orderBy(desc(supportTickets.updatedAt))
      .limit(200);
    return presentTickets(rows, req.ctx.userId);
  });

  app.get(`${support}/:id`, supportGuard, async (req) => {
    const [row] = await db.select().from(supportTickets).where(and(eq(supportTickets.id, (req.params as { id: string }).id), eq(supportTickets.schoolId, req.ctx.schoolId)));
    if (!row) throw notFound('Talep bulunamadı.');
    ownTicket(req, row);
    return (await presentTickets([row], req.ctx.userId, true))[0];
  });

  app.post(support, { ...supportGuard, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(supportCreateSchema, req.body);
    // Öğretmen günde en çok SUPPORT_DAILY_LIMIT talep açar (yöneticilerde sınır yok)
    if (!seesAll(req)) {
      const since = new Date(Date.now() - 24 * 3600_000);
      const [c] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(supportTickets)
        .where(and(eq(supportTickets.schoolId, req.ctx.schoolId), eq(supportTickets.userId, req.ctx.userId), gte(supportTickets.createdAt, since)));
      if ((c?.n ?? 0) >= SUPPORT_DAILY_LIMIT) throw new HttpError(429, `Bir günde en çok ${SUPPORT_DAILY_LIMIT} talep gönderebilirsiniz. Var olan talebinize yazarak devam edebilirsiniz.`);
    }
    if (body.attachmentUrl && !body.attachmentUrl.startsWith(`/uploads/${req.ctx.schoolId}/`)) throw badRequest('Ek bu okula ait değil.');
    const [row] = await db.insert(supportTickets).values({ schoolId: req.ctx.schoolId, userId: req.ctx.userId, kind: body.kind, area: body.area, subject: body.subject }).returning();
    await db.insert(supportMessages).values({ ticketId: row!.id, userId: req.ctx.userId, body: body.body, attachmentUrl: body.attachmentUrl ?? null });
    await tell(app.deps, await superAdmins(), {
      kind: 'support-ticket',
      title: `Yeni ${SUPPORT_KINDS[body.kind].toLocaleLowerCase('tr-TR')} · ${schoolFullName(req.ctx.school.name, req.ctx.school.settings?.schoolType)}`,
      body: `${body.subject}: ${short(body.body)}`,
      to: `/platform/destek?id=${row!.id}`,
      push: { body: 'Ayrıntı uygulamada.' },
    });
    return reply.status(201).send((await presentTickets([row!], req.ctx.userId, true))[0]);
  });

  app.post(`${support}/:id/messages`, { ...supportGuard, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const [row] = await db.select().from(supportTickets).where(and(eq(supportTickets.id, (req.params as { id: string }).id), eq(supportTickets.schoolId, req.ctx.schoolId)));
    if (!row) throw notFound('Talep bulunamadı.');
    ownTicket(req, row);
    const { body } = parse(messageSchema, req.body);
    await db.insert(supportMessages).values({ ticketId: row.id, userId: req.ctx.userId, body });
    // Okul yeniden yazınca talep yeniden açılır
    const [updated] = await db.update(supportTickets).set({ status: 'new', updatedAt: new Date() }).where(eq(supportTickets.id, row.id)).returning();
    await tell(app.deps, await superAdmins(), { kind: 'support-ticket', title: `Yanıt · ${schoolFullName(req.ctx.school.name, req.ctx.school.settings?.schoolType)}`, body: `${row.subject}: ${short(body)}`, to: `/platform/destek?id=${row.id}`, push: { body: 'Ayrıntı uygulamada.' } });
    return reply.status(201).send((await presentTickets([updated!], req.ctx.userId, true))[0]);
  });

  /* ---------- Platform yöneticisi ---------- */

  const platform = {
    preHandler: [
      app.authenticate,
      async (req: FastifyRequest) => {
        if (!accessUser(req).sa) throw forbidden();
      },
    ],
  };

  app.get('/api/platform/support', platform, async (req) => {
    const rows = await db.select().from(supportTickets).orderBy(desc(supportTickets.updatedAt)).limit(300);
    return presentTickets(rows, accessUser(req).sub);
  });

  app.get('/api/platform/support/:id', platform, async (req) => {
    const [row] = await db.select().from(supportTickets).where(eq(supportTickets.id, (req.params as { id: string }).id));
    if (!row) throw notFound('Talep bulunamadı.');
    return (await presentTickets([row], accessUser(req).sub, true))[0];
  });

  app.post('/api/platform/support/:id/messages', platform, async (req, reply) => {
    const [row] = await db.select().from(supportTickets).where(eq(supportTickets.id, (req.params as { id: string }).id));
    if (!row) throw notFound('Talep bulunamadı.');
    const { body } = parse(messageSchema, req.body);
    const me = accessUser(req).sub;
    await db.insert(supportMessages).values({ ticketId: row.id, userId: me, fromPlatform: true, body });
    const [updated] = await db.update(supportTickets).set({ status: row.status === 'resolved' ? 'resolved' : 'answered', updatedAt: new Date() }).where(eq(supportTickets.id, row.id)).returning();
    await tell(app.deps, [row.userId], { kind: 'support-reply', title: 'Okul Yayın Destek yanıt yazdı', body: `${row.subject}: ${short(body)}`, to: `/platforma-yaz?id=${row.id}`, schoolId: row.schoolId, push: { body: 'Ayrıntı uygulamada.' } });
    return reply.status(201).send((await presentTickets([updated!], me, true))[0]);
  });

  app.patch('/api/platform/support/:id', platform, async (req) => {
    const [row] = await db.select().from(supportTickets).where(eq(supportTickets.id, (req.params as { id: string }).id));
    if (!row) throw notFound('Talep bulunamadı.');
    const { status } = parse(supportStatusSchema, req.body);
    const me = accessUser(req).sub;
    const [updated] = await db.update(supportTickets).set({ status, updatedAt: new Date() }).where(eq(supportTickets.id, row.id)).returning();
    if (status !== row.status && status === 'resolved') {
      await db.insert(supportMessages).values({ ticketId: row.id, userId: me, fromPlatform: true, system: true, body: 'Destek ekibi talebi çözüldü olarak kapattı' });
      await tell(app.deps, [row.userId], { kind: 'support-reply', title: 'Talebiniz çözüldü', body: row.subject, to: `/platforma-yaz?id=${row.id}`, schoolId: row.schoolId });
    }
    return (await presentTickets([updated!], me, true))[0];
  });
}

/** KVKK: çözülen sorunların fotoğrafları 90 gün sonra silinir (saatlik iş) */
export async function runIssuePhotoRetention(deps: AppDeps, now = new Date()) {
  const cutoff = new Date(now.getTime() - ISSUE_PHOTO_RETENTION_DAYS * 86400_000);
  const rows = await deps.db
    .select({ id: schoolIssues.id, photoUrl: schoolIssues.photoUrl })
    .from(schoolIssues)
    .where(and(eq(schoolIssues.status, 'resolved'), isNotNull(schoolIssues.photoUrl), lt(schoolIssues.resolvedAt, cutoff)));
  for (const r of rows) {
    await deps.storage.deleteImage?.(r.photoUrl!).catch(() => undefined);
    await deps.db.update(schoolIssues).set({ photoUrl: null }).where(eq(schoolIssues.id, r.id));
  }
  return rows.length;
}
