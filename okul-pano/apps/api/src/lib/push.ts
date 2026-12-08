import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import type { AppDeps } from '../context.ts';
import { memberships, pushTokens, users } from '../db/schema.ts';
import { PUSH_CATEGORY_INFO, pushCategoryOf, pushChannelId, pushIconName, type Permission } from '@okulpano/shared';
import { parseServiceAccount, sendFcm, sendFcmData } from './fcm.ts';

export interface PushMessage {
  /** Bildirim kutusundaki tür: telefonda simge, renk ve kanal buna göre seçilir (@okulpano/shared pushCategories) */
  kind: string;
  title: string;
  body: string;
  /** Uygulamada dokununca açılacak ekran (ör. "/onaylar") */
  url?: string;
}

/**
 * Projedeki bildirimlerin ortak yolu: bildirim kutusuna yazılır (web ve mobil; detay okunur, dokununca ilgili sayfa
 * açılır) ve telefona gönderilir. Yeni eklenen her bildirim bunu kullanır.
 * `to`: panel adresi (web), `url`: uygulama ekranı (mobil); mobil ayrıca türe göre ekranı bulur.
 * `push`: telefona giden metin başlık ya da gövdeden farklıysa. KVKK: telefon bildirimi yurt dışındaki bildirim
 * servislerinden (Google, Expo) geçer ve kilit ekranında görünür; kişi adı ve kullanıcının yazdığı serbest metin
 * yalnızca bildirim kutusunda kalır, telefona adsız metin gider (KURALLAR 2).
 */
export async function tell(
  deps: AppDeps,
  schoolId: string,
  userIds: readonly string[],
  n: { kind: string; title: string; body: string; to: string; url: string; key?: string; push?: { title?: string; body?: string } },
): Promise<void> {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  const { addToInbox } = await import('../routes/notifications.ts');
  await addToInbox(deps.db, ids, { key: n.key ?? `${n.kind}:${randomUUID()}`, kind: n.kind, title: n.title, body: n.body, to: n.to, schoolId });
  notifyUsers(deps, ids, { kind: n.kind, title: n.push?.title ?? n.title, body: n.push?.body ?? n.body, url: n.url });
}

/** 'memory' modunda gönderilen bildirimler (testler) */
export const sentPushes: { to: string[]; message: PushMessage; userId?: string }[] = [];

const CHUNK = 100;

/**
 * Kullanıcıların telefonlarına bildirim gönderir. İstek akışını bekletmez (hata olursa yalnızca loglanır);
 * telefonda uygulama silinmişse (DeviceNotRegistered) anahtar kendiliğinden temizlenir.
 */
export function notifyUsers(deps: AppDeps, userIds: readonly string[], message: PushMessage): void {
  const ids = [...new Set(userIds)];
  if (!ids.length || deps.env.PUSH_URL === 'off') return;
  void send(deps, ids, message).catch((err) => console.warn('Bildirim gönderilemedi:', (err as Error).message));
}

/**
 * Bir telefon birden fazla hesaba bağlı olabilir (hızlı hesap geçişi): bildirim hesabın kimliğiyle gider, uygulama
 * dokununca o hesaba geçer. Platform hesabına gidenlerin başında "Platform ·" yazar (hangi hesaba geldiği belli olsun).
 */
async function send(deps: AppDeps, userIds: string[], message: PushMessage) {
  const rows = await deps.db
    .select({ token: pushTokens.token, userId: pushTokens.userId, sa: users.isSuperAdmin })
    .from(pushTokens)
    .innerJoin(users, eq(users.id, pushTokens.userId))
    .where(inArray(pushTokens.userId, userIds));
  const byUser = new Map<string, { sa: boolean; tokens: string[] }>();
  for (const r of rows) {
    const g = byUser.get(r.userId) ?? { sa: r.sa, tokens: [] };
    g.tokens.push(r.token);
    byUser.set(r.userId, g);
  }
  // Aynı telefon bu bildirimin birden fazla alıcısına bağlıysa (ör. aynı telefonda müdür ve müdür yardımcısı hesabı)
  // telefona bir kez gider; dokununca ilk alıcının hesabı açılır
  const sent = new Set<string>();
  for (const [userId, g] of byUser) {
    const tokens = g.tokens.filter((t) => !sent.has(t));
    tokens.forEach((t) => sent.add(t));
    if (tokens.length) await sendToTokens(deps, tokens, { ...message, title: g.sa ? `Platform · ${message.title}` : message.title }, { userId });
  }
}

