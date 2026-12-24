import { checkPassword } from '../lib/passwordRule.ts';
import { adminUpdateSchoolSchema, DPA_VERSION, FEATURE_KEYS, FEATURES, membershipEnd, ownershipTransferSchema, PLANS, schoolFeatures, schoolFullName, schoolPlace, type Feature, type FeatureOverrides, createSchoolSchema, labelsSchema, schoolSettingsSchema, updateSchoolSchema } from '@okulpano/shared';
import { requestOwnerChange } from '../lib/ownerChange.ts';
import { schoolOwners, transferOwnership } from '../lib/ownership.ts';
import { and, count, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { accessUser, audit, schoolGuard, UUID_RE } from '../context.ts';
import { announcements, auditLogs, boards, memberships, notifications, ownerChanges, schools, screens, students, teachers, users } from '../db/schema.ts';
import { currentPlanYear, planDates } from '../lib/planEnd.ts';
import { boardHub } from '../lib/boards.ts';
import { hashPassword } from '../lib/crypto.ts';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.ts';
import { notifyUsers, tell } from '../lib/push.ts';
import type { AppDeps } from '../context.ts';
import { addToInbox, untilText } from './notifications.ts';
import { geocode } from '../lib/weather.ts';
import { SAMPLE_TABLES, seedSchoolContent, type SampleData } from '../seed-data.ts';
import { PLATFORM_MEMBER_ERROR } from '../lib/platformAccount.ts';
import { duplicateInstitutionCodes, warnDuplicateInstitution } from '../lib/institutionCode.ts';
import { trySendMail } from '../lib/mailer.ts';

/**
 * Okulun panelde görünen bilgileri. TV uygulamasının çıkış şifresi yalnızca ayar yetkisi olana gider (öğretmen
 * okul bilgisini okusa da şifreyi görmez; pano şifreyi kendi verisinden alır).
 */
export function publicSchool(s: typeof schools.$inferSelect, withSecrets = false) {
  const settings = schoolSettingsSchema.parse(s.settings ?? {});
  return {
    id: s.id,
    name: s.name,
    slug: s.slug,
    logoUrl: s.logoUrl,
    timezone: s.timezone,
    city: s.city,
    institutionCode: s.institutionCode,
    latitude: s.latitude,
    longitude: s.longitude,
    settings: withSecrets ? settings : { ...settings, tvExitPin: null },
    plan: s.plan,
    /** Açık özellikler (paket + okula özel istisna); kapalı olanlar menüde kilitli görünür */
    features: schoolFeatures(s),
    maxScreens: s.maxScreens,
    isActive: s.isActive,
    trialEndsAt: s.trialEndsAt,
    /** Ücretli paketin eğitim yılı ve bitişi (yılın takvimi henüz açıklanmadıysa bitiş boş) */
    planYear: s.planYear,
    planEndsAt: s.planEndsAt,
    closedAt: s.closedAt,
    /** Üyelik bittiyse verilerin silineceği an */
    purgeAt: s.purgeAt,
    onboarding: s.onboarding,
    supportAccessUntil: s.supportAccessUntil,
    /** Okul adına onaylanan Veri İşleme Sözleşmesi sürümü (güncel değilse müdüre onay şeridi çıkar) */
    dpaVersion: s.dpaVersion,
    dpaAcceptedAt: s.dpaAcceptedAt,
    hasSampleData: Boolean(s.sampleData && Object.values(s.sampleData).some((ids) => ids.length)),
  };
}

/** Platform listesinde okulun ili ve ilçesi (`schools.city` panodaki hava durumunun yer adıdır, il olmayabilir) */
function platformPlace(s: typeof schools.$inferSelect) {
  const { province, district } = schoolPlace(s.settings, s.city);
  return { city: province || null, district: district || null };
}

/**
 * Paket ya da okula özel istisna değişince kapanan ve açılan özellikler okul müdürüne bildirilir. Akıllı tahta kilidi
 * kapanınca tahtalar kilitlemeyi bırakır (planı yeniden alırlar); veri silinmez.
 */
async function tellFeatureChanges(deps: AppDeps, before: typeof schools.$inferSelect, after: typeof schools.$inferSelect) {
  const a = schoolFeatures(before);
  const b = schoolFeatures(after);
  const off = FEATURE_KEYS.filter((k) => a[k] && !b[k]);
  const on = FEATURE_KEYS.filter((k) => !a[k] && b[k]);
  if (!off.length && !on.length) return;
  const [owner] = await deps.db
    .select({ id: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.schoolId, after.id), eq(memberships.role, 'owner')));
  if (!owner) return;
  const list = (ks: Feature[]) => ks.map((k) => FEATURES[k]).join(', ');
  const parts = [
    on.length ? `Açılan özellikler: ${list(on)}.` : '',
    off.length ? `Kapanan özellikler: ${list(off)}. Kayıtlar silinmedi; paket dönünce yerinde olur.` : '',
    off.includes('boards') ? 'Akıllı tahtalar artık kilitlenmez.' : '',
  ].filter(Boolean);
  await tell(deps, after.id, [owner.id], {
    kind: 'plan-features',
    key: `plan-features:${after.id}:${Date.now()}`,
    title: `Paketiniz: ${PLANS[after.plan]}`,
    body: parts.join(' '),
    to: '/ayarlar',
    url: '/genel-ayarlar',
  });
}

