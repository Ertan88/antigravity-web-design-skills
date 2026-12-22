import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { decidePromotion } from '../src/routes/boardReleases.ts';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

/* Tahta programı: deneme sürümü ayardaki gün kadar sorunsuz yayında kalınca kararlı kanaldaki tahtalar da alır */

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-09T09:00:00Z');
const base = { stable: '0.19.0', beta: '0.22.0', betaSince: new Date(NOW - 3 * DAY).toISOString(), days: 3, running: 2, failed: 0, now: NOW };

describe('kararlıya geçiş kararı', () => {
  it('süre doldu, en az bir tahtada çalışıyor, sorun yok: geçer', () => {
    expect(decidePromotion(base)).toBe(true);
  });
  it('süre dolmadıysa geçmez', () => {
    expect(decidePromotion({ ...base, betaSince: new Date(NOW - 2 * DAY).toISOString() })).toBe(false);
  });
  it('bir tahtada kurulamadıysa geçmez', () => {
    expect(decidePromotion({ ...base, failed: 1 })).toBe(false);
  });
  it('hiçbir tahtada denenmediyse geçmez', () => {
    expect(decidePromotion({ ...base, running: 0 })).toBe(false);
  });
  it('deneme kararlıdan yeni değilse geçmez', () => {
    expect(decidePromotion({ ...base, stable: '0.22.0' })).toBe(false);
    expect(decidePromotion({ ...base, beta: null })).toBe(false);
  });
});

describe('platform ayarı', () => {
  let t: TestCtx;
  let root: ReturnType<typeof client>;
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.endsWith('/okul-pano-tahta-beta/tahta.json')) return new Response(JSON.stringify({ version: '0.22.0' }));
      if (url.endsWith('/okul-pano-tahta/tahta.json')) return new Response(JSON.stringify({ version: '0.19.0' }));
      return realFetch(input, init);
    });
    t = await createTestApp({ BOARD_RELEASES_URL: 'https://surum.test/indir' });
    root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await t.app.close();
    await t.database.close();
  });

  it('sürümler ve bekleyen geçiş görünür; süre değiştirilir', async () => {
    const res = await root.get('/api/platform/board-release');
    expectStatus(res, 200);
    expect(res.json()).toMatchObject({ stable: '0.19.0', beta: '0.22.0', pending: '0.22.0', promoteDays: 3, running: 0, failed: 0, promoted: false });
    expect(res.json().betaSince).toBeTruthy();
    expectStatus(await root.put('/api/platform/board-release', { promoteDays: 5 }), 200);
    expect((await root.get('/api/platform/board-release')).json()).toMatchObject({ promoteDays: 5, betaSince: res.json().betaSince });
    expectStatus(await root.put('/api/platform/board-release', { promoteDays: 30 }), 400);
  });

  it('okul yöneticisi göremez', async () => {
    expectStatus(await root.post('/api/platform/schools', { name: 'Sürüm Lisesi', slug: 'surum-lisesi', ownerEmail: 'mudur@surum.test', ownerName: 'Müdür', ownerPassword: 'MudurSifre42-Kx7vq' }), 201);
    const owner = client(t.app, (await login(t.app, 'mudur@surum.test', 'MudurSifre42-Kx7vq')).token);
    expectStatus(await owner.get('/api/platform/board-release'), 403);
    expectStatus(await owner.put('/api/platform/board-release', { promoteDays: 2 }), 403);
  });
});
