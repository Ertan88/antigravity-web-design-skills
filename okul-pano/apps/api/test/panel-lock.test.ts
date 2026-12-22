import { eq } from 'drizzle-orm';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { sessions } from '../src/db/schema.ts';
import { createTestApp, SUPER, type TestCtx } from './helpers.ts';

describe('panel kilidi', () => {
  let t: TestCtx;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());

  const cookieOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.find((c) => c.name === 'op_refresh')?.value ?? '';
  const post = (url: string, cookie: string, payload: object = {}, headers: Record<string, string> = {}) =>
    t.app.inject({ method: 'POST', url, payload, headers, cookies: cookie ? { op_refresh: cookie } : {} });
  const login = async (client?: string) => t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { ...SUPER, ...(client ? { client } : {}) } });

  it('kilitli oturum şifresiz yenilenmez, uygulamaya geçiş ve hesap geçişi de kapalıdır; doğru şifre açar', async () => {
    const c = cookieOf(await login());
    expect((await post('/api/auth/lock', c)).json()).toEqual({ name: expect.any(String) });
    const refused = await post('/api/auth/refresh', c);
    expect(refused.statusCode).toBe(423);
    expect(refused.json()).toMatchObject({ error: 'locked', name: expect.any(String) });
    expect(refused.body).not.toContain(SUPER.email);
    expect((await post('/api/auth/app-session', c, {}, { 'x-okul-handoff': '1' })).statusCode).toBe(423);
    expect((await post('/api/auth/switch-account', c, {}, { 'x-okul-switch': '1' })).statusCode).toBe(423);
    expect((await post('/api/auth/unlock', c, { password: 'yanlis' })).statusCode).toBe(400);
    const ok = await post('/api/auth/unlock', c, { password: SUPER.password });
    expect(ok.statusCode).toBe(200);
    expect((await post('/api/auth/refresh', cookieOf(ok))).statusCode).toBe(200);
    // Eski anahtar artık geçmez
    expect((await post('/api/auth/unlock', c, { password: SUPER.password })).statusCode).toBe(401);
  });

  it('45 dakikadır yenilenmeyen panel oturumu kilitli sayılır', async () => {
    const res = await login();
    const sid = (t.app.jwt.decode(res.json().accessToken) as { sid: string }).sid;
    const age = (min: number) => t.app.deps.db.update(sessions).set({ createdAt: new Date(Date.now() - min * 60_000) }).where(eq(sessions.id, sid));
    await age(46);
    expect((await post('/api/auth/refresh', cookieOf(res))).statusCode).toBe(423);
    await age(40);
    expect((await post('/api/auth/refresh', cookieOf(res))).statusCode).toBe(200);
  });

  it('telefon uygulaması kilitlenmez ve kilitli panelin çerezini değiştirmez', async () => {
    const panel = cookieOf(await login());
    const app = (await login('mobile')).json().refreshToken as string;
    await post('/api/auth/lock', panel);
    const r = await post('/api/auth/refresh', panel, { refreshToken: app });
    expect(r.statusCode).toBe(200);
    expect(cookieOf(r)).toBe('');
    expect((await post('/api/auth/refresh', panel)).statusCode).toBe(423);
  });

  it('art arda hatalı şifrede kilit açma da bekletilir', async () => {
    const c = cookieOf(await login());
    for (let i = 0; i < 5; i++) await post('/api/auth/unlock', c, { password: 'yanlis' });
    expect((await post('/api/auth/unlock', c, { password: SUPER.password })).statusCode).toBe(429);
  });
});
