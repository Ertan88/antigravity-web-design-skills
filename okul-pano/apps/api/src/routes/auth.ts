import { checkUserPassword } from '../lib/passwordRule.ts';
import { branchIsVocational, changePasswordSchema, initialPasswordSchema, effectivePermissions, schoolFullName, isInternshipSubject, loginSchema, pushTokenSchema, updateProfileSchema } from '@okulpano/shared';
import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { accessUser } from '../context.ts';
import { accountLinks, auditLogs, memberships, passkeys, trustedDevices, notifications, pushTokens, schools, sessions, teacherBranches, teachers, teacherTitles, timetableEntries, users } from '../db/schema.ts';
import { burnPasswordCheck, hashPassword, randomToken, sha256, verifyPassword } from '../lib/crypto.ts';
import { dropLinksTo } from '../lib/accountLinks.ts';
import { mfaRoutes } from './mfa.ts';
import { passkeyRoutes } from './passkeys.ts';
import { noteLogin } from '../lib/loginLog.ts';
import { clearFailures, lockedFor, noteFailure } from '../lib/loginLock.ts';
import { badRequest, conflict, HttpError, notFound, parse, unauthorized } from '../lib/errors.ts';

const ACCESS_TTL = '15m';
const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000;
const COOKIE = 'op_refresh';
/** Aynı anahtarla aynı anda gelen yenilemeler için süre */
const REFRESH_GRACE_MS = 60_000;

/** Adres başına geniş sınır: aynı okul ağından dakikada en çok 120 giriş denemesi */
const ipHits = new Map<string, { n: number; start: number }>();
async function loginIpLimit(req: FastifyRequest) {
  const now = Date.now();
  const h = ipHits.get(req.ip);
  const cur = h && now - h.start < 60_000 ? h : { n: 0, start: now };
  cur.n += 1;
  ipHits.set(req.ip, cur);
  if (ipHits.size > 10_000) for (const [k, v] of ipHits) if (now - v.start > 60_000) ipHits.delete(k);
  if (cur.n > 120) throw new HttpError(429, 'Bu ağdan çok sayıda giriş denendi. Bir dakika sonra yeniden deneyin.', 'too_many');
}

