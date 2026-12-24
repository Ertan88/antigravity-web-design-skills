import { checkPassword } from '../lib/passwordRule.ts';
import { acceptInviteSchema, DPA_VERSION, dueTrialReminder, PERMISSIONS, schoolFullName, signupSchema, slugify, tokenSchema, trialStatus, type Permission } from '@okulpano/shared';
import { and, desc, eq, gt, isNull, lt } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../context.ts';
import { accessUser, UUID_RE } from '../context.ts';
import { memberships, schools, sessions, signups, userInvites, users } from '../db/schema.ts';
import { hashPassword, randomToken, sha256 } from '../lib/crypto.ts';
import { dropLinksTo } from '../lib/accountLinks.ts';
import { trySendMail } from '../lib/mailer.ts';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/errors.ts';
import { warnDuplicateInstitution } from '../lib/institutionCode.ts';
import { recordSignupMarks, signupFlags, tellPlatformReview } from '../lib/trialGuard.ts';

const SIGNUP_TTL_MS = 48 * 3600_000;
export const INVITE_TTL_MS = 7 * 86400_000;

const panelUrl = (deps: AppDeps, path = '') => `${deps.env.PUBLIC_URL.replace(/\/$/, '')}/admin/${path}`;

/** Davet e-postasındaki rol: üyelikten okunur ("Müdür yardımcısı", "Rehber öğretmen", "Öğretmen", "Editör") ve editörün yetkileri */
export function inviteRole(m: { role: string; permissions?: readonly string[] | null; teacherId?: string | null }): { label: string; permissions: string[] } {
  const perms = (m.permissions ?? []).filter((p): p is Permission => p in PERMISSIONS);
  if (m.role === 'owner') return { label: 'Okul müdürü', permissions: [] };
  if (m.role === 'admin') return { label: 'Müdür yardımcısı', permissions: [] };
  const label = perms.includes('conduct.counsel' as Permission) ? 'Rehber öğretmen' : m.teacherId ? 'Öğretmen' : 'Editör';
  return { label, permissions: perms.filter((p) => p !== 'conduct.counsel').map((p) => PERMISSIONS[p]) };
}

/** Şifre belirleme bağlantısının anahtarı: kişinin kullanılmamış eski bağlantıları geçersiz olur */
export async function newInviteToken(db: AppDeps['db'], opts: { userId: string; schoolId: string; createdBy: string | null }): Promise<string> {
  const token = randomToken('inv');
  await db.delete(userInvites).where(and(eq(userInvites.userId, opts.userId), isNull(userInvites.usedAt)));
  await db.insert(userInvites).values({ userId: opts.userId, schoolId: opts.schoolId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + INVITE_TTL_MS), createdBy: opts.createdBy });
  return token;
}

/** Kullanıcı daveti: tek kullanımlık bağlantı üretir, e-postayla gönderir; gönderilemezse bağlantı panelde gösterilir */
export async function createInvite(
  deps: AppDeps,
  opts: {
    userId: string;
    schoolId: string;
    school: { name: string; settings?: { schoolType?: string | null } | null };
    membership: { role: string; permissions?: readonly string[] | null; teacherId?: string | null };
    email: string;
    fullName: string;
    createdBy: string | null;
  },
): Promise<{ inviteUrl: string; emailed: boolean }> {
  const token = await newInviteToken(deps.db, opts);
  const inviteUrl = panelUrl(deps, `davet?token=${encodeURIComponent(token)}`);
  // Okulun tam adı (türüyle: "… Mesleki ve Teknik Anadolu Lisesi"); okula özel sabit yok, ayardan gelir
  const schoolName = schoolFullName(opts.school.name, opts.school.settings?.schoolType);
  const role = inviteRole(opts.membership);
  const emailed = await trySendMail(deps.env, {
    to: opts.email,
    subject: `${schoolName} · Okulyayın daveti`,
    text: [
      `Merhaba ${opts.fullName},`,
      '',
      `${schoolName} idaresi olarak sizi Okulyayın'a ${role.label} olarak davet ediyoruz.`,
      ...(role.permissions.length ? [`Düzenleyebileceğiniz bölümler: ${role.permissions.join(', ')}.`] : []),
      '',
      'Şifrenizi belirleyip giriş yapmak için bağlantıyı açın (7 gün geçerli):',
      inviteUrl,
      '',
      'Mobil uygulamaya da aynı e-posta ve şifreyle giriş yapabilirsiniz.',
      '',
    ].join('\n'),
  });
  return { inviteUrl, emailed };
}

