import { effectivePermissions, FEATURE_LOCKED_CODE, FEATURE_ROUTES, FEATURES, membershipEnd, schoolFeatures, type Permission, type Role } from '@okulpano/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { DB } from './db/client.ts';
import { auditLogs, memberships, schools } from './db/schema.ts';
import type { Env } from './env.ts';
import { forbidden, HttpError, notFound, unauthorized } from './lib/errors.ts';
import type { DisplayBus } from './lib/events.ts';
import type { FileStorage } from './lib/storage.ts';

export interface AppDeps {
  db: DB;
  bus: DisplayBus;
  storage: FileStorage;
  env: Env;
}

export interface AccessPayload {
  typ: 'access';
  sub: string;
  /** Platform yöneticisi (SaaS sahibi) */
  sa: boolean;
  /** Erişim anahtarının bağlı olduğu oturum (Oturumlarım'da "Bu cihaz") */
  sid?: string;
  /** Hesapta iki adımlı doğrulama açık mı (platform yöneticisinde zorunlu) */
  mfa?: boolean;
  /** Geçici şifreyle girildi: kalıcı şifre belirlenene kadar yalnızca /api/me ve şifre belirleme açık */
  pwc?: boolean;
}

/** Şifre doğru, iki adımlı doğrulama kodu bekleniyor (5 dakika geçerli) */
export interface MfaPayload {
  typ: 'mfa';
  sub: string;
}

export interface PreviewPayload {
  typ: 'preview';
  sch: string;
}

export interface SchoolCtx {
  schoolId: string;
  school: typeof schools.$inferSelect;
  role: Role;
  permissions: Permission[];
  /** Kişiye açıkça verilmiş yetkiler (rolden gelenler hariç); ör. müdür yardımcısına verilen "Mesleki eğitimi yönetir" */
  granted: string[];
  userId: string;
  isSuperAdmin: boolean;
  /** Platform yöneticisi okula üye değil, okulun verdiği destek erişimiyle giriyor */
  isSupport: boolean;
  /** Kullanıcı bu okulda bir öğretmen kaydına bağlıysa */
  teacherId: string | null;
  /** Akıllı tahtaları yönetir: idare, "Ekranlar" yetkisi ya da Genel Ayarlar › Görevlendirmeler'de tahta sorumlusu */
  boardManager: boolean;
  /** Tahtalara program kurar ve kaldırır (paket deposu, .deb): müdür, müdür yardımcısı ve tahta sorumluları */
  boardInstaller: boolean;
}