/** Belirli telefonlara gönderir (ör. sınav hatırlatmasını kendinde kurmamış olanlara) */
export async function sendToTokens(deps: Pick<AppDeps, "db" | "env">, tokens: readonly string[], message: PushMessage, extra: { userId?: string } = {}) {
  if (!tokens.length || deps.env.PUSH_URL === 'off') return;
  if (deps.env.PUSH_URL === 'memory') {
    sentPushes.push({ to: [...tokens], message, ...extra });
    return;
  }
  // Telefon anahtarının türü: Expo ("ExponentPushToken[…]") ya da doğrudan Firebase (FCM). Firebase anahtarları,
  // hizmet hesabı tanımlıysa Google'ın bildirim servisine gider; Expo hesabı gerekmez.
  const isExpo = (t: string) => /^Expo(nent)?PushToken\[/.test(t);
  const fcmTokens = tokens.filter((t) => !isExpo(t));
  const expoTokens = tokens.filter(isExpo);
  const sa = parseServiceAccount(deps.env.FIREBASE_SERVICE_ACCOUNT);
  // Türe göre kanalları açmış telefonlar (yeni sürüm) bildirimi türün kanalına, simgesi ve rengiyle alır; eski sürümde
  // o kanal olmadığı için bildirim eski "okul-yayin" kanalına gider
  const category = pushCategoryOf(message.kind);
  const withChannels = new Set(
    (await deps.db.select({ token: pushTokens.token }).from(pushTokens).where(and(inArray(pushTokens.token, [...tokens]), eq(pushTokens.channels, true)))).map((r) => r.token),
  );
  const styled = { channel: pushChannelId(category), icon: pushIconName(category), color: PUSH_CATEGORY_INFO[category].color };
  if (fcmTokens.length && sa) {
    const data: Record<string, string> = { url: message.url ?? '/', ...(extra.userId ? { userId: extra.userId } : {}) };
    const msg = { title: message.title, body: message.body, data };
    const newer = fcmTokens.filter((t) => withChannels.has(t));
    const older = fcmTokens.filter((t) => !withChannels.has(t));
    const gone = [...(await sendFcm(sa, newer, { ...msg, android: styled })).gone, ...(await sendFcm(sa, older, msg)).gone];
    if (gone.length) await deps.db.delete(pushTokens).where(inArray(pushTokens.token, gone));
  } else if (fcmTokens.length) {
    console.warn('Firebase hizmet hesabı tanımlı değil (FIREBASE_SERVICE_ACCOUNT): telefon bildirimi gönderilmedi');
  }
  for (let i = 0; i < expoTokens.length; i += CHUNK) {
    const batch = expoTokens.slice(i, i + CHUNK);
    const res = await fetch(deps.env.PUSH_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(deps.env.PUSH_ACCESS_TOKEN ? { authorization: `Bearer ${deps.env.PUSH_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify(
        batch.map((to) => ({ to, title: message.title, body: message.body, sound: 'default', priority: 'high', channelId: withChannels.has(to) ? styled.channel : 'okul-yayin', data: { url: message.url ?? '/', ...(extra.userId ? { userId: extra.userId } : {}) } })),
      ),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Expo push ${res.status}`);
    const json = (await res.json()) as { data?: { status: string; details?: { error?: string } }[] };
    const gone = (json.data ?? []).flatMap((r, idx) => (r.status === 'error' && r.details?.error === 'DeviceNotRegistered' ? [batch[idx]!] : []));
    if (gone.length) await deps.db.delete(pushTokens).where(inArray(pushTokens.token, gone));
  }
}

/** 'memory' modunda gönderilen sessiz iletiler (testler) */
export const sentData: { to: string[]; data: Record<string, string> }[] = [];

/**
 * Kullanıcıların telefonlarına sessiz ileti (bildirim çıkmaz): uygulama kapalıyken de arka plan görevi çalışır.
 * `userId` her telefona o telefonun hangi hesabı için geldiğini söyler (aynı telefonda birden çok hesap olabilir).
 */
export function sendDataToUsers(deps: AppDeps, userIds: readonly string[], data: Record<string, string>): void {
  const ids = [...new Set(userIds)];
  if (!ids.length || deps.env.PUSH_URL === 'off') return;
  void (async () => {
    const rows = await deps.db.select({ token: pushTokens.token, userId: pushTokens.userId }).from(pushTokens).where(inArray(pushTokens.userId, ids));
    if (deps.env.PUSH_URL === 'memory') {
      for (const r of rows) sentData.push({ to: [r.token], data: { ...data, userId: r.userId } });
      return;
    }
    const isExpo = (t: string) => /^Expo(nent)?PushToken\[/.test(t);
    const sa = parseServiceAccount(deps.env.FIREBASE_SERVICE_ACCOUNT);
    const gone: string[] = [];
    for (const r of rows) {
      const payload = { ...data, userId: r.userId };
      if (!isExpo(r.token)) {
        if (sa) gone.push(...(await sendFcmData(sa, [r.token], payload)).gone);
        continue;
      }
      // Expo: başlık ve metin olmayan ileti telefonda görünmez, yalnızca arka plan görevini çalıştırır
      await fetch(deps.env.PUSH_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          ...(deps.env.PUSH_ACCESS_TOKEN ? { authorization: `Bearer ${deps.env.PUSH_ACCESS_TOKEN}` } : {}),
        },
        body: JSON.stringify([{ to: r.token, data: payload, priority: 'high', _contentAvailable: true }]),
        signal: AbortSignal.timeout(10_000),
      });
    }
    if (gone.length) await deps.db.delete(pushTokens).where(inArray(pushTokens.token, gone));
  })().catch((err) => console.warn('Sessiz ileti gönderilemedi:', (err as Error).message));
}

/** Okulda bu yetkiye sahip kullanıcılar (sahip ve yöneticiler her yetkiye sahiptir) */
export async function usersWithPermission(deps: AppDeps, schoolId: string, permission: Permission): Promise<string[]> {
  const rows = await deps.db
    .select({ userId: memberships.userId, role: memberships.role, permissions: memberships.permissions })
    .from(memberships)
    .where(eq(memberships.schoolId, schoolId));
  return rows.filter((r) => r.role !== 'editor' || r.permissions.includes(permission)).map((r) => r.userId);
}

/** Okulun bütün üyeleri (acil durum) */
export async function schoolMembers(deps: AppDeps, schoolId: string): Promise<string[]> {
  const rows = await deps.db.select({ userId: memberships.userId }).from(memberships).where(eq(memberships.schoolId, schoolId));
  return rows.map((r) => r.userId);
}

/** Bu öğretmen kaydına bağlı kullanıcılar */
export async function usersForTeacher(deps: AppDeps, schoolId: string, teacherId: string): Promise<string[]> {
  const rows = await deps.db
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.schoolId, schoolId), eq(memberships.teacherId, teacherId)));
  return rows.map((r) => r.userId);
}