/** Şifre sıfırlama bağlantısı: yalnızca kişinin e-postasına gider, isteyene gösterilmez. Şifre bağlantı açılınca değişir. */
export async function sendResetLink(deps: AppDeps, opts: { userId: string; schoolId: string; email: string; fullName: string; createdBy: string; byPlatform?: boolean }): Promise<boolean> {
  const token = await newInviteToken(deps.db, opts);
  const sent = await trySendMail(deps.env, {
    to: opts.email,
    subject: 'Okulyayın şifre sıfırlama bağlantınız',
    text: `Merhaba ${opts.fullName},\n\n${opts.byPlatform ? 'Okulyayın destek ekibi' : 'Okulunuz'} sizin için şifre sıfırlama bağlantısı istedi. Yeni şifrenizi belirlemek için bağlantıyı açın (7 gün geçerli):\n${panelUrl(deps, `davet?token=${encodeURIComponent(token)}`)}\n\nŞifrenizi değiştirmek istemiyorsanız e-postayı yok sayın; mevcut şifreniz geçerli kalır.\n`,
  });
  if (!sent) await deps.db.delete(userInvites).where(eq(userInvites.tokenHash, sha256(token)));
  return sent;
}

/**
 * Kayıt başvurusundan okulu açar: okul deneme paketiyle, başvuran okul müdürü olarak. Başvuruda deneme kötüye
 * kullanımı işareti varsa okul etkin açılmaz (platform yöneticisi onaylar); platform yöneticisi başvuruyu kendisi
 * onaylıyorsa (approvedByPlatform) işaretler görülmüş sayılır.
 */
async function openSchool(deps: AppDeps, signup: typeof signups.$inferSelect, active: boolean, approvedByPlatform = false) {
  const { db, env } = deps;
  const opened = await db.transaction(async (tx) => {
    const [taken] = await tx.select({ id: users.id }).from(users).where(eq(users.email, signup.email));
    if (taken) throw conflict('Bu e-posta ile zaten bir hesap var. Giriş yapın.');
    const base = slugify(signup.schoolName) || 'okul';
    let slug = base;
    for (let i = 0; i < 5; i++) {
      const [s] = await tx.select({ id: schools.id }).from(schools).where(eq(schools.slug, slug));
      if (!s) break;
      slug = `${base}-${Math.random().toString(36).slice(2, 6)}`;
    }
    const [school] = await tx
      .insert(schools)
      .values({
        name: signup.schoolName,
        slug,
        institutionCode: signup.institutionCode,
        trialFlags: signup.flags,
        trialApprovedAt: approvedByPlatform && signup.flags.length ? new Date() : null,
        city: signup.city,
        plan: 'trial',
        requestedPlan: signup.requestedPlan,
        // Kayıtta okul adına onaylanan Veri İşleme Sözleşmesi (onaylayan aşağıda müdür hesabı açılınca yazılır)
        dpaVersion: signup.dpaVersion,
        dpaAcceptedAt: signup.dpaVersion ? signup.createdAt : null,
        maxScreens: env.TRIAL_SCREENS,
        trialEndsAt: new Date(Date.now() + env.TRIAL_DAYS * 86400_000),
        isActive: active,
        contactPhone: signup.phone,
        // Kayıttaki il ve ilçe resmî belgelerdeki yer olarak ayarlara geçer (hava durumu yeri ayrıdır)
        settings: { schoolType: signup.schoolType, province: signup.city, district: signup.district ?? '' },
        onboarding: 'pending',
      })
      .returning();
    const [owner] = await tx
      .insert(users)
      .values({ email: signup.email, fullName: signup.ownerName, passwordHash: signup.passwordHash })
      .returning();
    await tx.insert(memberships).values({ userId: owner!.id, schoolId: school!.id, role: 'owner' });
    if (signup.dpaVersion) await tx.update(schools).set({ dpaAcceptedBy: owner!.id }).where(eq(schools.id, school!.id));
    await tx.update(signups).set({ verifiedAt: new Date(), schoolId: school!.id }).where(eq(signups.id, signup.id));
    return school!;
  });
  // Kurum kodu ve telefon denemeyi kullanmış sayılır (okul silinse de kalır)
  await recordSignupMarks(deps, opened.id, { institutionCode: signup.institutionCode, phone: signup.phone });
  if (signup.flags.length && !approvedByPlatform) await tellPlatformReview(deps, opened, signup.flags).catch(() => {});
  // Aynı kurum kodu başka okulda varsa kayıt engellenmez; platform yöneticisi uyarılır
  else await warnDuplicateInstitution(deps, opened).catch(() => false);
  return opened;
}

/**
 * Web'den kayıt (yalnızca panel; mobil uygulamada kayıt yok), e-posta doğrulama, platform yöneticisinin
 * başvuru listesi ve kullanıcı davetinin kabulü. Kayıtla açılan okul deneme paketindedir.
 */
