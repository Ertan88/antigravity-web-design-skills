import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginEvents, users } from '../src/db/schema.ts';
import { contentMatches } from '../src/lib/fileContent.ts';
import { runLoginEventRetention } from '../src/lib/loginLog.ts';
import { createTestApp, SUPER, type TestCtx } from './helpers.ts';

describe('giriş kayıtları', () => {
  let t: TestCtx;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.app.close());

  it('başarılı ve başarısız denemeler yazılır; e-posta ve IP yazılmaz; 180 gün sonra silinir', async () => {
    const post = (email: string, password: string) => t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
    expect((await post(SUPER.email, SUPER.password)).statusCode).toBe(200);
    for (let i = 0; i < 5; i++) await post(SUPER.email, 'yanlis-sifre');
    expect((await post(SUPER.email, SUPER.password)).statusCode).toBe(429);
    await post('Yok@Test.local', 'yanlis-sifre');
    const rows = await t.app.deps.db.select().from(loginEvents);
    const n = (r: string) => rows.filter((x) => x.result === r);
    expect([n('ok'), n('bad_password'), n('locked'), n('unknown_account')].map((x) => x.length)).toEqual([1, 5, 1, 1]);
    expect(n('ok')[0]).toMatchObject({ method: 'password', emailHash: null });
    expect(n('unknown_account')[0]!.emailHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toMatch(/yok@test|127\.0\.0\.1|yanlis/i);
    await runLoginEventRetention(t.app.deps, new Date(Date.now() + 179 * 86400_000));
    expect(await t.app.deps.db.select().from(loginEvents)).toHaveLength(8);
    await runLoginEventRetention(t.app.deps, new Date(Date.now() + 181 * 86400_000));
    expect(await t.app.deps.db.select().from(loginEvents)).toHaveLength(0);
  });
});

describe('son kullanım', () => {
  it('oturum yenilenince de güncellenir (son giriş değişmez)', async () => {
    const t = await createTestApp();
    const { db } = t.app.deps;
    const res = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { ...SUPER, client: 'mobile' } });
    const old = new Date('2026-01-05T08:00:00Z');
    await db.update(users).set({ lastLoginAt: old, lastSeenAt: old }).where(eq(users.email, SUPER.email));
    expect((await t.app.inject({ method: 'POST', url: '/api/auth/refresh', payload: { refreshToken: res.json().refreshToken } })).statusCode).toBe(200);
    const [u] = await db.select().from(users).where(eq(users.email, SUPER.email));
    expect(u!.lastLoginAt).toEqual(old);
    expect(Date.now() - u!.lastSeenAt!.getTime()).toBeLessThan(60_000);
    await t.app.close();
  });
});

describe('dosya içeriği', () => {
  const b = (s: string) => Buffer.from(s, 'latin1');
  it.each([
    ['a.pdf', '\n%PDF-1.7', true],
    ['a.pdf', 'MZ\x90', false],
    ['a.jpg', '\x89PNG\r\n', true],
    ['a.jpg', '<svg/>', false],
    ['a.docx', 'PK\x03\x04', true],
    ['a.docx', '#!/bin/sh', false],
    ['a.xls', '<html><table>', true],
    ['a.doc', '{\\rtf1', true],
    ['a.doc', '\x7fELF', false],
    ['a.txt', 'Merhaba', true],
    ['a.txt', '#!/bin/sh', false],
    ['a.mp4', '\0\0\0\x20ftypisom', true],
    ['a.m4a', '\0\0\0\x20ftypM4A ', true],
    ['a.mp3', '\xff\xfb\x90', true],
    ['a.mp3', '!<arch>\n', false],
    ['a.webm', '\x1a\x45\xdf\xa3', true],
  ])('%s %j → %s', (name, head, ok) => expect(contentMatches(name, b(head))).toBe(ok));
});
