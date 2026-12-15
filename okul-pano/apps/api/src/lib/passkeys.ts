import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse, type AuthenticationResponseJSON, type RegistrationResponseJSON } from '@simplewebauthn/server';
import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { AppDeps } from '../context.ts';
import { passkeys } from '../db/schema.ts';
import { badRequest } from './errors.ts';

/*
 * Geçiş anahtarı (WebAuthn): telefonun web sürümünde Face ID ya da parmak iziyle tahta açma (tasarım 5A).
 * - Cihaz bir kez "tanıtılır" (Hesabım › Bu cihaz); sunucuda yalnızca açık anahtar durur, biyometrik veri cihazdan çıkmaz.
 * - Her açmada sunucu yeni bir meydan okuma (challenge) üretir; cihazın imzası sunucuda doğrulanır. Meydan okuma 5
 *   dakika geçerlidir ve bir kez kullanılır.
 * - Alan adı (rpID) PUBLIC_URL'den gelir; anahtar yalnızca o alan adında çalışır.
 */
type Db = AppDeps['db'];

const CHALLENGE_MS = 5 * 60_000;
const challenges = new Map<string, { challenge: string; kind: 'register' | 'auth'; expires: number }>();

function remember(userId: string, kind: 'register' | 'auth', challenge: string) {
  const now = Date.now();
  for (const [k, v] of challenges) if (v.expires < now) challenges.delete(k);
  challenges.set(`${kind}:${userId}`, { challenge, kind, expires: now + CHALLENGE_MS });
}

function take(userId: string, kind: 'register' | 'auth'): string {
  const key = `${kind}:${userId}`;
  const c = challenges.get(key);
  challenges.delete(key);
  if (!c || c.expires < Date.now()) throw badRequest('Süre doldu. Yeniden deneyin.');
  return c.challenge;
}

export function relyingParty(publicUrl: string, req: FastifyRequest) {
  const u = new URL(publicUrl);
  const rpID = u.hostname;
  // Geliştirmede panel ve telefon sürümü farklı kapılarda olabilir: aynı alan adındaki istek kaynağı da kabul edilir
  const origins = new Set([u.origin]);
  const o = req.headers.origin;
  if (typeof o === 'string') {
    try {
      if (new URL(o).hostname === rpID) origins.add(new URL(o).origin);
    } catch {
      /* geçersiz kaynak yok sayılır */
    }
  }
  return { rpID, origins: [...origins] };
}

export async function registrationOptions(db: Db, rp: { rpID: string }, user: { id: string; email: string; fullName: string }) {
  const existing = await db.select({ credentialId: passkeys.credentialId, transports: passkeys.transports }).from(passkeys).where(eq(passkeys.userId, user.id));
  const opts = await generateRegistrationOptions({
    rpName: 'Okul Yayın',
    rpID: rp.rpID,
    userName: user.email,
    userDisplayName: user.fullName,
    userID: new TextEncoder().encode(user.id),
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({ id: c.credentialId, transports: (c.transports ?? undefined) as never })),
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
  });
  remember(user.id, 'register', opts.challenge);
  return opts;
}

export async function registerPasskey(db: Db, rp: { rpID: string; origins: string[] }, userId: string, response: RegistrationResponseJSON, deviceName: string) {
  const expectedChallenge = take(userId, 'register');
  const v = await verifyRegistrationResponse({ response, expectedChallenge, expectedOrigin: rp.origins, expectedRPID: rp.rpID, requireUserVerification: true }).catch(() => null);
  if (!v?.verified || !v.registrationInfo) throw badRequest('Cihaz tanıtılamadı. Yeniden deneyin.');
  const c = v.registrationInfo.credential;
  const [row] = await db
    .insert(passkeys)
    .values({ userId, credentialId: c.id, publicKey: Buffer.from(c.publicKey).toString('base64url'), counter: c.counter, transports: c.transports ?? null, deviceName })
    .onConflictDoNothing()
    .returning({ id: passkeys.id });
  if (!row) throw badRequest('Bu cihaz zaten tanıtılmış.');
  return row.id;
}

export async function authenticationOptions(db: Db, rp: { rpID: string }, userId: string) {
  const creds = await db.select({ credentialId: passkeys.credentialId, transports: passkeys.transports }).from(passkeys).where(eq(passkeys.userId, userId));
  if (!creds.length) throw badRequest('Bu hesapta tanıtılmış cihaz yok. Hesabım › Bu cihaz bölümünden tanıtın.');
  const opts = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: 'required', allowCredentials: creds.map((c) => ({ id: c.credentialId, transports: (c.transports ?? undefined) as never })) });
  remember(userId, 'auth', opts.challenge);
  return opts;
}

/** İmzayı doğrular; doğru değilse hata. Sayaç ve son kullanım güncellenir. */
export async function verifyPasskey(db: Db, rp: { rpID: string; origins: string[] }, userId: string, response: AuthenticationResponseJSON) {
  const expectedChallenge = take(userId, 'auth');
  const [cred] = await db.select().from(passkeys).where(and(eq(passkeys.userId, userId), eq(passkeys.credentialId, String(response.id ?? ''))));
  if (!cred) throw badRequest('Bu cihaz tanıtılmamış. Hesabım › Bu cihaz bölümünden tanıtın.');
  const v = await verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: rp.origins,
    expectedRPID: rp.rpID,
    requireUserVerification: true,
    credential: { id: cred.credentialId, publicKey: Buffer.from(cred.publicKey, 'base64url'), counter: cred.counter, transports: (cred.transports ?? undefined) as never },
  }).catch(() => null);
  if (!v?.verified) throw badRequest('Doğrulanamadı. Yeniden deneyin.');
  await db.update(passkeys).set({ counter: v.authenticationInfo.newCounter, lastUsedAt: new Date() }).where(eq(passkeys.id, cred.id));
}