export async function signupRoutes(app: FastifyInstance) {
  const deps = app.deps;
  const { db, env } = deps;

  /** Kayıt formunun ihtiyaç duyduğu ayar: kayıt açık mı, deneme kaç gün */
  app.get('/api/signup/config', async () => ({ mode: env.SIGNUP_MODE, trialDays: env.TRIAL_DAYS, trialScreens: env.TRIAL_SCREENS, dataRegion: env.DATA_REGION }));

  app.post('/api/signup', { config: { rateLimit: { max: 5, timeWindow: '1 hour' } } }, async (req, reply) => {
    if (env.SIGNUP_MODE === 'closed') throw forbidden('Şu an yeni kayıt alınmıyor. Bizimle iletişime geçin.');
    const body = parse(signupSchema, req.body);
    // Bot tuzağı doluysa kayıt yapılmış gibi davranılır
    if (body.website) return reply.status(202).send({ emailed: true });
    const email = body.email.toLowerCase();
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (existing) throw conflict('Bu e-posta ile zaten bir hesap var. Giriş yapın ya da şifrenizi okul yöneticinizden isteyin.');

    checkPassword(body.password, [body.ownerName, email, body.schoolName]);
    // Aynı e-postanın doğrulanmamış eski başvurusu yenisiyle değişir
    await db.delete(signups).where(and(eq(signups.email, email), isNull(signups.verifiedAt)));
    const token = randomToken('sgn');
    // Deneme kötüye kullanımı: kurum kodu ya da telefon daha önce denemede kullanıldıysa okul onaya düşer
    const flags = await signupFlags(deps, { institutionCode: body.institutionCode, phone: body.phone });
    await db.insert(signups).values({
      institutionCode: body.institutionCode,
      flags,
      schoolName: body.schoolName,
      city: body.city,
      district: body.district,
      schoolType: body.schoolType,
      ownerName: body.ownerName,
      email,
      phone: body.phone,
      passwordHash: await hashPassword(body.password),
      marketingConsent: body.marketing,
      requestedPlan: body.requestedPlan ?? null,
      dpaVersion: DPA_VERSION,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + SIGNUP_TTL_MS),
      ip: req.ip,
    });
    const url = panelUrl(deps, `dogrula?token=${encodeURIComponent(token)}`);
    const emailed = await trySendMail(env, {
      to: email,
      subject: 'Okulyayın · e-posta adresinizi doğrulayın',
      text: `Merhaba ${body.ownerName},\n\n${body.schoolName} için Okulyayın kaydınızı tamamlamak üzere bağlantıyı açın (48 saat geçerli):\n${url}\n\nBu kaydı siz yapmadıysanız e-postayı yok sayın.\n`,
    });
    return reply.status(202).send({ emailed });
  });

  app.post('/api/signup/verify', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { token } = parse(tokenSchema, req.body);
    const [signup] = await db.select().from(signups).where(eq(signups.tokenHash, sha256(token)));
    if (!signup) throw notFound('Bağlantı geçersiz. Kaydı yeniden yapın.');
    if (signup.verifiedAt) return { schoolName: signup.schoolName, email: signup.email, pendingApproval: false, alreadyVerified: true };
    if (signup.expiresAt < new Date()) throw badRequest('Bağlantının süresi dolmuş. Kaydı yeniden yapın.');
    const pendingApproval = env.SIGNUP_MODE === 'approval' || signup.flags.length > 0;
    await openSchool(deps, signup, !pendingApproval);
    return { schoolName: signup.schoolName, email: signup.email, pendingApproval, alreadyVerified: false };
  });

  /* ---------- Platform yöneticisi: e-postası doğrulanmamış başvurular ---------- */

  const platform = {
    preHandler: [
      app.authenticate,
      async (req: Parameters<typeof app.authenticate>[0]) => {
        if (!accessUser(req).sa) throw forbidden();
      },
    ],
  };

  app.get('/api/platform/signups', platform, async () => {
    await db.delete(signups).where(and(isNull(signups.verifiedAt), lt(signups.createdAt, new Date(Date.now() - 30 * 86400_000))));
    const rows = await db.select().from(signups).where(isNull(signups.verifiedAt)).orderBy(desc(signups.createdAt));
    // Başvurunun kurum kodu açık bir okulda zaten kayıtlıysa onaylamadan önce görülsün
    const codes = rows.length ? new Set((await db.select({ code: schools.institutionCode }).from(schools)).map((s) => s.code).filter(Boolean)) : new Set();
    return rows.map(({ passwordHash: _p, tokenHash: _t, ...r }) => ({
      ...r,
      expired: r.expiresAt < new Date(),
      codeTaken: Boolean(r.institutionCode && codes.has(r.institutionCode)),
    }));
  });

  /** E-posta ulaşmadıysa (ör. SMTP kurulmadı) başvuruyu elle onaylar: okul açılır, başvuran kendi şifresiyle girer */
  app.post('/api/platform/signups/:id/approve', platform, async (req) => {
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    const [signup] = await db.select().from(signups).where(and(eq(signups.id, id), isNull(signups.verifiedAt)));
    if (!signup) throw notFound('Başvuru bulunamadı.');
    const school = await openSchool(deps, signup, true, true);
    await trySendMail(env, {
      to: signup.email,
      subject: 'Okulyayın · okulunuz hazır',
      text: `Merhaba ${signup.ownerName},\n\n${signup.schoolName} için Okulyayın hesabınız açıldı. Kayıtta belirlediğiniz şifreyle giriş yapabilirsiniz:\n${panelUrl(deps)}\n`,
    });
    return { schoolId: school.id };
  });

  app.delete('/api/platform/signups/:id', platform, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    await db.delete(signups).where(and(eq(signups.id, id), isNull(signups.verifiedAt)));
    return reply.status(204).send();
  });

  /* ---------- Kullanıcı daveti: kişi şifresini kendisi belirler ---------- */

  async function loadInvite(token: string) {
    const [row] = await db
      .select({ invite: userInvites, email: users.email, fullName: users.fullName, schoolName: schools.name })
      .from(userInvites)
      .innerJoin(users, eq(users.id, userInvites.userId))
      .innerJoin(schools, eq(schools.id, userInvites.schoolId))
      .where(and(eq(userInvites.tokenHash, sha256(token)), isNull(userInvites.usedAt), gt(userInvites.expiresAt, new Date())));
    if (!row) throw notFound('Davet bağlantısı geçersiz ya da süresi dolmuş. Okul yöneticinizden yeni davet isteyin.');
    return row;
  }

  app.get('/api/invites/:token', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { token } = parse(tokenSchema, req.params);
    const row = await loadInvite(token);
    return { email: row.email, fullName: row.fullName, schoolName: row.schoolName };
  });

  app.post('/api/invites/accept', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const body = parse(acceptInviteSchema, req.body);
    const row = await loadInvite(body.token);
    checkPassword(body.password, [row.fullName, row.email, row.schoolName]);
    await db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash: await hashPassword(body.password), mustChangePassword: false }).where(eq(users.id, row.invite.userId));
      await tx.update(userInvites).set({ usedAt: new Date() }).where(eq(userInvites.id, row.invite.id));
      await tx.delete(sessions).where(eq(sessions.userId, row.invite.userId));
    });
    await dropLinksTo(db, row.invite.userId);
    return { email: row.email };
  });
}