export async function authRoutes(app: FastifyInstance) {
  const { db, env } = app.deps;
  const secureCookie = env.NODE_ENV === 'production';

  function setRefreshCookie(reply: FastifyReply, token: string) {
    reply.setCookie(COOKIE, token, {
      httpOnly: true,
      secure: secureCookie,
      sameSite: 'lax',
      path: '/api/auth',
      maxAge: REFRESH_TTL_MS / 1000,
    });
  }

  async function issueSession(req: FastifyRequest, userId: string, viaUserId: string | null = null, lockedAt: Date | null = null, prevTokenHash: string | null = null) {
    const refreshToken = randomToken('rt');
    const [row] = await db.insert(sessions).values({
      userId,
      viaUserId,
      lockedAt,
      prevTokenHash,
      tokenHash: sha256(refreshToken),
      userAgent: req.headers['user-agent']?.slice(0, 200) ?? null,
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
    }).returning({ id: sessions.id });
    // Günde bir kez yazılır; saat ayrıntısı gerekmez
    await db
      .update(users)
      .set({ lastSeenAt: new Date() })
      .where(and(eq(users.id, userId), or(isNull(users.lastSeenAt), lt(users.lastSeenAt, new Date(Date.now() - 24 * 3600_000)))));
    return { token: refreshToken, id: row!.id };
  }

  function accessToken(user: { id: string; isSuperAdmin: boolean; totpEnabledAt: Date | null; mustChangePassword?: boolean }, sid: string) {
    return app.jwt.sign(
      { typ: 'access', sub: user.id, sa: user.isSuperAdmin, sid, mfa: Boolean(user.totpEnabledAt), ...(user.mustChangePassword ? { pwc: true } : {}) },
      { expiresIn: ACCESS_TTL },
    );
  }

  const mfa = await mfaRoutes(app, { issueSession, accessToken, setRefreshCookie });
  await passkeyRoutes(app);

  /*
   * Giriş hız sınırı: okul ağında bütün öğretmenler aynı internet adresinden çıkar. Sınır yalnızca adrese bağlı olsaydı
   * sabah aynı dakikada giriş yapan okul engellenirdi. Bu yüzden adres + e-posta başına 10/dk, adres başına geniş 120/dk;
   * ayrıca bir hesaba art arda 5 hatalı girişte o hesap 5 dakika bekletilir (şifre deneme saldırısı).
   */
  app.post(
    '/api/auth/login',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute',
          // Sınır gövde okunduktan sonra uygulanır: anahtardaki e-posta ancak o zaman bilinir. (Varsayılan onRequest'te
          // gövde henüz yoktur; anahtar yalnızca adres olur ve aynı okul ağındaki herkes dakikada toplam 10 girişle kalırdı.)
          hook: 'preHandler',
          keyGenerator: (req: FastifyRequest) => `${req.ip}|${String((req.body as { email?: unknown } | undefined)?.email ?? '').toLowerCase().slice(0, 200)}`,
        },
      },
      preHandler: loginIpLimit,
    },
    async (req, reply) => {
    const body = parse(loginSchema, req.body);
    const email = body.email.toLowerCase();
    const wait = await lockedFor(db, email);
    const [user] = await db.select().from(users).where(eq(users.email, email));
    if (wait > 0) {
      await noteLogin(app.deps, req, { result: 'locked', method: 'password', userId: user?.id, email });
      throw new HttpError(429, `Bu hesapla çok sayıda hatalı giriş denendi. ${Math.ceil(wait / 60)} dakika sonra yeniden deneyin.`, 'too_many');
    }
    if (!user) {
      await burnPasswordCheck(body.password);
      await noteFailure(db, email);
      await noteLogin(app.deps, req, { result: 'unknown_account', method: 'password', email });
      throw unauthorized('E-posta ya da şifre hatalı.');
    }
    if (!(await verifyPassword(body.password, user.passwordHash))) {
      await noteFailure(db, email);
      await noteLogin(app.deps, req, { result: 'bad_password', method: 'password', userId: user.id });
      throw unauthorized('E-posta ya da şifre hatalı.');
    }
    await clearFailures(db, email);
    // İki adımlı doğrulama açıksa (ve bu cihaz hatırlanmıyorsa) oturum açılmaz; kod adımına geçilir
    if (await mfa.needsCode(req, user, body.trustToken)) return mfa.mfaChallenge(user.id);

    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
    await noteLogin(app.deps, req, { result: 'ok', method: 'password', userId: user.id });
    const s = await issueSession(req, user.id);
    setRefreshCookie(reply, s.token);
    return {
      accessToken: accessToken(user, s.id),
      ...(body.client === 'mobile' ? { refreshToken: s.token } : {}),
    };
    },
  );

  /*
   * Panel kilidi: 30 dakika işlem yapılmazsa panel ekranı kilitlenir ve oturum burada da kilitli işaretlenir; şifre
   * girilmeden yeni erişim anahtarı verilmez (sayfayı yenilemek ya da tarayıcı ayarıyla oynamak kilidi açmaz).
   * Açık panel çalışırken en geç 10-15 dakikada bir yenilenir; bundan uzun süre hiç yenilenmemiş oturumda sekme kapatılmış
   * ya da bilgisayar uyumuştur: panel haber vermese de kilitli sayılır. Telefon uygulaması (gövdeyle yenileyen) etkilenmez.
   */
  const PANEL_STALE_MS = 45 * 60_000;
  const isLocked = (s: typeof sessions.$inferSelect) => Boolean(s.lockedAt) || Date.now() - s.createdAt.getTime() > PANEL_STALE_MS;
  const lockedBody = (user: { fullName: string }) => ({ error: 'locked', message: 'Ekran kilitli. Devam etmek için şifrenizi girin.', name: user.fullName });

  async function panelSession(req: FastifyRequest) {
    const token = req.cookies[COOKIE];
    if (!token) return null;
    const [row] = await db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(or(eq(sessions.tokenHash, sha256(token)), eq(sessions.prevTokenHash, sha256(token))), gt(sessions.expiresAt, new Date())))
      // Çerezdeki anahtarın kendi oturumu önce; yoksa onun yerine geçen en yeni oturum
      .orderBy(sql`${sessions.tokenHash} = ${sha256(token)} desc`, desc(sessions.createdAt))
      .limit(1);
    return row ?? null;
  }

  /**
   * Yenileme anahtarını kullanır. Anahtar bir kez kullanılır ve yerine yenisi geçer; ama yanıt cihaza ulaşmamış olabilir
   * (zayıf internet). O zaman cihaz eski anahtarı yeniden gönderir ve yerine geçen anahtar henüz hiç kullanılmamıştır:
   * oturum eski anahtarla sürer. Yerine geçen anahtar kullanıldıysa (cihaz onu almış demektir) eski anahtar geçersizdir.
   */
  async function takeSession(tokenHash: string) {
    const alive = gt(sessions.expiresAt, new Date());
    const [own] = await db.delete(sessions).where(and(eq(sessions.tokenHash, tokenHash), alive)).returning();
    if (own) return own;
    const [next] = await db.select().from(sessions).where(and(eq(sessions.prevTokenHash, tokenHash), alive)).orderBy(desc(sessions.createdAt)).limit(1);
    if (!next) return null;
    // Aynı anda yenileyen iki sekme: ilk 60 saniyede öteki sekmenin aldığı anahtar da geçerli kalır
    if (Date.now() - next.createdAt.getTime() < REFRESH_GRACE_MS) return next;
    const [late] = await db.delete(sessions).where(eq(sessions.id, next.id)).returning();
    return late ?? null;
  }

  app.post('/api/auth/lock', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const held = await panelSession(req);
    if (!held) throw unauthorized('Oturumun süresi doldu, lütfen yeniden giriş yapın.');
    await db.update(sessions).set({ lockedAt: new Date() }).where(eq(sessions.id, held.session.id));
    return { name: held.user.fullName };
  });

  app.post('/api/auth/unlock', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(z.object({ password: z.string().min(1, 'Şifrenizi yazın').max(200) }), req.body);
    const held = await panelSession(req);
    if (!held) throw unauthorized('Oturumun süresi doldu, lütfen yeniden giriş yapın.');
    const { session, user } = held;
    const wait = await lockedFor(db, user.email);
    if (wait > 0) {
      await noteLogin(app.deps, req, { result: 'locked', method: 'password', userId: user.id });
      throw new HttpError(429, `Çok sayıda hatalı şifre denendi. ${Math.ceil(wait / 60)} dakika sonra yeniden deneyin.`, 'too_many');
    }
    if (!(await verifyPassword(body.password, user.passwordHash))) {
      await noteFailure(db, user.email);
      await noteLogin(app.deps, req, { result: 'bad_password', method: 'password', userId: user.id });
      throw badRequest('Şifre hatalı.');
    }
    await clearFailures(db, user.email);
    await db.delete(sessions).where(eq(sessions.id, session.id));
    const s = await issueSession(req, user.id, session.viaUserId);
    setRefreshCookie(reply, s.token);
    return { accessToken: accessToken(user, s.id) };
  });

  /** Yenileme anahtarı her kullanımda döndürülür (rotation); yerine geçen anahtar kullanıldıktan sonra eskisi işe yaramaz. */
  app.post('/api/auth/refresh', async (req, reply) => {
    const fromBody = (req.body as { refreshToken?: unknown } | undefined)?.refreshToken;
    const token = typeof fromBody === 'string' ? fromBody : req.cookies[COOKIE];
    if (!token) throw unauthorized();
    if (typeof fromBody !== 'string') {
      const held = await panelSession(req);
      if (held && isLocked(held.session)) return reply.status(423).send(lockedBody(held.user));
    }
    const session = await takeSession(sha256(token));
    if (!session) {
      if (typeof fromBody !== 'string') reply.clearCookie(COOKIE, { path: '/api/auth' });
      throw unauthorized('Oturumun süresi doldu, lütfen yeniden giriş yapın.');
    }
    const [user] = await db.select().from(users).where(eq(users.id, session.userId));
    if (!user) throw unauthorized();
    // Hesap geçişiyle açılmış oturum yenilenince de "Platform hesabına dön" bilgisi korunur
    const s = await issueSession(req, user.id, session.viaUserId, session.lockedAt, sha256(token));
    // Uygulama (/app) kendi anahtarını yenilerken aynı tarayıcıdaki panelin çerezine dokunmaz: yoksa kilitli panelin
    // yerine açık bir oturum geçerdi. Çerez zaten aynı oturumunsa (uygulamadan giriş yapılmışsa) birlikte yenilenir.
    if (typeof fromBody !== 'string' || req.cookies[COOKIE] === fromBody) setRefreshCookie(reply, s.token);
    return {
      accessToken: accessToken(user, s.id),
      ...(typeof fromBody === 'string' ? { refreshToken: s.token } : {}),
    };
  });

  /**
   * Panelden uygulamanın web sürümüne (/app) geçiş: paneldeki oturumla (yalnızca çerez) aynı kişiye ayrı bir
   * oturum açılır ve yenileme anahtarı döner; /app bunu kendi deposuna yazar, kişi ikinci kez giriş yapmaz.
   * Çerez SameSite=lax olduğu için başka sitelerden gelen istekte gönderilmez; özel başlık da ön kontrol (CORS)
   * gerektirir ve sunucu başka kökene izin vermez. Paneldeki oturum değişmez.
   */
  app.post('/api/auth/app-session', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    if (req.headers['x-okul-handoff'] !== '1') throw unauthorized();
    const token = req.cookies[COOKIE];
    if (!token) throw unauthorized();
    const [session] = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())));
    if (!session) throw unauthorized('Oturumun süresi doldu, lütfen yeniden giriş yapın.');
    const [user] = await db.select().from(users).where(eq(users.id, session.userId));
    if (!user) throw unauthorized();
    if (isLocked(session)) throw new HttpError(423, lockedBody(user).message, 'locked');
    return { userId: user.id, refreshToken: (await issueSession(req, user.id)).token };
  });

  /**
   * Telefonda kayıtlı, o an açık olmayan hesap (hızlı hesap geçişi): yenileme anahtarıyla doğrulanır, anahtar
   * değişmez. link/unlink: bu telefonun bildirimleri o hesaba gelsin ya da gelmesin; summary: okunmamış bildirim sayısı.
   */
  const deviceAccountSchema = z.object({
    refreshToken: z.string().min(10).max(300),
    op: z.enum(['link', 'unlink', 'summary']),
    token: pushTokenSchema.shape.token.optional(),
    platform: z.enum(['android', 'ios', 'web']).optional(),
  });
  app.post('/api/auth/device-account', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const body = parse(deviceAccountSchema, req.body);
    const [session] = await db
      .select({ userId: sessions.userId })
      .from(sessions)
      .where(and(eq(sessions.tokenHash, sha256(body.refreshToken)), gt(sessions.expiresAt, new Date())));
    if (!session) throw unauthorized('Oturumun süresi doldu, lütfen yeniden giriş yapın.');
    if (body.op === 'summary') {
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(notifications)
        .where(and(eq(notifications.userId, session.userId), isNull(notifications.readAt)));
      return { unread: row?.n ?? 0 };
    }
    if (!body.token) throw badRequest('Telefon anahtarı gerekli.');
    if (body.op === 'unlink') {
      await db.delete(pushTokens).where(and(eq(pushTokens.token, body.token), eq(pushTokens.userId, session.userId)));
    } else {
      await db
        .insert(pushTokens)
        .values({ userId: session.userId, token: body.token, platform: body.platform ?? 'android' })
        .onConflictDoUpdate({ target: [pushTokens.token, pushTokens.userId], set: { platform: body.platform ?? 'android' } });
    }
    return { ok: true };
  });

  /*
   * Platform yöneticisinin web hesap geçişi (yalnızca platform yöneticisi rolü; e-postaya bağlı değildir).
   * Platform hesabı kendi okul hesabını bir kez o hesabın e-posta ve şifresiyle bağlar; sonra tek dokunuşla geçer.
   * Geçişle açılan okul oturumunda geçişi yapan platform hesabı işaretlenir; "Platform hesabına dön" yalnızca o
   * oturumda çalışır. Doğrulama 12 saatten eskiyse geçişte platform hesabının şifresi yeniden sorulur.
   * Uç noktalar yalnızca panel çereziyle çalışır ve özel başlık ister (başka siteden istek gönderilemez).
   * Platform ile okul ayrı kalır: okul hesabı ayrı bir kullanıcıdır, platform hesabı okula üye olmaz (KVKK).
   */
  const LINK_FRESH_MS = 12 * 3600 * 1000;
  const linkSchema = z.object({ email: z.string().trim().email().max(200), password: z.string().min(1).max(200), code: z.string().trim().max(12).optional() });
  const switchSchema = z.object({ password: z.string().min(1).max(200).optional() });

  async function cookieSession(req: FastifyRequest) {
    if (req.headers['x-okul-switch'] !== '1') throw unauthorized();
    const token = req.cookies[COOKIE];
    if (!token) throw unauthorized();
    const [session] = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())));
    if (!session) throw unauthorized('Oturumun süresi doldu, lütfen yeniden giriş yapın.');
    const [user] = await db.select().from(users).where(eq(users.id, session.userId));
    if (!user) throw unauthorized();
    if (isLocked(session)) throw new HttpError(423, lockedBody(user).message, 'locked');
    return { session, user };
  }

  /** Okul hesabının ilk üyeliği: okul adı (türüyle), kadrodaki ünvan ve branş (hesap geçiş düğmesinde) */
  async function firstMembership(userId: string) {
    const [row] = await db
      .select({ name: schools.name, settings: schools.settings, role: memberships.role, title: teacherTitles.name, branch: teacherBranches.name })
      .from(memberships)
      .innerJoin(schools, eq(schools.id, memberships.schoolId))
      .leftJoin(teachers, eq(teachers.id, memberships.teacherId))
      .leftJoin(teacherTitles, eq(teacherTitles.id, teachers.titleId))
      .leftJoin(teacherBranches, eq(teacherBranches.id, teachers.branchId))
      .where(eq(memberships.userId, userId))
      .orderBy(asc(memberships.createdAt))
      .limit(1);
    if (!row) return null;
    const roleLabel = row.role === 'owner' ? 'Okul müdürü' : row.role === 'admin' ? 'Müdür yardımcısı' : null;
    return { schoolName: schoolFullName(row.name, row.settings?.schoolType), title: row.title?.trim() || roleLabel, branch: row.branch?.trim() || null };
  }

  /** Okul hesabının ilk okulu (türüyle) ya da hiç üyeliği yoksa null */
  async function firstSchoolName(userId: string) {
    const [row] = await db
      .select({ name: schools.name, settings: schools.settings })
      .from(memberships)
      .innerJoin(schools, eq(schools.id, memberships.schoolId))
      .where(eq(memberships.userId, userId))
      .orderBy(asc(memberships.createdAt))
      .limit(1);
    return row ? schoolFullName(row.name, row.settings?.schoolType) : null;
  }

  type Ctx = Awaited<ReturnType<typeof cookieSession>>;
  /** Bu oturum için bağlantı: platform hesabındaysa kendi bağlantısı, okul hesabındaysa geçişle geldiği bağlantı */
  async function linkFor({ session, user }: Ctx) {
    if (user.isSuperAdmin) {
      const [link] = await db.select().from(accountLinks).where(eq(accountLinks.platformUserId, user.id));
      return link ? { link, side: 'platform' as const } : null;
    }
    if (!session.viaUserId) return null;
    const [link] = await db
      .select()
      .from(accountLinks)
      .where(and(eq(accountLinks.platformUserId, session.viaUserId), eq(accountLinks.schoolUserId, user.id)));
    return link ? { link, side: 'school' as const } : null;
  }

  async function linkStatus(ctx: Ctx) {
    const found = await linkFor(ctx);
    if (!found) return { side: ctx.user.isSuperAdmin ? ('platform' as const) : ('none' as const), linked: false };
    const otherId = found.side === 'platform' ? found.link.schoolUserId : found.link.platformUserId;
    const [other] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, otherId));
    return {
      side: found.side,
      linked: true,
      name: other?.fullName ?? '',
      ...((await firstMembership(found.link.schoolUserId)) ?? { schoolName: null, title: null, branch: null }),
      needsPassword: Date.now() - found.link.verifiedAt.getTime() > LINK_FRESH_MS,
    };
  }

  app.get('/api/auth/linked-account', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => linkStatus(await cookieSession(req)));

  app.post('/api/auth/linked-account', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const ctx = await cookieSession(req);
    if (!ctx.user.isSuperAdmin) throw new HttpError(403, 'Bu işlem yalnızca platform yöneticisine açıktır.', 'forbidden');
    const body = parse(linkSchema, req.body);
    const email = body.email.toLowerCase();
    const wait = await lockedFor(db, email);
    if (wait > 0) throw new HttpError(429, `Bu hesapla çok sayıda hatalı giriş denendi. ${Math.ceil(wait / 60)} dakika sonra yeniden deneyin.`, 'too_many');
    const [target] = await db.select().from(users).where(eq(users.email, email));
    if (!target) {
      await burnPasswordCheck(body.password);
      await noteFailure(db, email);
      throw badRequest('E-posta ya da şifre hatalı.');
    }
    if (!(await verifyPassword(body.password, target.passwordHash))) {
      await noteFailure(db, email);
      throw badRequest('E-posta ya da şifre hatalı.');
    }
    await clearFailures(db, email);
    if (target.isSuperAdmin) throw badRequest('Platform hesabı bağlanamaz; okul hesabınızı girin.');
    // Okul hesabında iki adımlı doğrulama açıksa bağlarken o hesabın kodu da istenir
    if (target.totpSecret) {
      if (!body.code) throw new HttpError(400, 'Okul hesabınızın doğrulama kodunu girin.', 'mfa_code');
      if (!(await mfa.checkSecondFactor(target, { code: body.code }))) throw new HttpError(400, 'Doğrulama kodu hatalı.', 'mfa_code');
    }
    if (!(await firstSchoolName(target.id))) throw badRequest('Bu hesap hiçbir okula bağlı değil.');
    const now = new Date();
    await db
      .insert(accountLinks)
      .values({ platformUserId: ctx.user.id, schoolUserId: target.id, verifiedAt: now })
      .onConflictDoUpdate({ target: accountLinks.platformUserId, set: { schoolUserId: target.id, verifiedAt: now } });
    return linkStatus(ctx);
  });

  app.delete('/api/auth/linked-account', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const ctx = await cookieSession(req);
    if (!ctx.user.isSuperAdmin) throw new HttpError(403, 'Bu işlem yalnızca platform yöneticisine açıktır.', 'forbidden');
    await db.delete(accountLinks).where(eq(accountLinks.platformUserId, ctx.user.id));
    // Bu bağlantıyla açılmış okul oturumlarının geri dönüş işareti de geçersizleşir
    await db.update(sessions).set({ viaUserId: null }).where(eq(sessions.viaUserId, ctx.user.id));
    return reply.status(204).send();
  });

  app.post('/api/auth/switch-account', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const ctx = await cookieSession(req);
    const body = parse(switchSchema, req.body ?? {});
    const found = await linkFor(ctx);
    if (!found) throw new HttpError(403, 'Bağlı hesap yok.', 'forbidden');
    const { link, side } = found;
    const [platformUser] = await db.select().from(users).where(eq(users.id, link.platformUserId));
    const [schoolUser] = await db.select().from(users).where(eq(users.id, link.schoolUserId));
    if (!platformUser?.isSuperAdmin || !schoolUser || schoolUser.isSuperAdmin) throw new HttpError(403, 'Bağlı hesap artık kullanılamıyor.', 'forbidden');
    if (side === 'platform' && !(await firstSchoolName(schoolUser.id))) throw new HttpError(403, 'Okul hesabınız hiçbir okula bağlı değil.', 'forbidden');

    if (Date.now() - link.verifiedAt.getTime() > LINK_FRESH_MS) {
      // Kimliği yeniden doğrulayan, platform hesabının şifresidir (iki yönde de)
      if (!body.password) throw new HttpError(403, 'Güvenlik için platform hesabınızın şifresini girin.', 'reauth');
      const key = platformUser.email;
      const wait = await lockedFor(db, key);
      if (wait > 0) throw new HttpError(429, `Çok sayıda hatalı şifre denendi. ${Math.ceil(wait / 60)} dakika sonra yeniden deneyin.`, 'too_many');
      if (!(await verifyPassword(body.password, platformUser.passwordHash))) {
        await noteFailure(db, key);
        await noteLogin(app.deps, req, { result: 'bad_password', method: 'switch', userId: platformUser.id });
        throw new HttpError(403, 'Şifre hatalı.', 'reauth');
      }
      await clearFailures(db, key);
      await db.update(accountLinks).set({ verifiedAt: new Date() }).where(eq(accountLinks.id, link.id));
    }

    const target = side === 'platform' ? schoolUser : platformUser;
    await db.delete(sessions).where(eq(sessions.id, ctx.session.id));
    await noteLogin(app.deps, req, { result: 'ok', method: 'switch', userId: target.id });
    const s = await issueSession(req, target.id, side === 'platform' ? platformUser.id : null);
    setRefreshCookie(reply, s.token);
    await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, target.id));
    return { accessToken: accessToken(target, s.id) };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const fromBody = (req.body as { refreshToken?: unknown } | undefined)?.refreshToken;
    const token = typeof fromBody === 'string' ? fromBody : req.cookies[COOKIE];
    if (token) await db.delete(sessions).where(or(eq(sessions.tokenHash, sha256(token)), eq(sessions.prevTokenHash, sha256(token))));
    reply.clearCookie(COOKIE, { path: '/api/auth' });
    return reply.status(204).send();
  });

  /**
   * Platform yöneticisinin panelde açabildiği okullar: üyesi olduğu (kendi) okulları ve okul müdürünün süreli
   * destek erişimi verdiği okullar (KVKK). Diğer okulların yalnızca kayıt bilgileri Platform sayfasında görünür.
   */
  async function superAdminSchools(userId: string) {
    const own = await db
      .select({ school: schools, role: memberships.role, permissions: memberships.permissions, teacherId: memberships.teacherId })
      .from(memberships)
      .innerJoin(schools, eq(schools.id, memberships.schoolId))
      .where(eq(memberships.userId, userId))
      .orderBy(asc(schools.name));
    const ownIds = new Set(own.map((r) => r.school.id));
    const support = (await db.select().from(schools).where(gt(schools.supportAccessUntil, new Date())).orderBy(asc(schools.name)))
      .filter((s) => !ownIds.has(s.id))
      .map((school) => ({ school, role: 'owner' as const, permissions: [] as string[], teacherId: null as string | null, support: true }));
    return [...own, ...support];
  }

  app.get('/api/me', { preHandler: app.authenticate }, async (req) => {
    const { sub } = accessUser(req);
    const [user] = await db
      .select({ id: users.id, email: users.email, fullName: users.fullName, isSuperAdmin: users.isSuperAdmin, lastSchoolId: users.lastSchoolId, totpEnabledAt: users.totpEnabledAt, mustChangePassword: users.mustChangePassword })
      .from(users)
      .where(eq(users.id, sub));
    if (!user) throw unauthorized();
    const { lastSchoolId, totpEnabledAt, ...base } = user;
    // İki adımlı doğrulama: açık mı, bu hesapta zorunlu mu (platform yöneticisi)
    const profile = { ...base, mfaEnabled: Boolean(totpEnabledAt), mfaRequired: user.isSuperAdmin && env.PLATFORM_MFA === 'required' };

    const rows = user.isSuperAdmin
      ? await superAdminSchools(sub)
      : await db
          .select({ school: schools, role: memberships.role, permissions: memberships.permissions, teacherId: memberships.teacherId })
          .from(memberships)
          .innerJoin(schools, eq(schools.id, memberships.schoolId))
          .where(eq(memberships.userId, sub))
          .orderBy(asc(schools.name));

    // Öğretmen kaydına bağlı üyelikler: kadrodaki ünvan (ör. Müdür Yardımcısı) ve meslek öğretmeni mi
    // (branşı meslek alanı ya da programında işletmelerde mesleki eğitim dersi var)
    const teacherIds = rows.map((r) => r.teacherId).filter((x): x is string => Boolean(x));
    const info = new Map<string, { title: string | null; branch: string | null; vocational: boolean }>();
    if (teacherIds.length) {
      const [rowsT, internship] = await Promise.all([
        db
          .select({ id: teachers.id, title: teacherTitles.name, branchName: teacherBranches.name, branchVocational: teacherBranches.vocational })
          .from(teachers)
          .leftJoin(teacherTitles, eq(teacherTitles.id, teachers.titleId))
          .leftJoin(teacherBranches, eq(teacherBranches.id, teachers.branchId))
          .where(inArray(teachers.id, teacherIds)),
        db
          .selectDistinct({ teacherId: timetableEntries.teacherId, subject: timetableEntries.subject })
          .from(timetableEntries)
          .where(inArray(timetableEntries.teacherId, teacherIds)),
      ]);
      const teachesInternship = new Set(internship.filter((x) => isInternshipSubject(x.subject)).map((x) => x.teacherId));
      for (const t of rowsT)
        info.set(t.id, {
          title: t.title?.trim() || null,
          branch: t.branchName?.trim() || null,
          vocational: (t.branchName ? branchIsVocational({ name: t.branchName, vocational: t.branchVocational }) : false) || teachesInternship.has(t.id),
        });
    }

    return {
      user: profile,
      /** Açılışta seçilecek okul: en son açılan, yoksa listenin ilki */
      lastSchoolId: rows.some((r) => r.school.id === lastSchoolId) ? lastSchoolId : null,
      schools: rows.map((r) => ({
        id: r.school.id,
        name: r.school.name,
        /** Genel Ayarlar › Okul türü (boşsa addan ayrılır) */
        schoolType: ((r.school.settings ?? {}) as { schoolType?: string }).schoolType?.trim() || null,
        slug: r.school.slug,
        logoUrl: r.school.logoUrl,
        isActive: r.school.isActive,
        role: r.role,
        permissions: effectivePermissions(r.role, r.permissions),
        /** Akıllı tahtaları yönetir: idare, "Ekranlar" yetkisi ya da tahta sorumlusu (Genel Ayarlar › Görevlendirmeler) */
        boardManager:
          r.role === 'owner' ||
          r.role === 'admin' ||
          effectivePermissions(r.role, r.permissions).includes('screens.manage') ||
          (!('support' in r) && (((r.school.settings ?? {}) as { boardFaultContacts?: string[] }).boardFaultContacts ?? []).includes(profile.id)),
        /** Tahtalara program kurar ve kaldırır: müdür, müdür yardımcısı ve tahta sorumluları */
        boardInstaller: !('support' in r) && (r.role === 'owner' || r.role === 'admin' || (((r.school.settings ?? {}) as { boardFaultContacts?: string[] }).boardFaultContacts ?? []).includes(profile.id)),
        teacherId: r.teacherId,
        /** Öğretmen kadrosundaki ünvan (Müdür Yardımcısı, Uzman Öğretmen…); kayıt yoksa ya da ünvan girilmemişse null */
        teacherTitle: r.teacherId ? (info.get(r.teacherId)?.title ?? null) : null,
        /** Kadrodaki branş (hesap geçiş ekranında ünvanla birlikte) */
        teacherBranch: r.teacherId ? (info.get(r.teacherId)?.branch ?? null) : null,
        /** Meslek öğretmeni: branşı meslek alanı ya da işletmelerde mesleki eğitim dersi var */
        vocational: r.teacherId ? (info.get(r.teacherId)?.vocational ?? false) : false,
        /** Üyelik yok, okulun verdiği süreli destek erişimi */
        support: 'support' in r ? true : undefined,
      })),
    };
  });

  /** Seçilen okulu hatırlar (panelde ya da mobilde okul değiştirildiğinde) */
  app.put('/api/me/school', { preHandler: app.authenticate }, async (req, reply) => {
    const { sub, sa } = accessUser(req);
    const { schoolId } = parse(z.object({ schoolId: z.string().uuid() }), req.body);
    const [allowed] = sa
      ? await db.select({ id: schools.id }).from(schools).where(eq(schools.id, schoolId))
      : await db
          .select({ id: memberships.schoolId })
          .from(memberships)
          .where(and(eq(memberships.userId, sub), eq(memberships.schoolId, schoolId)));
    if (!allowed) throw notFound();
    await db.update(users).set({ lastSchoolId: schoolId }).where(eq(users.id, sub));
    return reply.status(204).send();
  });

  /** Profil: ad ve e-posta. E-posta değişikliği mevcut şifreyle onaylanır (hesap ele geçirmeye karşı). */
  app.patch('/api/me', { preHandler: app.authenticate }, async (req) => {
    const { sub } = accessUser(req);
    const body = parse(updateProfileSchema, req.body);
    const [user] = await db.select().from(users).where(eq(users.id, sub));
    if (!user) throw unauthorized();
    const email = body.email?.toLowerCase();
    if (email && email !== user.email) {
      if (!body.currentPassword || !(await verifyPassword(body.currentPassword, user.passwordHash))) {
        throw badRequest('E-postayı değiştirmek için mevcut şifrenizi doğru girin.');
      }
      const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
      if (taken) throw conflict('Bu e-posta başka bir hesapta kullanılıyor.');
    }
    const [updated] = await db
      .update(users)
      .set({ ...(body.fullName ? { fullName: body.fullName } : {}), ...(email ? { email } : {}) })
      .where(eq(users.id, sub))
      .returning({ id: users.id, email: users.email, fullName: users.fullName, isSuperAdmin: users.isSuperAdmin });
    return updated;
  });

  /**
   * Hesabı silme (KVKK m.7, Google Play): kişi kendi hesabını şifresiyle siler. Okul kayıtları (öğretmen kaydı, ders
   * programı, nöbet, duyuru) okula aittir ve kalır; yalnızca giriş hesabı ve ona bağlı kişisel kayıtlar (oturumlar,
   * bildirimler, cihazlar, taslaklar) silinir. Müdür önce müdürlüğü devreder; platform yöneticisi hesabı buradan silinmez.
   */
  app.delete('/api/me', { preHandler: app.authenticate, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { sub } = accessUser(req);
    const body = parse(z.object({ password: z.string().min(1, 'Şifrenizi girin').max(200) }), req.body);
    const [user] = await db.select().from(users).where(eq(users.id, sub));
    if (!user) throw unauthorized();
    if (user.isSuperAdmin) throw new HttpError(403, 'Platform yöneticisi hesabı buradan silinmez.');
    if (!(await verifyPassword(body.password, user.passwordHash))) throw badRequest('Şifre hatalı.');
    const mine = await db
      .select({ schoolId: memberships.schoolId, role: memberships.role, name: schools.name, settings: schools.settings })
      .from(memberships)
      .innerJoin(schools, eq(schools.id, memberships.schoolId))
      .where(eq(memberships.userId, sub));
    const owned = mine.filter((m) => m.role === 'owner');
    if (owned.length) {
      const names = owned.map((m) => schoolFullName(m.name, m.settings?.schoolType)).join(', ');
      throw conflict(`Önce müdürlüğü devredin: ${names}.`);
    }
    // Her okulun işlem kaydına not düşülür (kayıt kişiye bağlı değil, okulda kalır)
    if (mine.length) {
      await db.insert(auditLogs).values(
        mine.map((m) => ({ schoolId: m.schoolId, userId: null, action: 'delete', entity: 'Kullanıcı', entityId: sub, summary: `${user.fullName} kendi hesabını sildi`.slice(0, 200) })),
      );
    }
    await dropLinksTo(db, sub);
    await db.delete(users).where(eq(users.id, sub));
    reply.clearCookie(COOKIE, { path: '/api/auth' });
    return reply.status(204).send();
  });

  app.post('/api/me/password', { preHandler: app.authenticate }, async (req, reply) => {
    const { sub } = accessUser(req);
    const body = parse(changePasswordSchema, req.body);
    const [user] = await db.select().from(users).where(eq(users.id, sub));
    if (!user || !(await verifyPassword(body.currentPassword, user.passwordHash))) {
      throw badRequest('Mevcut şifre hatalı.');
    }
    await checkUserPassword(db, user, body.newPassword);
    await db
      .update(users)
      .set({ passwordHash: await hashPassword(body.newPassword), mustChangePassword: false })
      .where(eq(users.id, sub));
    // Diğer cihazlardaki oturumları kapat; eski şifreyle kurulmuş hesap bağlantısı da kalkar
    await db.delete(sessions).where(eq(sessions.userId, sub));
    await dropLinksTo(db, sub);
    // Hatırlanan cihazlar da unutulur: yeni şifreyle ilk girişte kod sorulur
    await db.delete(trustedDevices).where(eq(trustedDevices.userId, sub));
    // Tanıtılan cihazlar (Face ID ile tahta açma) da silinir: şifreyi bilen başkası cihaz tanıtmış olabilir
    await db.delete(passkeys).where(eq(passkeys.userId, sub));
    const { token: refreshToken } = await issueSession(req, sub);
    setRefreshCookie(reply, refreshToken);
    // Mobil uygulama çerez kullanmaz: oturumu sürdürmek için yeni anahtarı yanıttan alır
    const mobile = (req.body as { client?: unknown } | undefined)?.client === 'mobile';
    return mobile ? { ok: true, refreshToken } : { ok: true };
  });

  /**
   * Geçici şifreyle girişten sonra kişi kendi şifresini belirler (mevcut şifre sorulmaz: az önce onunla giriş yaptı).
   * Yalnızca şifresi başkası tarafından verilmiş hesapta çalışır. Yeni şifre geçici şifreden farklı olmalı. Diğer
   * oturumlar kapanır (geçici şifreyi bilen başka biri açmış olabilir); bu cihaz yeni anahtarla devam eder.
   */
  app.post('/api/me/initial-password', { preHandler: app.authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { sub } = accessUser(req);
    const body = parse(initialPasswordSchema, req.body);
    const [user] = await db.select().from(users).where(eq(users.id, sub));
    if (!user) throw unauthorized();
    if (!user.mustChangePassword) throw badRequest('Şifreniz zaten belirlenmiş. Değiştirmek için Hesabım › Güvenlik bölümünü kullanın.');
    if (await verifyPassword(body.newPassword, user.passwordHash)) throw badRequest('Yeni şifre geçici şifreden farklı olmalı.');
    await checkUserPassword(db, user, body.newPassword);
    await db.update(users).set({ passwordHash: await hashPassword(body.newPassword), mustChangePassword: false }).where(eq(users.id, sub));
    await db.delete(sessions).where(eq(sessions.userId, sub));
    await dropLinksTo(db, sub);
    await db.delete(trustedDevices).where(eq(trustedDevices.userId, sub));
    // Tanıtılan cihazlar (Face ID ile tahta açma) da silinir: şifreyi bilen başkası cihaz tanıtmış olabilir
    await db.delete(passkeys).where(eq(passkeys.userId, sub));
    const s = await issueSession(req, sub);
    setRefreshCookie(reply, s.token);
    const mobile = (req.body as { client?: unknown } | undefined)?.client === 'mobile';
    return { accessToken: accessToken({ ...user, mustChangePassword: false }, s.id), ...(mobile ? { refreshToken: s.token } : {}) };
  });
}
