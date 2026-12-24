import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

/* Okul müdürlüğü devri: müdürün kendisi ya da platform yöneticisi; okulda her zaman tek müdür kalır */

let t: TestCtx;
let root: ReturnType<typeof client>;
let base: string;
let schoolId: string;

beforeAll(async () => {
  t = await createTestApp({ SMTP_HOST: 'json' });
  root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Devir Lisesi', slug: 'devir-lisesi', ownerEmail: 'eski@devir.test', ownerName: 'Eski Müdür', ownerPassword: 'EskiSifre42-Kx7vq' });
  expectStatus(res, 201);
  schoolId = res.json().id;
  base = `/api/schools/${schoolId}`;
});
afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

type Member = { id: string; email: string; role: string };
const members = async (c: ReturnType<typeof client>) => (await c.get(`${base}/members`)).json() as Member[];

describe('müdürlük devri', () => {
  it('müdür okuldaki bir yöneticiye devreder ve yönetici olarak kalır', async () => {
    const eski = client(t.app, (await login(t.app, 'eski@devir.test', 'EskiSifre42-Kx7vq')).token);
    expectStatus(await eski.post(`${base}/members`, { email: 'yeni@devir.test', fullName: 'Yeni Müdür', password: 'YeniSifre42-Kx7vq', role: 'admin', permissions: [] }), 201);
    const yeni = (await members(eski)).find((m) => m.email === 'yeni@devir.test')!;
    // Yönetici devredemez
    const yeniC = client(t.app, (await login(t.app, 'yeni@devir.test', 'YeniSifre42-Kx7vq')).token);
    expectStatus(await yeniC.post(`${base}/transfer-ownership`, { memberId: yeni.id }), 403);
    const res = await eski.post(`${base}/transfer-ownership`, { memberId: yeni.id, keep: 'admin' });
    expectStatus(res, 200);
    expect(res.json().invite).toBeNull();
    const list = await members(yeniC);
    expect(list.filter((m) => m.role === 'owner').map((m) => m.email)).toEqual(['yeni@devir.test']);
    expect(list.find((m) => m.email === 'eski@devir.test')?.role).toBe('admin');
  });

  it('platform listeden seçemez; hiç giriş yapmamış müdür beklenmeden değişir', async () => {
    // Platformdan listeden seçim yapılamaz (kullanıcı listesi KVKK gereği kapalı)
    expectStatus(await root.put(`/api/platform/schools/${schoolId}/owner`, { memberId: '00000000-0000-4000-8000-000000000000' }), 400);
    const { memberships, users } = await import('../src/db/schema.ts');
    const { INVITE_PENDING } = await import('../src/routes/members.ts');
    const { and, eq } = await import('drizzle-orm');
    const [owner] = await t.database.db.select().from(memberships).where(and(eq(memberships.schoolId, schoolId), eq(memberships.role, 'owner')));
    await t.database.db.update(users).set({ passwordHash: INVITE_PENDING }).where(eq(users.id, owner!.userId));
    const res = await root.put(`/api/platform/schools/${schoolId}/owner`, { email: 'Ucuncu@Devir.test', fullName: 'Üçüncü Müdür', keep: 'leave' });
    expectStatus(res, 200);
    expect(res.json()).toMatchObject({ effectiveAt: null, awaitingConsent: false });
    expect(res.json().invite.inviteUrl).toContain('/admin/davet?token=');
    const list = (await root.get('/api/platform/schools')).json() as { id: string; owner: { email: string } | null }[];
    expect(list.find((s) => s.id === schoolId)?.owner?.email).toBe('ucuncu@devir.test');
    // Eski müdür okuldan çıktı ama hesabı silinmedi
    expect((await t.database.db.select().from(users).where(eq(users.id, owner!.userId))).length).toBe(1);
  });
});