/**
 * Deneme süresi hatırlatmaları: bitişe 7, 3, 1 gün kala ve bitince okul sahiplerine birer e-posta.
 * Sunucu açılışta ve saatte bir çalıştırır; her eşik bir kez gönderilir.
 */
export async function runTrialReminders(deps: AppDeps, now = Date.now()): Promise<number> {
  const { db, env } = deps;
  const rows = await db
    .select({ id: schools.id, name: schools.name, settings: schools.settings, plan: schools.plan, trialEndsAt: schools.trialEndsAt, trialNotice: schools.trialNotice })
    .from(schools)
    .where(and(eq(schools.plan, 'trial'), eq(schools.isActive, true)));
  let sent = 0;
  for (const s of rows) {
    const school = schoolFullName(s.name, s.settings?.schoolType);
    const status = trialStatus(s, now);
    const due = dueTrialReminder(status, s.trialNotice);
    if (due === null || !status) continue;
    const owners = await db
      .select({ email: users.email, fullName: users.fullName })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.schoolId, s.id), eq(memberships.role, 'owner')));
    const when = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Istanbul' }).format(new Date(status.endsAt));
    for (const o of owners) {
      await trySendMail(env, {
        to: o.email,
        subject: due === 0 ? `${school} · Okulyayın deneme süreniz doldu` : `${school} · Okulyayın denemenizin bitmesine ${due} gün kaldı`,
        text:
          due === 0
            ? `Merhaba ${o.fullName},\n\n${school} için Okulyayın deneme süresi ${when} tarihinde doldu. Panel salt okunur, panolarda içerik gösterilmiyor. Verileriniz kendiliğinden silinmez; silinmesini isterseniz bize yazın.\n\nAboneliği başlatmak için bizimle iletişime geçin.\n`
            : `Merhaba ${o.fullName},\n\n${school} için Okulyayın deneme süreniz ${when} tarihinde bitiyor. Kesintisiz devam etmek için aboneliği başlatın; bütün içerikleriniz olduğu gibi kalır.\n`,
      });
    }
    await db.update(schools).set({ trialNotice: due }).where(eq(schools.id, s.id));
    sent++;
  }
  return sent;
}
