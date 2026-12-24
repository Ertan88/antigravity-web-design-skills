import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

/*
 * Nöbet yerinin adını değiştirme (geçerli ay ve sonrası) ve izin: onaylı izinde öğretmenin o günkü nöbeti düşer.
 * Panoda yer adı kalır, ad boş gösterilir; öğretmenin kendi listesinde görünmez; öğretmene "nöbetiniz düştü" yazılır.
 */

let t: TestCtx;
let schoolId = '';
const path = (p: string) => `/api/schools/${schoolId}/${p}`;
let owner: ReturnType<typeof client>;
let teacher: ReturnType<typeof client>;
const T: Record<string, string> = {};
const iso = (d: Date) => d.toISOString().slice(0, 10);
const weekdayOf = (s: string) => ((new Date(`${s}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
const shiftMonth = (m: string, by: number) => {
  const d = new Date(`${m}-15T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return iso(d).slice(0, 7);
};
// İzin günü: en az üç gün sonraki ilk iş günü (yılbaşı hariç)
let leaveDay = '';
{
  for (let i = 3; ; i++) {
    const d = iso(new Date(Date.now() + i * 86_400_000));
    if (weekdayOf(d) <= 5 && !d.endsWith('-01-01')) {
      leaveDay = d;
      break;
    }
  }
}
const thisMonth = iso(new Date()).slice(0, 7);

beforeAll(async () => {
  t = await createTestApp({ PUSH_URL: 'memory' });
  const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Nöbet Okulu', slug: 'nobet-okulu', ownerEmail: 'mudur@nobet.test', ownerName: 'Müdür', ownerPassword: 'MudurNB123!-Kx7vq' });
  expectStatus(res, 201);
  schoolId = res.json().id;
  owner = client(t.app, (await login(t.app, 'mudur@nobet.test', 'MudurNB123!-Kx7vq')).token);
  for (const name of ['Ayşe Deneme', 'Can Örnek']) {
    const r = await owner.post(path('teachers'), { fullName: name });
    expectStatus(r, 201);
    T[name] = r.json().id;
  }
  expectStatus(await owner.post(path('members'), { email: 'ayse@nobet.test', fullName: 'Ayşe Deneme', password: 'GizliSifre42-Kx7vq', role: 'editor', permissions: [], teacherId: T['Ayşe Deneme'] }), 201);
  teacher = client(t.app, (await login(t.app, 'ayse@nobet.test', 'GizliSifre42-Kx7vq')).token);
  const wd = weekdayOf(leaveDay);
  for (const month of [shiftMonth(thisMonth, -1), thisMonth, shiftMonth(thisMonth, 1)]) {
    expectStatus(await owner.post(path('duties'), { month, weekday: wd, area: '1.Kat', teacherId: T['Ayşe Deneme'] }), 201);
    expectStatus(await owner.post(path('duties'), { month, weekday: wd, area: 'Bahçe', teacherId: T['Can Örnek'] }), 201);
  }
});
afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('nöbet yerinin adı', () => {
  it('öğretmen değiştiremez; bilinmeyen yer reddedilir', async () => {
    expectStatus(await teacher.post(path('duties/areas/rename'), { from: '1.Kat', to: 'Birinci Kat' }), 403);
    expectStatus(await owner.post(path('duties/areas/rename'), { from: 'Kantin', to: 'Yemekhane' }), 400);
  });

  it('bu ay ve sonraki aylarda değişir, geçmiş ay olduğu gibi kalır', async () => {
    const before = (await owner.get(path('duties/areas'))).json() as { from: string; areas: { name: string; count: number }[] };
    expect(before.from).toBe(thisMonth);
    expect(before.areas).toEqual([
      { name: '1.Kat', count: 2 },
      { name: 'Bahçe', count: 2 },
    ]);
    const r = await owner.post(path('duties/areas/rename'), { from: '1. kat', to: ' Birinci   Kat ' });
    expectStatus(r, 200);
    expect(r.json()).toMatchObject({ duties: 2, name: 'Birinci Kat', merged: false });
    const all = (await owner.get(path('duties'))).json() as { month: string; area: string }[];
    expect(all.filter((d) => d.month < thisMonth).map((d) => d.area).sort()).toEqual(['1.Kat', 'Bahçe']);
    expect(all.filter((d) => d.month >= thisMonth && d.area === 'Birinci Kat')).toHaveLength(2);
  });

  it('yeni ad başka bir yerin adıysa iki yer birleşir ve var olan yazım korunur', async () => {
    const r = await owner.post(path('duties/areas/rename'), { from: 'Birinci Kat', to: 'BAHÇE' });
    expectStatus(r, 200);
    expect(r.json()).toMatchObject({ duties: 2, name: 'Bahçe', merged: true });
    // Ayrı testler birbirini etkilemesin: eski ad geri verilir (bu kez birleşmiş yerin yalnızca Ayşe'nin nöbetleri)
    const all = (await owner.get(path('duties'))).json() as { id: string; month: string; area: string; teacherId: string; weekday: number; sortOrder: number }[];
    for (const d of all.filter((x) => x.month >= thisMonth && x.teacherId === T['Ayşe Deneme']))
      expectStatus(await owner.put(path(`duties/${d.id}`), { month: d.month, weekday: d.weekday, area: '1. Kat', teacherId: d.teacherId, sortOrder: d.sortOrder }), 200);
  });
});

describe('nöbet yerini silme', () => {
  it('bu ay ve sonraki ayların nöbetleriyle silinir; geçmiş ay ve diğer yerler kalır', async () => {
    const all = async () => (await owner.get(path('duties'))).json() as { month: string; area: string }[];
    const teacherId = T['Ayşe Deneme'];
    expectStatus(await owner.post(path('duties'), { month: thisMonth, weekday: 2, area: 'Depo Önü', teacherId, sortOrder: 9 }), 201);
    expectStatus(await owner.post(path('duties'), { month: '2020-01', weekday: 2, area: 'Depo Önü', teacherId, sortOrder: 9 }), 201);
    const before = (await all()).length;
    expectStatus(await teacher.post(path('duties/areas/remove'), { name: 'Depo Önü', count: 1 }), 403);
    expectStatus(await owner.post(path('duties/areas/remove'), { name: 'Kantin', count: 1 }), 400);
    // Onaylanan sayı bu arada değişmişse hiçbir şey silinmez
    expectStatus(await owner.post(path('duties/areas/remove'), { name: 'Depo Önü', count: 2 }), 409);
    expect((await owner.post(path('duties/areas/remove'), { name: 'depo önü', count: 1 })).json()).toEqual({ removed: 1 });
    const after = await all();
    expect(after).toHaveLength(before - 1);
    expect(after.filter((d) => d.area === 'Depo Önü').map((d) => d.month)).toEqual(['2020-01']);
  });
});

describe('izin ve nöbet', () => {
  it('izin onaylanınca öğretmenin o günkü nöbeti düşer, onay bildiriminde yazar', async () => {
    const mineBefore = (await teacher.get(path('me/today'))).json() as { week: { date: string; duties: unknown[] }[] };
    const dayBefore = mineBefore.week.find((w) => w.date === leaveDay);
    if (dayBefore) expect(dayBefore.duties).toHaveLength(1);

    const r = await teacher.post(path('me/leaves'), { startDate: leaveDay, endDate: leaveDay });
    expectStatus(r, 201);
    expect(r.json().approvalStatus).toBe('pending');
    expectStatus(await owner.post(path(`leaves/${r.json().id}/approve`), {}), 200);

    const inbox = (await teacher.get(path('inbox'))).json() as { items: { kind: string; body: string }[] };
    const n = inbox.items.find((i) => i.kind === 'leave-reviewed')!;
    expect(n.body).toContain('Şu nöbetiniz düştü');
    expect(n.body).toContain('1. Kat');
    // Bilgi onay bildiriminde yazar; ayrı bildirim gitmez
    expect(inbox.items.filter((i) => i.kind === 'duty-dropped')).toHaveLength(0);

    const mine = (await teacher.get(path('me/today'))).json() as { week: { date: string; duties: unknown[] }[] };
    const day = mine.week.find((w) => w.date === leaveDay);
    if (day) expect(day.duties).toHaveLength(0);
  });

  it('panoda yer adı kalır, öğretmenin izinli günü işaretlenir (öğretmen kimliği gönderilmez)', async () => {
    const token = (await owner.post(path('preview-token'), {})).json().token as string;
    const res = await t.app.inject({ method: 'GET', url: '/api/display/state', headers: { authorization: `Bearer ${token}` } });
    expectStatus(res, 200);
    const s = res.json() as { duties: { area: string; teacherName: string; leaveDates?: string[]; teacherId?: string }[]; leaves: { teacherId?: string }[] };
    const ayse = s.duties.find((d) => d.teacherName === 'Ayşe Deneme')!;
    expect(ayse.area).toBe('1. Kat');
    // Pano bir haftalık izinleri görür; izin günü bir haftadan uzaksa işaret de yoktur
    const inWeek = leaveDay <= iso(new Date(Date.now() + 7 * 86_400_000));
    if (inWeek) expect(ayse.leaveDates).toEqual([leaveDay]);
    expect(s.duties.find((d) => d.teacherName === 'Can Örnek')!.leaveDates).toBeUndefined();
    expect(s.duties.some((d) => 'teacherId' in d)).toBe(false);
    expect(s.leaves.some((l) => 'teacherId' in l)).toBe(false);
  });

  it('yöneticinin girdiği izinde öğretmene ayrı "nöbetiniz düştü" bildirimi gider', async () => {
    // Bir sonraki hafta yılbaşına denk gelirse nöbet yoktur; bir hafta daha ileri alınır
    const week = (n: number) => iso(new Date(Date.parse(`${leaveDay}T12:00:00Z`) + n * 7 * 86_400_000));
    const next = week(1).endsWith('-01-01') ? week(2) : week(1);
    expectStatus(await owner.post(path('leaves'), { teacherId: T['Ayşe Deneme'], startDate: next, endDate: next }), 201);
    const inbox = (await teacher.get(path('inbox'))).json() as { items: { kind: string; title: string; body: string }[] };
    const n = inbox.items.find((i) => i.kind === 'duty-dropped');
    // Sonraki haftanın aynı günü bir sonraki aya ve listesi olmayan aya düşmediyse nöbet vardır
    if (next.slice(0, 7) <= shiftMonth(thisMonth, 1)) {
      expect(n?.title).toBe('Nöbetiniz düştü');
      expect(n?.body).toContain('İzniniz nedeniyle şu nöbetiniz düştü');
      expect(n?.body).toContain('1. Kat');
    }
  });
});
