import { createHmac } from 'node:crypto';
import { lt } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { AppDeps } from '../context.ts';
import { loginEvents } from '../db/schema.ts';
import { deviceName } from './deviceName.ts';

/*
 * Giriş kayıtları: başarılı ve başarısız denemeler. IP adresi, şifre ve yazılan e-posta tutulmaz; kayıtlı olmayan
 * e-postanın yalnızca anahtarlı özeti yazılır (aynı adrese yapılan denemeler sayılabilsin diye).
 */
export const LOGIN_EVENT_DAYS = 180;

export type LoginResult = 'ok' | 'bad_password' | 'unknown_account' | 'locked' | 'bad_code';
export type LoginMethod = 'password' | 'mfa' | 'switch';

/** Kayıt yazılamazsa giriş engellenmez; hata günlüğe düşer */
export async function noteLogin(deps: AppDeps, req: FastifyRequest, e: { result: LoginResult; method: LoginMethod; userId?: string | null; email?: string }) {
  try {
    await deps.db.insert(loginEvents).values({
      userId: e.userId ?? null,
      emailHash: e.userId || !e.email ? null : createHmac('sha256', deps.env.JWT_SECRET).update(`giris:${e.email.toLowerCase()}`).digest('hex'),
      result: e.result,
      method: e.method,
      device: deviceName(req.headers['user-agent'] ?? null),
    });
  } catch (err) {
    req.log.error({ err }, 'giriş kaydı yazılamadı');
  }
}

export async function runLoginEventRetention(deps: AppDeps, now = new Date()): Promise<void> {
  await deps.db.delete(loginEvents).where(lt(loginEvents.createdAt, new Date(now.getTime() - LOGIN_EVENT_DAYS * 86400_000)));
}