export async function schoolRoutes(app: FastifyInstance) {
  const { db, bus, storage } = app.deps;
  const member = { preHandler: [app.authenticate, schoolGuard()] };
  const secrets = (req: FastifyRequest) => Boolean(req.ctx?.permissions?.includes('settings.manage'));

  app.get('/api/schools/:schoolId', member, async (req) => publicSchool(req.ctx.school, secrets(req)));

  app.patch('/api/schools/:schoolId', member, async (req) => {
    // Okul ayarları "Okul ayarları" yetkisiyle değişir. Tahta sorumluları yalnızca akıllı tahta ayarlarını (board…)
    // değiştirir; tahta sorumlularını (boardFaultContacts) ve okulun diğer ayarlarını değiştiremez.
    if (!req.ctx.permissions.includes('settings.manage')) {
      const raw = (req.body ?? {}) as { settings?: object };
      const keys = Object.keys(raw);
      const setKeys = Object.keys(raw.settings ?? {});
      const boardOnly =
        req.ctx.boardManager && keys.length === 1 && keys[0] === 'settings' && setKeys.length > 0 && setKeys.every((k) => k.startsWith('board') && k !== 'boardFaultContacts' && k !== 'boardStyle');
      if (!boardOnly) throw forbidden();
    }
    const body = parse(updateSchoolSchema, req.body);
    const { settings, ...profile } = body;
    // Yalnızca gönderilen ayarlar değişir: şemadaki varsayılanlar gönderilmeyen ayarları (okul türü, kayan yazı
    // kaynakları…) sıfırlamasın
    const sent = Object.keys(((req.body ?? {}) as { settings?: object }).settings ?? {});
    const changes = settings ? Object.fromEntries(Object.entries(settings).filter(([k]) => sent.includes(k))) : undefined;
    const merged = changes ? schoolSettingsSchema.parse({ ...req.ctx.school.settings, ...changes }) : undefined;
    // Mesleki eğitim (KVKK): koordinatör müdür yardımcısını yalnızca okul müdürü ve "Mesleki eğitimi yönetir" yetkisi
    // verilenler değiştirir; seçilen kişi müdür yardımcısı ya da bu yetkiyi alan biri olmalı. Koordinatör öğretmenler
    // yalnızca kendi ekranından (meslek öğretmeni denetimiyle) değişir.
    if (merged) {
      const current = schoolSettingsSchema.parse(req.ctx.school.settings ?? {});
      const changed = (Object.keys(merged) as (keyof typeof merged)[]).filter((k) => JSON.stringify(merged[k]) !== JSON.stringify(current[k]));
      if (req.ctx.isSupport && changed.some((k) => k.startsWith('board')))
        throw forbidden('Destek erişimi akıllı tahta ayarlarını ve tahta sorumlularını değiştiremez. Bu işlemi okul yapar.');
      if (merged.internshipManagerUserId !== current.internshipManagerUserId) {
        const canPick = !req.ctx.isSupport && (req.ctx.role === 'owner' || req.ctx.granted.includes('internship.manage'));
        if (!canPick) throw forbidden('Koordinatör müdür yardımcısını yalnızca okul müdürü ve "Mesleki eğitimi yönetir" yetkisi verilenler değiştirebilir.');
        if (merged.internshipManagerUserId) {
          const [m] = await db
            .select({ role: memberships.role, permissions: memberships.permissions })
            .from(memberships)
            .where(and(eq(memberships.userId, merged.internshipManagerUserId), eq(memberships.schoolId, req.ctx.schoolId)));
          if (!m || !(m.role === 'admin' || m.permissions.includes('internship.manage')))
            throw badRequest('Koordinatör müdür yardımcısı, müdür yardımcılarından ya da "Mesleki eğitimi yönetir" yetkisi verilenlerden seçilir.');
        }
      }
      // Ayar formu eski bir listeyi geri yazmasın: koordinatör öğretmenler yalnızca kendi ekranından değişir
      merged.internshipCoordinatorTeacherIds = current.internshipCoordinatorTeacherIds;
    }
    const [updated] = await db
      .update(schools)
      .set({ ...profile, ...(merged ? { settings: merged } : {}) })
      .where(eq(schools.id, req.ctx.schoolId))
      .returning();
    await audit(req, 'update', 'Okul ayarları', req.ctx.schoolId, updated!.name);
    // Güncelleme kanalı okulun ayarıdır: bütün tahtalar izler; tahtalar yeni planı (güncelleme adresi) hemen alır
    if (merged && merged.boardChannel !== schoolSettingsSchema.parse(req.ctx.school.settings ?? {}).boardChannel) {
      const changed = await db.update(boards).set({ channel: merged.boardChannel }).where(eq(boards.schoolId, req.ctx.schoolId)).returning({ id: boards.id });
      for (const b of changed) boardHub.send(b.id, { type: 'plan' });
    }
    if (updated!.institutionCode && updated!.institutionCode !== req.ctx.school.institutionCode) await warnDuplicateInstitution(app.deps, updated!).catch(() => false);
    bus.contentChanged(req.ctx.schoolId);
    return publicSchool(updated!, secrets(req));
  });

  /**
   * KVKK: Veri İşleme Sözleşmesi okul adına yalnızca okul müdürü tarafından onaylanır (destek erişimiyle onaylanamaz).
   * Güncel sürüm, saat ve onaylayan kaydedilir; etkinlik geçmişine düşer.
   */
  app.post('/api/schools/:schoolId/dpa', { preHandler: [app.authenticate, schoolGuard()] }, async (req) => {
    if (req.ctx.isSupport || req.ctx.role !== 'owner') throw forbidden('Veri İşleme Sözleşmesini yalnızca okul müdürü onaylayabilir.');
    parse(z.object({ version: z.literal(DPA_VERSION, { error: 'Sözleşmenin güncel sürümünü onaylayın.' }) }), req.body);
    const [updated] = await db
      .update(schools)
      .set({ dpaVersion: DPA_VERSION, dpaAcceptedAt: new Date(), dpaAcceptedBy: req.ctx.userId })
      .where(eq(schools.id, req.ctx.schoolId))
      .returning();
    await audit(req, 'update', 'Veri İşleme Sözleşmesi', req.ctx.schoolId, `Sürüm ${DPA_VERSION} okul adına onaylandı`);
    return publicSchool(updated!, secrets(req));
  });

  /**
   * KVKK: platform desteğinin okul verilerine erişimi. Yalnızca okulun kendi yöneticisi verir ya da kapatır;
   * süre dolunca erişim kendiliğinden kapanır. Destek erişimiyle girilen işlemler etkinlik geçmişine düşer.
   */
  app.post('/api/schools/:schoolId/support-access', { preHandler: [app.authenticate, schoolGuard('settings.manage')] }, async (req) => {
    if (req.ctx.isSupport || req.ctx.role !== 'owner') throw forbidden('Destek erişimini yalnızca okul müdürü verebilir.');
    const { hours } = parse(z.object({ hours: z.union([z.literal(0), z.literal(24), z.literal(168)]) }), req.body);
    const until = hours ? new Date(Date.now() + hours * 3600_000) : null;
    const wasOpen = (req.ctx.school.supportAccessUntil?.getTime() ?? 0) > Date.now();
    const now = new Date();
    const [updated] = await db
      .update(schools)
      .set(until ? { supportAccessUntil: until, supportAccessGrantedAt: now } : { supportAccessUntil: null })
      .where(eq(schools.id, req.ctx.schoolId))
      .returning();
    const span = hours === 24 ? '24 saat' : '7 gün';
    await audit(req, 'update', 'Destek erişimi', req.ctx.schoolId, hours ? `Platform desteğine ${span} erişim verildi` : 'Platform desteğinin erişimi kapatıldı');

    // Platform yöneticilerine (bu okulun üyesi olmayanlara) bildirim: panelde kutuya, telefonda anlık
    if (hours || wasOpen) {
      const members = await db.select({ id: memberships.userId }).from(memberships).where(eq(memberships.schoolId, req.ctx.schoolId));
      const memberIds = new Set(members.map((m) => m.id));
      const admins = (await db.select({ id: users.id }).from(users).where(eq(users.isSuperAdmin, true))).map((a) => a.id).filter((id) => !memberIds.has(id));
      const name = schoolFullName(updated!.name, updated!.settings?.schoolType);
      const note = until
        ? {
            key: `support-access:${updated!.id}:${now.getTime()}`,
            kind: 'support-access',
            title: 'Destek erişimi verildi',
            body: `${name} verilerine ${untilText(until, updated!.timezone)} tarihine kadar erişebilirsiniz.`,
            to: '/',
            openSchoolId: updated!.id,
          }
        : {
            key: `support-revoked:${updated!.id}:${now.getTime()}`,
            kind: 'support-revoked',
            title: 'Destek erişimi kapatıldı',
            body: `${name} verilerine erişiminizi kapattı.`,
            to: '/platform',
          };
      await addToInbox(db, admins, note);
      // KVKK: erişim kapanınca platform yöneticilerinin kutusunda bu okula ait bildirim kalmaz
      if (!until && admins.length) await db.delete(notifications).where(and(eq(notifications.schoolId, req.ctx.schoolId), inArray(notifications.userId, admins)));
      notifyUsers(app.deps, admins, { kind: note.kind, title: note.title, body: note.body });
    }
    return publicSchool(updated!, secrets(req));
  });

  /** Kart ve sekme başlıkları: okul ayarlarından ayrı yetkiyle (Başlıkları düzenleme) */
  app.put('/api/schools/:schoolId/labels', { preHandler: [app.authenticate, schoolGuard('labels.manage')] }, async (req) => {
    const { labels } = parse(labelsSchema, req.body);
    // Boş bırakılan başlık kaydedilmez: varsayılan kullanılır
    const clean = Object.fromEntries(Object.entries(labels).filter(([, v]) => v && v.trim()));
    const settings = schoolSettingsSchema.parse({ ...req.ctx.school.settings, labels: clean });
    const [updated] = await db.update(schools).set({ settings }).where(eq(schools.id, req.ctx.schoolId)).returning();
    await audit(req, 'update', 'Başlıklar', req.ctx.schoolId, Object.keys(clean).length ? `${Object.keys(clean).length} başlık özelleştirildi` : 'Başlıklar varsayılana döndü');
    bus.contentChanged(req.ctx.schoolId);
    return publicSchool(updated!, secrets(req));
  });

  /** İlk giriş sorusu: örnek verilerle mi boş mu başlanacak */
  app.post('/api/schools/:schoolId/onboarding', { preHandler: [app.authenticate, schoolGuard('settings.manage')] }, async (req) => {
    const { sample } = parse(z.object({ sample: z.boolean() }), req.body);
    const id = req.ctx.schoolId;
    // Çift tıklamada iki kez örnek veri eklenmesin: soru tek seferde "cevaplandı" yapılır
    const [claimed] = await db
      .update(schools)
      .set({ onboarding: sample ? 'sample' : 'empty' })
      .where(and(eq(schools.id, id), eq(schools.onboarding, 'pending')))
      .returning();
    if (!claimed) throw conflict('Bu soru zaten cevaplandı.');
    if (!sample) return publicSchool(claimed, secrets(req));
    try {
      const { ids } = await seedSchoolContent(db, id, { storage, timezone: claimed.timezone });
      const [updated] = await db.update(schools).set({ sampleData: ids }).where(eq(schools.id, id)).returning();
      await audit(req, 'create', 'Örnek veriler', id, claimed.name);
      bus.contentChanged(id);
      return publicSchool(updated!, secrets(req));
    } catch (err) {
      await db.update(schools).set({ onboarding: 'pending' }).where(eq(schools.id, id));
      throw err;
    }
  });

  /** Örnek verileri temizler: yalnızca örnek olarak eklenen kayıtlar silinir, okulun kendi girdiği veriler kalır */
  app.post('/api/schools/:schoolId/sample-data/clear', { preHandler: [app.authenticate, schoolGuard('settings.manage')] }, async (req) => {
    const id = req.ctx.schoolId;
    const sampleData = (req.ctx.school.sampleData ?? {}) as SampleData;
    const [updated] = await db.transaction(async (tx) => {
      for (const [key, table] of Object.entries(SAMPLE_TABLES) as [keyof typeof SAMPLE_TABLES, (typeof SAMPLE_TABLES)[keyof typeof SAMPLE_TABLES]][]) {
        const rowIds = sampleData[key];
        if (rowIds?.length) await tx.delete(table).where(and(eq(table.schoolId, id), inArray(table.id, rowIds)));
      }
      return tx.update(schools).set({ sampleData: null }).where(eq(schools.id, id)).returning();
    });
    await audit(req, 'delete', 'Örnek veriler', id, updated!.name);
    bus.contentChanged(id);
    return publicSchool(updated!, secrets(req));
  });

  app.get('/api/schools/:schoolId/stats', member, async (req) => {
    const id = req.ctx.schoolId;
    const now = new Date();
    const [[a], [t], [s], screenRows] = await Promise.all([
      db
        .select({ n: count() })
        .from(announcements)
        .where(
          and(
            eq(announcements.schoolId, id),
            eq(announcements.isActive, true),
            or(isNull(announcements.startsAt), lte(announcements.startsAt, now)),
            or(isNull(announcements.endsAt), gte(announcements.endsAt, now)),
          ),
        ),
      db.select({ n: count() }).from(teachers).where(eq(teachers.schoolId, id)),
      db.select({ n: count() }).from(students).where(eq(students.schoolId, id)),
      db.select({ id: screens.id }).from(screens).where(eq(screens.schoolId, id)),
    ]);
    return {
      activeAnnouncements: a?.n ?? 0,
      teachers: t?.n ?? 0,
      students: s?.n ?? 0,
      screens: screenRows.length,
      screensOnline: screenRows.filter((r) => bus.isOnline(r.id)).length,
    };
  });

  /**
   * Etkinlik geçmişini temizler: yalnızca okul müdürü. Temizleyen ve silinen kayıt sayısı yeni bir kayıt olarak kalır;
   * son yedek ve geri yükleme kaydı da kalır (Okul yedeği bölümündeki tarih bundan okunur).
   */
  app.delete('/api/schools/:schoolId/audit', { preHandler: [app.authenticate, schoolGuard()], config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const { role, isSupport, schoolId } = req.ctx;
    if (role !== 'owner' || isSupport) throw forbidden('Etkinlik geçmişini yalnızca okul müdürü temizler.');
    const gone = await db
      .delete(auditLogs)
      .where(and(eq(auditLogs.schoolId, schoolId), sql`${auditLogs.id} not in (select distinct on (action) id from audit_logs where school_id = ${schoolId} and entity = 'backup' order by action, created_at desc)`))
      .returning({ id: auditLogs.id });
    await audit(req, 'delete', 'Etkinlik geçmişi', null, `Geçmiş temizlendi (${gone.length} kayıt)`);
    return { ok: true, count: gone.length };
  });

  app.get('/api/schools/:schoolId/audit', { preHandler: [app.authenticate, schoolGuard('users.manage')] }, async (req) => {
    const { before } = req.query as { before?: string };
    return db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        entity: auditLogs.entity,
        entityId: auditLogs.entityId,
        summary: auditLogs.summary,
        createdAt: auditLogs.createdAt,
        userName: users.fullName,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.userId))
      .where(
        and(
          eq(auditLogs.schoolId, req.ctx.schoolId),
          before && !Number.isNaN(Date.parse(before)) ? sql`${auditLogs.createdAt} < ${new Date(before)}` : undefined,
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
  });

  /** Paneldeki canlı önizleme için 30 dakikalık, yalnızca okuma yapabilen pano anahtarı */
  /** Okul müdürü müdürlüğü devreder (yeni müdür okuldaki bir kullanıcı ya da e-postayla davet edilen kişi) */
  app.post('/api/schools/:schoolId/transfer-ownership', member, async (req) => {
    if (req.ctx.isSupport || req.ctx.role !== 'owner') throw forbidden('Müdürlüğü yalnızca okul müdürü devredebilir.');
    const input = parse(ownershipTransferSchema, req.body);
    return transferOwnership(app.deps, { schoolId: req.ctx.schoolId, byUserId: req.ctx.userId, input });
  });

  app.post('/api/schools/:schoolId/preview-token', member, async (req) => ({
    token: app.jwt.sign({ typ: 'preview', sch: req.ctx.schoolId }, { expiresIn: '30m' }),
  }));

  app.post(
    '/api/schools/:schoolId/uploads',
    { preHandler: [app.authenticate, schoolGuard()], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      // Duyuru, okul ayarları (logo, özel gün görseli), başarılar / haftanın kitabı fotoğrafları ve destek talebi eki
      const canUpload = req.ctx.permissions.some(
        (p) => p === 'announcements.manage' || p === 'settings.manage' || p === 'highlights.manage' || p === 'support.contact',
      );
      if (!canUpload) throw forbidden();
      const file = await req.file();
      if (!file) throw badRequest('Dosya bulunamadı.');
      const data = await file.toBuffer();
      const url = await storage.saveImage(req.ctx.schoolId, data);
      return reply.status(201).send({ url });
    },
  );

  app.get('/api/geocode', { preHandler: app.authenticate, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { q } = parse(z.object({ q: z.string().trim().min(2).max(80) }), req.query);
    try {
      return await geocode(q);
    } catch {
      throw badRequest('Konum servisine şu an ulaşılamıyor. Enlem ve boylamı elle girebilirsiniz.');
    }
  });

  /* ---------- Platform (SaaS) yönetimi: yalnızca platform yöneticisi ---------- */

  const platform = {
    preHandler: [
      app.authenticate,
      async (req: Parameters<typeof app.authenticate>[0]) => {
        if (!accessUser(req).sa) throw forbidden();
      },
    ],
  };

  app.get('/api/platform/schools', platform, async (req) => {
    const rows = await db
      .select({ school: schools, screens: count(screens.id) })
      .from(schools)
      .leftJoin(screens, eq(screens.schoolId, schools.id))
      .groupBy(schools.id)
      .orderBy(desc(schools.createdAt));
    // Panelde açılabilen okullar: üyesi olunan ya da destek erişimi süren (KVKK)
    const own = new Set((await db.select({ id: memberships.schoolId }).from(memberships).where(eq(memberships.userId, accessUser(req).sub))).map((m) => m.id));
    const owners = await schoolOwners(app.deps);
    const changes = new Map((await db.select().from(ownerChanges)).map((c) => [c.schoolId, { fullName: c.fullName, effectiveAt: c.effectiveAt.toISOString(), objected: Boolean(c.objectedAt) }]));
    const dupCodes = await duplicateInstitutionCodes(app.deps);
    const now = Date.now();
    // Çevrimiçi pano sayısı (cihaz bağlantısı; okulun içeriği değil)
    const screenRows = await db.select({ id: screens.id, schoolId: screens.schoolId }).from(screens);
    const online = new Map<string, number>();
    for (const sc of screenRows) if (app.deps.bus.isOnline(sc.id)) online.set(sc.schoolId, (online.get(sc.schoolId) ?? 0) + 1);
    return rows.map((r) => ({
      ...publicSchool(r.school),
      ...platformPlace(r.school),
      // Okul müdürünün adı ve e-postası (müdürü değiştirmek için; okulun diğer verileri KVKK gereği kapalı)
      owner: owners.get(r.school.id) ?? null,
      /** Bekleyen ya da müdürün itiraz ettiği müdür değişikliği */
      ownerChange: changes.get(r.school.id) ?? null,
      screenCount: r.screens,
      screensOnline: online.get(r.school.id) ?? 0,
      contactPhone: r.school.contactPhone,
      createdAt: r.school.createdAt,
      /** Aynı kurum kodu başka bir okulda da kayıtlı */
      codeShared: Boolean(r.school.institutionCode && dupCodes.has(r.school.institutionCode)),
      /** Onay bekleyen deneme kötüye kullanımı işaretleri (onaylanınca boş döner) */
      trialFlags: r.school.trialApprovedAt ? [] : r.school.trialFlags,
      member: own.has(r.school.id),
      featureOverrides: r.school.featureOverrides,
      requestedPlan: r.school.requestedPlan,
      canOpen: own.has(r.school.id) || (r.school.supportAccessUntil?.getTime() ?? 0) > now,
    }));
  });

  app.post('/api/platform/schools', platform, async (req, reply) => {
    const body = parse(createSchoolSchema, req.body);
    const [taken] = await db.select({ id: schools.id }).from(schools).where(eq(schools.slug, body.slug));
    if (taken) throw conflict('Bu kısa ad kullanılıyor.');
    const email = body.ownerEmail.toLowerCase();

    const result = await db.transaction(async (tx) => {
      let [owner] = await tx.select().from(users).where(eq(users.email, email));
      if (!owner) {
        if (!body.ownerPassword) throw badRequest('Yeni okul müdürü için bir şifre belirleyin.');
        checkPassword(body.ownerPassword, [body.ownerName, email, body.name]);
        [owner] = await tx
          .insert(users)
          .values({ email, fullName: body.ownerName, passwordHash: await hashPassword(body.ownerPassword), mustChangePassword: true })
          .returning();
      }
      const [school] = await tx
        .insert(schools)
        .values({
          name: body.name,
          slug: body.slug,
          plan: body.plan,
          maxScreens: body.maxScreens,
          ...(body.plan === 'trial' ? {} : await planDates(tx as unknown as typeof db, await currentPlanYear(tx as unknown as typeof db))),
          trialEndsAt: body.plan === 'trial' ? new Date(Date.now() + 30 * 86400_000) : null,
          onboarding: 'pending',
        })
        .returning();
      if (owner!.isSuperAdmin) throw badRequest(PLATFORM_MEMBER_ERROR);
      await tx.insert(memberships).values({ userId: owner!.id, schoolId: school!.id, role: 'owner' });
      return school!;
    });
    return reply.status(201).send(publicSchool(result));
  });

  /**
   * Platform yöneticisi: okulun müdürünü değiştirir (müdür ayrılmış ve devretmemişse). Yeni müdür ad ve e-postayla.
   * Değişiklik 48 saat bekler; mevcut müdüre bildirilir ve müdür itiraz edebilir.
   */
  app.put('/api/platform/schools/:id/owner', platform, async (req) => {
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    const input = parse(ownershipTransferSchema, req.body);
    // Platform yöneticisi okulun kullanıcı listesini göremez: yalnızca ad ve e-posta ile
    if (input.memberId) throw badRequest('Yeni müdürün adını ve e-postasını yazın.');
    return requestOwnerChange(app.deps, { schoolId: id, byUserId: accessUser(req).sub, input });
  });

  app.patch('/api/platform/schools/:id', platform, async (req) => {
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    const { extendTrialDays, renewPlan, approveTrial, featureOverrides: overrideChanges, ...body } = parse(adminUpdateSchoolSchema, req.body);
    const [current] = await db.select().from(schools).where(eq(schools.id, id));
    if (!current) throw notFound();
    // Okula özel istisna: null olan özellik pakete bırakılır
    const overrides: FeatureOverrides = { ...current.featureOverrides };
    for (const [k, v] of Object.entries(overrideChanges ?? {}) as [Feature, boolean | null | undefined][]) {
      if (v === null) delete overrides[k];
      else if (typeof v === 'boolean') overrides[k] = v;
    }
    const plan = body.plan ?? current.plan;
    // Ücretli paket: ilk geçişte bugünün eğitim yılı, yenilemede bir sonraki yıl (bittiyse en az bugünün yılı)
    let year: Partial<typeof schools.$inferInsert> = plan === 'trial' ? { planYear: null, planEndsAt: null } : {};
    if (plan !== 'trial' && (current.plan === 'trial' || current.planYear == null || renewPlan)) {
      const now = await currentPlanYear(db);
      year = await planDates(db, renewPlan && current.planYear != null ? Math.max(current.planYear + 1, now) : now);
    }
    const trial: Partial<typeof schools.$inferInsert> =
      plan !== 'trial'
        ? // Ücretli pakette deneme bitişi yok
          { trialEndsAt: null, trialNotice: null }
        : extendTrialDays
          ? {
              trialEndsAt: new Date(Math.max(Date.now(), current.trialEndsAt?.getTime() ?? 0) + extendTrialDays * 86400_000),
              trialNotice: null,
            }
          : current.plan !== 'trial'
            ? { trialEndsAt: new Date(Date.now() + 30 * 86400_000), trialNotice: null }
            : {};
    // Onay bekleyen (deneme kötüye kullanımı işaretli) okulu açmak onay sayılır; müdüre "okulunuz hazır" e-postası gider
    const flagged = current.trialFlags.length > 0 && !current.trialApprovedAt;
    const approving = flagged && (approveTrial || (body.isActive === true && !current.isActive));
    const review: Partial<typeof schools.$inferInsert> = approving ? { trialApprovedAt: new Date(), isActive: true } : {};
    // Abonelik kapanınca verilerin silinme süreci başlar; üyelik yeniden başlarsa silme tarihi hemen kalkar
    const next = { ...current, ...body, ...trial, ...year, ...review };
    const closedAt = next.isActive ? null : current.isActive ? new Date() : current.closedAt;
    const purge = membershipEnd({ ...next, closedAt }) ? { closedAt } : { closedAt, purgeAt: null, purgeWarnedAt: null };
    const [updated] = await db
      .update(schools)
      .set({ ...body, ...trial, ...year, ...review, ...purge, ...(overrideChanges ? { featureOverrides: overrides } : {}) })
      .where(eq(schools.id, id))
      .returning();
    if (!updated) throw notFound();
    await tellFeatureChanges(app.deps, current, updated).catch(() => {});
    if (approving && !current.isActive) {
      const owner = (await schoolOwners(app.deps)).get(id);
      if (owner) {
        await trySendMail(app.deps.env, {
          to: owner.email,
          subject: 'Okulyayın · okulunuz hazır',
          text: `Merhaba ${owner.fullName},\n\n${schoolFullName(updated.name, updated.settings?.schoolType)} için Okulyayın hesabınız açıldı. Kayıtta belirlediğiniz şifreyle giriş yapabilirsiniz:\n${app.deps.env.PUBLIC_URL.replace(/\/$/, '')}/giris\n`,
        });
      }
    }
    bus.contentChanged(id);
    return publicSchool(updated);
  });
}
