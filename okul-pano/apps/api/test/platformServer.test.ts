import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
    const created = await root.post('/api/platform/schools', { name: 'Sunucu Lisesi', slug: 'sunucu-lisesi', ownerEmail: 'mudur@sunucu.test', ownerName: 'Müdür', ownerPassword: 'MudurSifre42-Kx7vq' });
    expectStatus(created, 201);
    const owner = client(t.app, (await login(t.app, 'mudur@sunucu.test', 'MudurSifre42-Kx7vq')).token);
    expectStatus(await owner.get('/api/platform/server'), 403);
    expectStatus(await owner.post('/api/platform/server/update', {}), 403);
  });
});

/* Render: durum Render API'sinin son yüklemelerinden okunur, "Güncelle" yeni yükleme başlatır */
describe('sunucu güncellemesi (Render)', () => {
  let r: TestCtx;
  let rroot: ReturnType<typeof client>;
  let deploys: { deploy: { id: string; status: string; commit: { id: string }; createdAt: string; finishedAt?: string } }[];
  const calls: { url: string; method: string; auth: string | null }[] = [];

  beforeAll(async () => {
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (!u.startsWith('https://render.test/')) return realFetch(url, init);
      calls.push({ url: u, method: init?.method ?? 'GET', auth: new Headers(init?.headers).get('authorization') });
      if (init?.method === 'POST') {
        deploys.unshift({ deploy: { id: 'dep-yeni', status: 'created', commit: { id: 'bbbbbbb222' }, createdAt: new Date().toISOString() } });
        return new Response(JSON.stringify(deploys[0]!.deploy), { status: 201 });
      }
      return new Response(JSON.stringify(deploys), { status: 200 });
    });
    r = await createTestApp({ RENDER_API_KEY: 'rnd_deneme', RENDER_SERVICE_ID: 'srv-deneme', RENDER_GIT_COMMIT: 'aaaaaaa1111', RENDER_API_URL: 'https://render.test/v1' });
    rroot = client(r.app, (await login(r.app, SUPER.email, SUPER.password)).token);
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await r.app.close();
    await r.database.close();
  });

  it('son yükleme başarısızsa yeni sürüm ve neden görünür; Güncelle yükleme başlatır', async () => {
    deploys = [
      { deploy: { id: 'dep-2', status: 'build_failed', commit: { id: 'bbbbbbb222' }, createdAt: '2026-12-08T10:00:00Z', finishedAt: '2026-12-08T10:04:00Z' } },
      { deploy: { id: 'dep-1', status: 'live', commit: { id: 'aaaaaaa1111' }, createdAt: '2026-12-07T10:00:00Z' } },
    ];
    const res = await rroot.get('/api/platform/server');
    expectStatus(res, 200);
    expect(res.json()).toMatchObject({ enabled: true, host: 'render', current: 'aaaaaaa', available: 'bbbbbbb', state: 'failed', message: 'Derleme başarısız oldu', availableSince: '2026-12-08T10:00:00Z' });
    expect(calls[0]).toMatchObject({ url: 'https://render.test/v1/services/srv-deneme/deploys?limit=5', auth: 'Bearer rnd_deneme' });

    const up = await rroot.post('/api/platform/server/update', {});
    expectStatus(up, 200);
    expect(up.json()).toMatchObject({ state: 'updating', available: 'bbbbbbb' });
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/services/srv-deneme/deploys'))).toBe(true);
    expectStatus(await rroot.post('/api/platform/server/update', {}), 409);
  });

});
