import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sentPushes } from '../src/lib/push.ts';
import { runSpecialDayNotices } from '../src/lib/specialDayNotices.ts';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

/* Özel gün bildirimi: okul saatiyle 08.00'den sonra bir kez, kapalıysa hiç */

let t: TestCtx;
let owner: ReturnType<typeof client>;
let base: string;
const TOKEN = 'ExponentPushToken[ozelgun]';
// 24 Kasım 2026 (Öğretmenler Günü), İstanbul saatiyle 07.30 ve 09.30
const EARLY = new Date('2026-11-24T04:30:00Z');
const LATER = new Date('2026-11-24T06:30:00Z');

beforeAll(async () => {
  t = await createTestApp({ PUSH_URL: 'memory' });
  const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Özel Gün Lisesi', slug: 'ozel-gun-lisesi', ownerEmail: 'mudur@ozelgun.test', ownerName: 'Müdür', ownerPassword: 'MudurSifre42-Kx7vq' });
  expectStatus(res, 201);
  base = `/api/schools/${res.json().id}`;
  owner = client(t.app, (await login(t.app, 'mudur@ozelgun.test', 'MudurSifre42-Kx7vq')).token);
  expectStatus(await owner.post('/api/me/push-tokens', { token: TOKEN, platform: 'android' }), 204);
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('özel gün bildirimi', () => {
  it('sabah erken gitmez, sonra bir kez gider', async () => {
    expect(await runSpecialDayNotices(t.app.deps, EARLY)).toBe(0);
    expect(await runSpecialDayNotices(t.app.deps, LATER)).toBe(1);
    expect(await runSpecialDayNotices(t.app.deps, new Date(LATER.getTime() + 3600_000))).toBe(0);
    await new Promise((r) => setTimeout(r, 50));
    expect(sentPushes.filter((p) => p.to.includes(TOKEN))).toHaveLength(1);
  });

  it('okul özel gün mesajlarını kapattıysa gitmez', async () => {
    expectStatus(await owner.patch(base, { settings: { specialDays: { enabled: false, days: {} } } }), 200);
    expect(await runSpecialDayNotices(t.app.deps, new Date('2027-11-24T06:30:00Z'))).toBe(0);
  });
});
