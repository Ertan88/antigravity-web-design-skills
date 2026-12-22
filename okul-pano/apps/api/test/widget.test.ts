import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

/*
 * Telefon ana ekranındaki "Okul durumu" widget'ı (sentetik okul): ayrı anahtar, yalnızca sayılar, rol denetimi,
 * çıkışta anahtarın silinmesi.
 */
let t: TestCtx;
let schoolId: string;
let owner: ReturnType<typeof client>;
let ownerRefresh: string;
const path = (p: string) => `/api/schools/${schoolId}/${p}`;
const lessons = (token: string) => t.app.inject({ method: 'GET', url: '/api/widget/lessons', headers: { 'x-widget-token': token } });
const summary = (token: string) => t.app.inject({ method: 'GET', url: '/api/widget/summary', headers: { 'x-widget-token': token } });

beforeAll(async () => {
  t = await createTestApp();
  const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Widget Okulu', slug: 'widget-okulu', ownerEmail: 'mudur@widget.test', ownerName: 'Müdür', ownerPassword: 'MudurWG123!-Kx7vq' });
  expectStatus(res, 201);
  schoolId = res.json().id;
  const l = await login(t.app, 'mudur@widget.test', 'MudurWG123!-Kx7vq');
  owner = client(t.app, l.token);
  ownerRefresh = l.refreshCookie;
  const teacherId = (await owner.post(path('teachers'), { fullName: 'Ayşe Yılmaz' })).json().id;
  // Her gün 2. ve 3. ders aynı sınıfta aynı ders (widget'ta tek blok olur)
  const periods = [1, 2, 3].map((no) => ({ no, start: `0${7 + no}:30`.slice(-5), end: `0${8 + no}:10`.slice(-5) }));
  expectStatus(await owner.post(path('bell-schedules'), { name: 'Hafta içi', weekdays: [1, 2, 3, 4, 5], periods }), 201);
  const classId = (await owner.post(path('classes'), { name: '10-A' })).json().id;
  for (const weekday of [1, 2, 3, 4, 5])
    for (const periodNo of [2, 3]) expectStatus(await owner.put(path('timetable/cell'), { weekday, periodNo, classGroupId: classId, teacherId, subject: 'Matematik' }), 200);
  expectStatus(await owner.post(path('members'), { email: 'ayse@widget.test', fullName: 'Ayşe Yılmaz', password: 'GizliSifre42-Kx7vq', role: 'editor', permissions: [], teacherId }), 201);
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('Okul durumu widget\'ı', () => {
  it('müdür anahtar alır; özet yalnızca sayılardan oluşur', async () => {
    const res = await owner.post(path('widget-token'), {});
    expectStatus(res, 200);
    const token = res.json().token as string;
    expect(token.startsWith('wgt_')).toBe(true);
    const s = await summary(token);
    expectStatus(s, 200);
    const body = s.json();
    expect(Object.keys(body).sort()).toEqual(['absent', 'date', 'dayWord', 'emergency', 'holiday', 'openDuties', 'openLessons', 'screensOffline', 'screensTotal', 'updatedAt'].sort());
    expect(typeof body.absent).toBe('number');
    // Ad içermez
    expect(s.body).not.toContain('Ayşe');
  });

  it('yeni anahtar öncekinin yerini alır; yanlış anahtar ve oturum anahtarı kabul edilmez', async () => {
    const first = (await owner.post(path('widget-token'), {})).json().token as string;
    const second = (await owner.post(path('widget-token'), {})).json().token as string;
    expectStatus(await summary(first), 401);
    expectStatus(await summary(second), 200);
    expectStatus(await summary('wgt_yanlis'), 401);
    expectStatus(await t.app.inject({ method: 'GET', url: '/api/widget/summary' }), 401);
  });

  it('öğretmen (editör) anahtar alamaz', async () => {
    const teacher = client(t.app, (await login(t.app, 'ayse@widget.test', 'GizliSifre42-Kx7vq')).token);
    expectStatus(await teacher.post(path('widget-token'), {}), 403);
  });

  it('okul durumu anahtarı ders özetini okuyamaz', async () => {
    const token = (await owner.post(path('widget-token'), {})).json().token as string;
    expectStatus(await lessons(token), 401);
  });

  it('anahtar bırakılınca ve çıkış yapılınca çalışmaz', async () => {
    const a = (await owner.post(path('widget-token'), {})).json().token as string;
    expectStatus(await t.app.inject({ method: 'DELETE', url: '/api/widget/token', headers: { 'x-widget-token': a } }), 204);
    expectStatus(await summary(a), 401);
    const b = (await owner.post(path('widget-token'), {})).json().token as string;
    expectStatus(await summary(b), 200);
    expectStatus(await t.app.inject({ method: 'POST', url: '/api/auth/logout', payload: { refreshToken: ownerRefresh } }), 204);
    expectStatus(await summary(b), 401);
  });
});

describe('Derslerim widget\'ı', () => {
  it('öğretmen anahtar alır; günler art arda aynı dersi tek blok verir, ad içermez', async () => {
    const teacher = client(t.app, (await login(t.app, 'ayse@widget.test', 'GizliSifre42-Kx7vq')).token);
    const res = await teacher.post(path('widget-token'), { kind: 'lessons' });
    expectStatus(res, 200);
    const token = res.json().token as string;
    const r = await lessons(token);
    expectStatus(r, 200);
    const body = r.json() as { tz: string; days: { date: string; holiday: boolean; lessons: { no: number; noEnd: number; start: string; end: string; title: string }[] }[] };
    expect(body.tz).toBeTruthy();
    expect(body.days.length).toBeGreaterThan(5);
    const weekdays = body.days.filter((d) => !d.holiday && [1, 2, 3, 4, 5].includes(((new Date(`${d.date}T12:00:00Z`).getUTCDay() + 6) % 7) + 1));
    expect(weekdays.length).toBeGreaterThan(0);
    for (const d of weekdays) expect(d.lessons).toEqual([{ no: 2, noEnd: 3, start: '09:30', end: '11:10', title: '10-A · Matematik', cover: false }]);
    expect(r.body).not.toContain('Ayşe');
    // Ders anahtarı okul durumunu okuyamaz
    expectStatus(await summary(token), 401);
  });

  it('ders programında adı olmayan (müdür) ders anahtarı alamaz', async () => {
    expectStatus(await owner.post(path('widget-token'), { kind: 'lessons' }), 403);
  });
});
