import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

/* Platform paneli: sunucunun otomatik güncellemesi. Uygulama yalnızca durum dosyasını okur ve istek bırakır. */

let t: TestCtx;
let dir: string;
let root: ReturnType<typeof client>;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'durum-'));
  t = await createTestApp({ SERVER_STATUS_DIR: dir, APP_VERSION: '0c23d65' });
  root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
  await rm(dir, { recursive: true, force: true });
});

describe('sunucu güncellemesi', () => {
  it('durum dosyası yokken çalışan sürüm görünür', async () => {
    const res = await root.get('/api/platform/server');
    expectStatus(res, 200);
    expect(res.json()).toMatchObject({ enabled: true, current: '0c23d65', available: null, state: null, auto: true, requestedAt: null });
  });

  it('yeni sürüm görünür; Güncelle istek dosyası bırakır; sürerken yeni istek alınmaz', async () => {
    await writeFile(join(dir, 'sunucu.json'), JSON.stringify({ current: '0c23d65', available: '4f1a2b9', state: 'ok', message: 'Güncellendi', at: '2026-12-09T00:45:00Z', checkedAt: '2026-12-09T05:07:00Z', availableSince: '2026-12-08T10:07:00Z', auto: true }));
    expect((await root.get('/api/platform/server')).json()).toMatchObject({ available: '4f1a2b9', state: 'ok', availableSince: '2026-12-08T10:07:00Z' });
    const res = await root.post('/api/platform/server/update', {});
    expectStatus(res, 200);
    expect(res.json().requestedAt).toBeTruthy();
    expect(await readFile(join(dir, 'istek'), 'utf8')).toMatch(/^\d{4}-/);
    await writeFile(join(dir, 'sunucu.json'), JSON.stringify({ state: 'updating' }));
    expectStatus(await root.post('/api/platform/server/update', {}), 409);
  });

  it('okul yöneticisi göremez', async () => {
    const created = await root.post('/api/platform/schools', { name: 'Sunucu Lisesi', slug: 'sunucu-lisesi', ownerEmail: 'mudur@sunucu.test', ownerName: 'Müdür', ownerPassword: 'MudurSifre42' });
    expectStatus(created, 201);
    const owner = client(t.app, (await login(t.app, 'mudur@sunucu.test', 'MudurSifre42')).token);
    expectStatus(await owner.get('/api/platform/server'), 403);
    expectStatus(await owner.post('/api/platform/server/update', {}), 403);
  });
});
