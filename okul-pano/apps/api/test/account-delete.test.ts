import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs, users } from '../src/db/schema.ts';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

/* Kişi kendi hesabını şifresiyle siler; okul kayıtları kalır, müdür önce devreder, platform yöneticisi silinmez */
let t: TestCtx;
const OWNER = { email: 'mudur@hesapsil.local', password: 'MudurHS123!-Kx7vq' };
const TEACHER = { email: 'ogretmen@hesapsil.local', password: 'OgretmenHS123!-Kx7vq' };
let schoolId = '';

beforeAll(async () => {
  t = await createTestApp();
  const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Silme Okulu', slug: 'silme-okulu', ownerEmail: OWNER.email, ownerName: 'Ayşe YILMAZ', ownerPassword: OWNER.password });
  expectStatus(res, 201);
  schoolId = res.json().id;
  const owner = client(t.app, (await login(t.app, OWNER.email, OWNER.password)).token);
  expectStatus(
    await owner.post(`/api/schools/${schoolId}/members`, { email: TEACHER.email, fullName: 'Mehmet DEMİR', password: TEACHER.password, role: 'editor', permissions: [] }),
    201,
  );
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('hesabı silme', () => {
  it('şifre hatalıysa silinmez', async () => {
    const me = client(t.app, (await login(t.app, TEACHER.email, TEACHER.password)).token);
    expectStatus(await me.del('/api/me', { password: 'yanlis-sifre' }), 400);
    expect(await t.database.db.select().from(users).where(eq(users.email, TEACHER.email))).toHaveLength(1);
  });

  it('müdür önce müdürlüğü devreder', async () => {
    const me = client(t.app, (await login(t.app, OWNER.email, OWNER.password)).token);
    const res = await me.del('/api/me', { password: OWNER.password });
    expectStatus(res, 409);
    expect(res.body).toContain('müdürlüğü devredin');
  });

  it('platform yöneticisi hesabı buradan silinmez', async () => {
    const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
    expectStatus(await root.del('/api/me', { password: SUPER.password }), 403);
  });

  it('öğretmen hesabını siler; okula not düşülür, yeniden giriş yapılamaz', async () => {
    const me = client(t.app, (await login(t.app, TEACHER.email, TEACHER.password)).token);
    expectStatus(await me.del('/api/me', { password: TEACHER.password }), 204);
    expect(await t.database.db.select().from(users).where(eq(users.email, TEACHER.email))).toHaveLength(0);
    const logs = await t.database.db.select().from(auditLogs).where(eq(auditLogs.schoolId, schoolId));
    expect(logs.some((l) => l.summary === 'Mehmet DEMİR kendi hesabını sildi')).toBe(true);
    const again = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: TEACHER });
    expect(again.statusCode).not.toBe(200);
  });
});