declare module 'fastify' {
  interface FastifyInstance {
    deps: AppDeps;
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    ctx: SchoolCtx;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AccessPayload | PreviewPayload | MfaPayload;
    user: AccessPayload | PreviewPayload | MfaPayload;
  }
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function accessUser(req: FastifyRequest): AccessPayload {
  const u = req.user;
  if (!u || u.typ !== 'access') throw unauthorized();
  return u;
}

/**
 * Destek erişimi süreli ve sınırlıdır (KVKK). Destek hesabı kişi ekleyemez, yetki değiştiremez, şifre sıfırlayamaz (süre
 * bitince de sürecek bir giriş bırakamaz), okulun verisini dosya olarak indiremez ve akıllı tahtaları yalnızca görür
 * (kilitleyemez, açamaz, iş gönderemez, tahta ayarını değiştiremez). Denetim, isteğin yazılışına değil eşleşen rotaya bakar.
 */
function refuseSupport(req: FastifyRequest): void {
  const route = (req.routeOptions.url ?? '').split('/');
  const segment = route[4];
  const last = route.at(-1) ?? '';
  if (req.method !== 'GET' && (segment === 'members' || segment === 'enrollments' || segment === 'transfer-ownership'))
    throw forbidden('Destek erişimiyle kişi eklenemez, yetki değiştirilemez ve şifre sıfırlanamaz. Bu işlemi okul yapar.');
  if (req.method !== 'GET' && segment === 'boards') throw forbidden('Destek erişimiyle akıllı tahtalar yalnızca görülür. Bu işlemi okul yapar.');
  if (last === 'export' || last === 'restore' || /\.(zip|xlsx|pdf)$/.test(last))
    throw forbidden('Destek erişimiyle yedek alınamaz, geri yüklenemez ve veri dışa aktarılamaz.');
}

/**
 * /api/schools/:schoolId/... altındaki her istek için üyeliği doğrular ve okul bağlamını kurar.
 * Yetki verilirse yazma izni de kontrol edilir. Platform yöneticisi tüm okullara sahip yetkisiyle erişir.
 */
export function schoolGuard(permission?: Permission) {
  return async (req: FastifyRequest) => {
    const user = accessUser(req);
    const { schoolId } = req.params as { schoolId?: string };
    if (!schoolId || !UUID_RE.test(schoolId)) throw notFound('Okul bulunamadı.');
    const { db } = req.server.deps;

    const [school] = await db.select().from(schools).where(eq(schools.id, schoolId));
    if (!school) throw notFound('Okul bulunamadı.');

    let role: Role = 'owner';
    let granted: string[] = [];
    let teacherId: string | null = null;
    let isSupport = false;
    const [m] = await db
      .select()
      .from(memberships)
      .where(and(eq(memberships.userId, user.sub), eq(memberships.schoolId, schoolId)));
    if (m) {
      role = m.role;
      granted = m.permissions;
      teacherId = m.teacherId;
    }
    if (user.sa) {
      // KVKK: platform yöneticisi üyesi olmadığı okulun verilerini yalnızca okulun verdiği süreli destek erişimiyle görür
      if (!m) {
        if (!school.supportAccessUntil || school.supportAccessUntil.getTime() < Date.now()) {
          throw forbidden('Bu okulun verilerine erişim kapalı. Okul müdürü Genel Ayarlar › Destek sekmesinden süreli erişim verebilir.');
        }
        isSupport = true;
        role = 'owner';
      }
    } else {
      if (!m) throw forbidden('Bu okula erişiminiz yok.');
      if (!school.isActive) throw forbidden('Okul hesabı askıya alınmış ya da onay bekliyor. Lütfen destek ile iletişime geçin.');
      // Üyeliği (deneme ya da paket) biten okulda panel salt okunur: görüntüleme ve dışa aktarma serbest, değişiklik yapılamaz
      // (destek erişimi verilebilir: okul yardım isteyebilsin; Veri İşleme Sözleşmesi de onaylanabilir;
      // tahtadaki program da kaldırılabilir)
      const ended = req.method === 'GET' ? null : membershipEnd(school);
      if (ended && !/\/(support-access|dpa|owner-change\/object|boards\/:id\/remove(-code)?)$/.test(req.routeOptions.url ?? '')) {
        throw forbidden(`${ended === 'plan' ? 'Abonelik süreniz' : 'Deneme süreniz'} doldu; panel salt okunur. Aboneliği ${ended === 'plan' ? 'yenilemek' : 'başlatmak'} için bizimle iletişime geçin.`);
      }
    }
    // Paket: Profesyonel özellikler (akıllı tahta, mesleki eğitim, öğrenci işlemleri, yedek) Temel pakette kapalı. Veri
    // silinmez; yalnızca erişim kapanır. Platform yöneticisi okula özel açıp kapatabilir.
    // Eşleşen rotaya bakılır: adresin farklı yazılması (ör. %62oards) kilidi aşamaz
    const segment = (req.routeOptions.url ?? '').split('/')[4];
    const feature = segment && Object.hasOwn(FEATURE_ROUTES, segment) ? FEATURE_ROUTES[segment] : undefined;
    if (feature && !schoolFeatures(school)[feature]) {
      throw new HttpError(403, `${FEATURES[feature]} Profesyonel pakette kullanılır.`, FEATURE_LOCKED_CODE);
    }
    if (isSupport) refuseSupport(req);
    const perms = effectivePermissions(role, granted);
    if (permission && !perms.includes(permission)) throw forbidden();
    const boardContacts = ((school.settings ?? {}) as { boardFaultContacts?: string[] }).boardFaultContacts ?? [];
    const boardManager = role === 'owner' || role === 'admin' || perms.includes('screens.manage') || (!isSupport && boardContacts.includes(user.sub));
    const boardInstaller = !isSupport && (role === 'owner' || role === 'admin' || boardContacts.includes(user.sub));
    req.ctx = { schoolId, school, role, permissions: perms, granted, userId: user.sub, isSuperAdmin: user.sa, isSupport, teacherId, boardManager, boardInstaller };
  };
}

export async function audit(
  req: FastifyRequest,
  action: 'create' | 'update' | 'delete' | string,
  entity: string,
  entityId: string | null,
  summary?: string | null,
): Promise<void> {
  const { ctx } = req;
  await req.server.deps.db.insert(auditLogs).values({
    schoolId: ctx.schoolId,
    userId: ctx.userId,
    action,
    entity,
    entityId,
    summary: summary?.slice(0, 200) ?? null,
  });
}
