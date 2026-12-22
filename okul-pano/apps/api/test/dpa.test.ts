import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DPA_VERSION, dpaAccepted } from '@okulpano/shared';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

/** Veri İşleme Sözleşmesi: platformun açtığı okulda onay yoktur; yalnızca okul müdürü güncel sürümü onaylar */
let t: TestCtx;
let root: ReturnType<typeof client>;
let owner: ReturnType<typeof client>;
let schoolId: string;

beforeAll(async () => {
  t = await createTestApp();
  root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Sözleşme Lisesi', slug: 'vis-okulu', ownerEmail: 'mudur@vis.local', ownerName: 'Müdür', ownerPassword: 'MudurVS123!-Kx7vq' });
  expectStatus(res, 201);
  schoolId = res.json().id;
  owner = client(t.app, (await login(t.app, 'mudur@vis.local', 'MudurVS123!-Kx7vq')).token);
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('Veri İşleme Sözleşmesi', () => {
  it('onay yoksa okul bilgisinde boş; müdür güncel sürümü onaylar, eski sürüm reddedilir', async () => {
    const before = (await owner.get(`/api/schools/${schoolId}`)).json();
    expect(before.dpaVersion).toBeNull();
    expect(dpaAccepted(before)).toBe(false);
    expect((await owner.post(`/api/schools/${schoolId}/dpa`, { version: DPA_VERSION - 1 })).statusCode).toBe(400);
    const ok = await owner.post(`/api/schools/${schoolId}/dpa`, { version: DPA_VERSION });
    expectStatus(ok, 200);
    expect(ok.json().dpaVersion).toBe(DPA_VERSION);
    expect(dpaAccepted(ok.json())).toBe(true);
  });

  it('okulun müdürü olmayan (platform yöneticisi) onaylayamaz', async () => {
    expect((await root.post(`/api/schools/${schoolId}/dpa`, { version: DPA_VERSION })).statusCode).toBe(403);
  });

});
