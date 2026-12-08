import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { holidayMessage } from '../src/routes/holidays.ts';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

let t: TestCtx;
let schoolId: string;
let owner: ReturnType<typeof client>;
const path = (p: string) => `/api/schools/${schoolId}/${p}`;

beforeAll(async () => {
  t = await createTestApp();
  const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Kar Ortaokulu', slug: 'kar', ownerEmail: 'mudur@kar.local', ownerName: 'Müdür', ownerPassword: 'Kar2026!x' });
  expectStatus(res, 201);
  schoolId = res.json().id;
  owner = client(t.app, (await login(t.app, 'mudur@kar.local', 'Kar2026!x')).token);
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
    expect(holidayMessage('2026-12-08', '2026-12-08')).toBe('8 Aralık Salı günü okul tatildir. Ders ve nöbet yoktur.');
    expect(holidayMessage('2026-12-08', '2026-12-09')).toBe('8 Aralık Salı – 9 Aralık Çarşamba tarihlerinde okul tatildir. Bu günlerde ders ve nöbet yoktur.');
  });
});
