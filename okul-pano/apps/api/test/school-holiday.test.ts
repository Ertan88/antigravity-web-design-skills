import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sentData, sentPushes } from '../src/lib/push.ts';
import { holidayMessage, reopenMessage, saveHolidays } from '../src/routes/holidays.ts';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

let t: TestCtx;
let schoolId: string;
let owner: ReturnType<typeof client>;
const path = (p: string) => `/api/schools/${schoolId}/${p}`;

beforeAll(async () => {
  t = await createTestApp({ PUSH_URL: 'memory' });
  const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Kar Ortaokulu', slug: 'kar', ownerEmail: 'mudur@kar.local', ownerName: 'Müdür', ownerPassword: 'Kar2026!x-Kx7vq' });
  expectStatus(res, 201);
  schoolId = res.json().id;
  owner = client(t.app, (await login(t.app, 'mudur@kar.local', 'Kar2026!x-Kx7vq')).token);
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('Okulun tatili (ör. kar tatili)', () => {
  it('tarih aralığı her gün için kaydedilir; geçmiş gün için bildirim gitmez', async () => {
    const res = await owner.post(path('holidays'), { date: '2026-01-05', end: '2026-01-06', name: 'Kar tatili', notify: true });
    expectStatus(res, 201);
    expect(res.json()).toMatchObject({ days: 2, notified: 0 });
    const jan = (await owner.get(path('holidays?month=2026-01'))).json() as { date: string; name: string; source: string }[];
    expect(jan.filter((h) => h.source === 'school').map((h) => [h.date, h.name])).toEqual([
      ['2026-01-05', 'Kar tatili'],
      ['2026-01-06', 'Kar tatili'],
    ]);
  });

  it('ileri tarih: üyelere görünen bildirim ve hatırlatmaları silen sessiz ileti gider', async () => {
    expectStatus(await owner.post(path('members'), { email: 'ogretmen@kar.local', fullName: 'Ayşe YILMAZ', password: 'KarOgr2026!-Kx7vq', role: 'editor', permissions: [] }), 201);
    const teacher = client(t.app, (await login(t.app, 'ogretmen@kar.local', 'KarOgr2026!-Kx7vq')).token);
    expectStatus(await teacher.post('/api/me/push-tokens', { token: 'ExponentPushToken[karOgretmen1]', platform: 'android' }), 204);
    const res = await owner.post(path('holidays'), { date: '2099-01-05', end: '2099-01-06', name: 'Kar tatili', notify: true });
    expectStatus(res, 201);
    expect(res.json().notified).toBe(1);
    await vi.waitFor(() => expect(sentData.filter((d) => d.to.includes('ExponentPushToken[karOgretmen1]'))).toHaveLength(1));
    expect(sentData.find((d) => d.to.includes('ExponentPushToken[karOgretmen1]'))?.data).toMatchObject({ type: 'school-holiday', dates: '2099-01-05,2099-01-06' });
    await vi.waitFor(() => expect(sentPushes.some((p) => p.to.includes('ExponentPushToken[karOgretmen1]') && p.message.title === 'Kar tatili')).toBe(true));
  });

  it('düzenleme: aralık ve ad değişir; tatilden çıkan ileri gün "okul açık" diye bildirilir', async () => {
    const list = (await owner.get(path('holidays?month=2099-01'))).json() as { id: string; date: string; name: string; source: string }[];
    const ids = list.filter((h) => h.source === 'school').map((h) => h.id);
    expect(ids).toHaveLength(2);
    sentPushes.length = 0;
    const res = await owner.put(path('holidays'), { replace: ids, date: '2099-01-05', name: 'Kar Tatili', notify: true });
    expectStatus(res, 200);
    expect(res.json()).toMatchObject({ days: 1, notified: 1 });
    const after = (await owner.get(path('holidays?month=2099-01'))).json() as { date: string; name: string; source: string }[];
    expect(after.filter((h) => h.source === 'school').map((h) => [h.date, h.name])).toEqual([['2099-01-05', 'Kar Tatili']]);
    await vi.waitFor(() => expect(sentPushes.some((p) => p.message.title === 'Kar Tatili güncellendi')).toBe(true));
    expect(sentPushes.find((p) => p.message.title === 'Kar Tatili güncellendi')?.message.body).toContain('6 Ocak Salı günü okul açıktır');
    // Başka okulun ya da olmayan kaydın yerine yazılamaz
    expectStatus(await owner.put(path('holidays'), { replace: ['00000000-0000-4000-8000-000000000000'], date: '2099-01-07', name: 'Kar tatili' }), 404);
  });

  it("Excel'den tanınan tatil salt okunurdur; yalnızca elle eklenen düzenlenir ve silinir", async () => {
    await saveHolidays(t.database.db, schoolId, [{ date: '2099-03-02', name: 'Ara Tatil' }]);
    expectStatus(await owner.post(path('holidays'), { date: '2099-03-03', name: 'Kar tatili' }), 201);
    const list = (await owner.get(path('holidays?month=2099-03'))).json() as { id: string; date: string; manual: boolean }[];
    const imported = list.find((h) => h.date === '2099-03-02')!;
    const manual = list.find((h) => h.date === '2099-03-03')!;
    expect([imported.manual, manual.manual]).toEqual([false, true]);
    expectStatus(await owner.del(path(`holidays/${imported.id}`)), 404);
    expectStatus(await owner.put(path('holidays'), { replace: [imported.id], date: '2099-03-02', name: 'X tatili' }), 404);
    // Elle eklenen gün sonradan Excel'de de geçerse elle eklenmiş kalır
    await saveHolidays(t.database.db, schoolId, [{ date: '2099-03-03', name: 'Kar tatili' }]);
    expect(((await owner.get(path('holidays?month=2099-03'))).json() as { date: string; manual: boolean }[]).find((h) => h.date === '2099-03-03')?.manual).toBe(true);
    expectStatus(await owner.del(path(`holidays/${manual.id}`)), 204);
  });

  it('bitiş başlangıçtan önce ya da 31 günden uzun olamaz', async () => {
    expectStatus(await owner.post(path('holidays'), { date: '2026-01-06', end: '2026-01-05', name: 'Kar tatili' }), 400);
    expectStatus(await owner.post(path('holidays'), { date: '2026-01-01', end: '2026-02-15', name: 'Kar tatili' }), 400);
  });

  it('etki: aralıktaki kayıt sayıları döner', async () => {
    const res = await owner.get(path('holidays/impact?from=2026-01-05&to=2026-01-06'));
    expectStatus(res, 200);
    expect(res.json()).toEqual({ transport: 0, covers: 0 });
  });

  it('bildirim metni', () => {
    expect(reopenMessage(['2026-12-09'])).toBe('9 Aralık Çarşamba günü okul açıktır; ders ve nöbet vardır.');
    expect(holidayMessage('2026-12-08', '2026-12-08')).toBe('8 Aralık Salı günü okul tatildir. Ders ve nöbet yoktur.');
    expect(holidayMessage('2026-12-08', '2026-12-09')).toBe('8 Aralık Salı – 9 Aralık Çarşamba tarihlerinde okul tatildir. Bu günlerde ders ve nöbet yoktur.');
  });
});
