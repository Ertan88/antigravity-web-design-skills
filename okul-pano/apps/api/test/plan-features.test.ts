import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schoolFeatures } from '@okulpano/shared';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

/** Paket özellikleri: Temel pakette Profesyonel özellikler kapalı; okula özel istisna; denemede hepsi açık (yedek hariç) */
let t: TestCtx;
let root: ReturnType<typeof client>;
let owner: ReturnType<typeof client>;
let schoolId: string;
const path = (p: string) => `/api/schools/${schoolId}/${p}`;

beforeAll(async () => {
  t = await createTestApp();
  root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Paket Lisesi', slug: 'paket-okulu', ownerEmail: 'mudur@paket.local', ownerName: 'Müdür', ownerPassword: 'MudurPK123!-Kx7vq' });
  expectStatus(res, 201);
  schoolId = res.json().id;
  owner = client(t.app, (await login(t.app, 'mudur@paket.local', 'MudurPK123!-Kx7vq')).token);
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('paket özellikleri', () => {
  it('kural: denemede hepsi açık (yedek kapalı), Temel kapalı, Profesyonel açık, istisna paketi ezer', () => {
    expect(schoolFeatures({ plan: 'trial' })).toEqual({ boards: true, internship: true, conduct: true, backup: false });
    expect(schoolFeatures({ plan: 'basic' })).toEqual({ boards: false, internship: false, conduct: false, backup: false });
    expect(schoolFeatures({ plan: 'pro' })).toEqual({ boards: true, internship: true, conduct: true, backup: true });
    expect(schoolFeatures({ plan: 'basic', featureOverrides: { conduct: true } }).conduct).toBe(true);
    expect(schoolFeatures({ plan: 'pro', featureOverrides: { boards: false } }).boards).toBe(false);
  });

  it('Temel pakette Profesyonel yolları kilitli; okul bilgisinde açık özellikler; istisna açar ve geri alınır', async () => {
    expectStatus(await owner.get(path('conduct/criteria')), 200);
    expectStatus(await root.patch(`/api/platform/schools/${schoolId}`, { plan: 'basic' }), 200);
    const locked = await owner.get(path('conduct/criteria'));
    expect(locked.statusCode).toBe(403);
    expect(locked.json().error).toBe('feature_locked');
    expect((await owner.get(path('boards'))).json().error).toBe('feature_locked');
    // Temel özellikler açık
    expectStatus(await owner.get(path('announcements')), 200);
    const school = (await owner.get(`/api/schools/${schoolId}`)).json();
    expect(school.features).toEqual({ boards: false, internship: false, conduct: false, backup: false });
    // Yedek: durum sorgusu kilitli olduğunu söyler, indirme kapalı
    expect((await owner.get(path('backup'))).json().locked).toBe(true);
    // Müdüre bildirim: kapanan özellikler ve tahtaların artık kilitlenmediği
    const inbox = (await owner.get(path('inbox'))).json() as { items: { kind: string; body: string }[] };
    const note = inbox.items.find((n) => n.kind === 'plan-features');
    expect(note?.body).toContain('Akıllı tahtalar artık kilitlenmez');

    // Okula özel istisna: öğrenci işlemleri açılır
    const r = await root.patch(`/api/platform/schools/${schoolId}`, { featureOverrides: { conduct: true } });
    expectStatus(r, 200);
    expectStatus(await owner.get(path('conduct/criteria')), 200);
    const list = (await root.get('/api/platform/schools')).json() as { id: string; featureOverrides: object }[];
    expect(list.find((s) => s.id === schoolId)?.featureOverrides).toEqual({ conduct: true });
    // null pakete bırakır
    expectStatus(await root.patch(`/api/platform/schools/${schoolId}`, { featureOverrides: { conduct: null } }), 200);
    expect((await owner.get(path('conduct/criteria'))).statusCode).toBe(403);
    // Okul yöneticisi kendi istisnasını veremez
    expect((await owner.patch(`/api/platform/schools/${schoolId}`, { featureOverrides: { conduct: true } })).statusCode).toBe(403);
  });
});
