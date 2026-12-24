import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { businesses } from '../src/db/schema.ts';
import { sentPushes } from '../src/lib/push.ts';
import { runReceiptRetention } from '../src/routes/internship/receipts.ts';
import { client, createTestApp, expectStatus, login, multipartBody, PNG_1PX, SUPER, type TestCtx } from './helpers.ts';

/* İşletmelerde mesleki eğitim: işletmeler, aylık devam çizelgesi, koordinatör müdür yardımcısına bildirim */

let t: TestCtx;
let owner: ReturnType<typeof client>;
let base: string;
let coord: ReturnType<typeof client>;
let other: ReturnType<typeof client>;
let vp: ReturnType<typeof client>;
let vpId: string;
let coordTeacherId: string;
let classId: string;
const ids: Record<string, string> = {};
const biz: Record<string, string> = {};
const VP_TOKEN = 'ExponentPushToken[mudur-yardimcisi]';
/** Koordinatörün gönderilmemiş devamsızlıklarını müdür yardımcısına gönder; gönderilen sayı */
const sendAll = async (c = coord, note?: string) => {
  const pending = (await c.get(`${base}/internship/pending`)).json() as { id: string }[];
  if (pending.length) expectStatus(await c.post(`${base}/internship/send`, { ids: pending.map((x) => x.id), note }), 200);
  return pending.length;
};

beforeAll(async () => {
  t = await createTestApp({ PUSH_URL: 'memory' });
  const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Meslek Lisesi', slug: 'meslek-lisesi', ownerEmail: 'mudur@meslek.test', ownerName: 'Müdür', ownerPassword: 'MudurSifre42-Kx7vq' });
  expectStatus(res, 201);
  base = `/api/schools/${res.json().id}`;
  owner = client(t.app, (await login(t.app, 'mudur@meslek.test', 'MudurSifre42-Kx7vq')).token);

  const mk = async (email: string, name: string, extra: Record<string, unknown>) => {
    expectStatus(await owner.post(`${base}/members`, { email, fullName: name, password: 'GizliSifre42-Kx7vq', role: 'editor', permissions: [], ...extra }), 201);
    return client(t.app, (await login(t.app, email, 'GizliSifre42-Kx7vq')).token);
  };
  coordTeacherId = (await owner.post(`${base}/teachers`, { fullName: 'Koordinatör Öğretmen' })).json().id;
  const otherTeacher = (await owner.post(`${base}/teachers`, { fullName: 'Başka Öğretmen' })).json().id;
  coord = await mk('koord@meslek.test', 'Koordinatör Öğretmen', { teacherId: coordTeacherId });
  other = await mk('baska@meslek.test', 'Başka Öğretmen', { teacherId: otherTeacher });
  expectStatus(await owner.post(`${base}/members`, { email: 'mdy@meslek.test', fullName: 'Müdür Yardımcısı', password: 'GizliSifre42-Kx7vq', role: 'admin', permissions: [] }), 201);
  vp = client(t.app, (await login(t.app, 'mdy@meslek.test', 'GizliSifre42-Kx7vq')).token);
  vpId = (await vp.get('/api/me')).json().user?.id ?? (await vp.get('/api/me')).json().id;
  expectStatus(await vp.post('/api/me/push-tokens', { token: VP_TOKEN, platform: 'android' }), 204);

  expectStatus(
    await owner.post(`${base}/students/import`, {
      rows: [
        { schoolNo: '112', fullName: 'Arda Kaya', className: '12-A', birthDate: '2008-03-14' },
        { schoolNo: '118', fullName: 'Elif Demir', className: '12-A', birthDate: '2008-11-02' },
        { schoolNo: '121', fullName: 'Burak Şahin', className: '12-A', birthDate: '2008-05-20' },
      ],
    }),
    200,
  );
  const list = (await owner.get(`${base}/students`)).json() as { id: string; fullName: string; classGroupId: string }[];
  for (const s of list) ids[s.fullName] = s.id;
  classId = list[0]!.classGroupId;
  // 12-A pazartesi ve salı okulda; e-Okul programında işletme günleri "İşletmelerde Mesleki Eğitim" dersiyle dolu
  for (const weekday of [1, 2, 3])
    for (let periodNo = 1; periodNo <= 6; periodNo++) {
      const subject = weekday === 3 ? 'İşletmelerde Mesleki Eğitim' : 'Mesleki Gelişim';
      expectStatus(await owner.put(`${base}/timetable/cell`, { weekday, periodNo, classGroupId: classId, teacherId: null, subject }), 200);
    }
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('işletmelerde mesleki eğitim', () => {
  it('modül kapalıyken erişilemez; açılınca menüde görünür', async () => {
    expect((await owner.get(`${base}/internship/sheet`)).statusCode).toBe(403);
    expect((await owner.get(`${base}/internship/access`)).json().enabled).toBe(false);
    expectStatus(await owner.patch(base, { settings: { internshipEnabled: true, internshipManagerUserId: vpId } }), 200);
    expect((await owner.get(`${base}/internship/access`)).json()).toMatchObject({ enabled: true, all: true, manage: true });
    // Koordinatör öğretmen meslek öğretmeni olmalı ve yönetim tarafından işaretlenmeli
    expectStatus(await owner.put(`${base}/internship/teachers/${coordTeacherId}/branch`, { newBranch: 'Mobilya ve İç Mekân Tasarımı' }), 200);
    expect((await coord.get(`${base}/internship/access`)).json()).toMatchObject({ enabled: true, teacher: false, coordinator: false });
    expectStatus(await vp.put(`${base}/internship/coordinators`, { teacherIds: [coordTeacherId] }), 200);
    expect((await coord.get(`${base}/internship/access`)).json()).toMatchObject({ teacher: true, coordinator: true });
  });

  it('işletmeler ve öğrenci ataması (idare); koordinatör yalnızca kendi işletmesini görür', async () => {
    const a = await owner.post(`${base}/internship/businesses`, { name: 'Usta Mobilya', coordinatorTeacherId: coordTeacherId });
    expectStatus(a, 200);
    biz.usta = a.json().id;
    biz.kent = (await owner.post(`${base}/internship/businesses`, { name: 'Kent Dekorasyon' })).json().id;
    expectStatus(await owner.put(`${base}/internship/businesses/${biz.usta}/students`, { studentIds: [ids['Arda Kaya'], ids['Elif Demir']] }), 200);
    expectStatus(await owner.put(`${base}/internship/businesses/${biz.kent}/students`, { studentIds: [ids['Burak Şahin']] }), 200);

    expect((await coord.get(`${base}/internship/access`)).json()).toMatchObject({ coordinator: true, all: false });
    const mine = (await coord.get(`${base}/internship/businesses`)).json();
    expect(mine.map((b: { name: string; students: number }) => [b.name, b.students])).toEqual([['Usta Mobilya', 2]]);
    expect((await other.get(`${base}/internship/sheet`)).statusCode).toBe(403);
  });

  it('çizelge: okul günleri O, hafta sonu, arife ve bayram T, işaretsiz işletme günleri ? (kontrol edilmedi)', async () => {
    const sheet = (await owner.get(`${base}/internship/sheet?month=2026-10`)).json();
    expect(sheet.days).toHaveLength(31);
    expect(sheet.students.map((s: { fullName: string }) => s.fullName)).toEqual(['Arda Kaya', 'Elif Demir', 'Burak Şahin']);
    const arda = sheet.students[0];
    expect(arda.cells[0]).toEqual(['?', '?']); // 1 Ekim Perşembe: kendiliğinden işletmede sayılmaz
    expect(arda.cells[2]).toEqual(['W', 'W']);
    expect(arda.cells[4]).toEqual(['O', 'O']); // 5 Ekim Pazartesi
    expect(arda.cells[6]).toEqual(['?', '?']); // 7 Ekim Çarşamba: programda yalnızca işletme dersi
    expect(arda.cells[27]).toEqual(['?', 'TA']); // 28 Ekim arife
    expect(arda.totals).toMatchObject({ business: 0 });
    expect(arda.totals.unchecked).toBeGreaterThan(0);
    expect(arda.cells[28]).toEqual(['TA', 'TA']); // 29 Ekim
    // Koordinatör yalnızca kendi işletmesindeki öğrencileri görür
    // 30 günlük ay
    expect((await owner.get(`${base}/internship/sheet?month=2026-11`)).json().days).toHaveLength(30);
    expectStatus(await coord.get(`${base}/internship/day?date=2026-11-30`), 200);
    const mine = (await coord.get(`${base}/internship/sheet?month=2026-10`)).json();
    expect(mine.students.map((s: { fullName: string }) => s.fullName)).toEqual(['Arda Kaya', 'Elif Demir']);
  });

  it('D ve R kaydedilir, toplamlara özürsüz / özürlü geçer; koordinatör "Gönder" deyince müdür yardımcısına bildirilir', async () => {
    const r = await coord.post(`${base}/internship/marks`, {
      date: '2026-10-08',
      items: [
        { studentId: ids['Arda Kaya'], half: 'am', code: 'D' },
        { studentId: ids['Arda Kaya'], half: 'pm', code: 'D' },
        { studentId: ids['Elif Demir'], half: 'pm', code: 'R' },
        // Yanlışlıkla girilip silinen işaret gönderilmez
        { studentId: ids['Elif Demir'], half: 'am', code: 'H' },
      ],
    });
    expectStatus(r, 200);
    expect(r.json()).toMatchObject({ changed: 4, pending: 4 });
    expectStatus(await coord.post(`${base}/internship/marks`, { date: '2026-10-08', items: [{ studentId: ids['Elif Demir'], half: 'am', code: '-' }] }), 200);
    // Gönder denmeden müdür yardımcısına hiçbir şey gitmez; çizelgede gönderilmemiş olarak görünür
    await new Promise((res) => setTimeout(res, 50));
    expect(sentPushes.filter((p) => p.to.includes(VP_TOKEN))).toHaveLength(0);
    const before = (await coord.get(`${base}/internship/sheet?month=2026-10`)).json();
    expect(before.students[0].unsent).toEqual(['2026-10-08|am', '2026-10-08|pm']);
    const pending = (await coord.get(`${base}/internship/pending`)).json();
    expect(pending).toHaveLength(3);
    // Başka koordinatör bu öğrencileri gönderemez
    expect((await other.post(`${base}/internship/send`, { ids: pending.map((x: { id: string }) => x.id) })).statusCode).toBe(403);
    expect(await sendAll(coord, 'Veli ile görüşüldü')).toBe(3);
    expect(await sendAll()).toBe(0);
    expect((await coord.get(`${base}/internship/sheet?month=2026-10`)).json().students[0].unsent).toEqual([]);
    await vi.waitFor(() => expect(sentPushes.filter((p) => p.to.includes(VP_TOKEN))).toHaveLength(1));
    const push = sentPushes.find((p) => p.to.includes(VP_TOKEN))!.message;
    expect(push.title).toBe('İşletmede devamsızlık ve rapor/izin');
    // Kilit ekranında ad ve rapor bilgisi yazmaz; ayrıntı uygulamanın bildirim kutusunda
    expect(push.body).toBe('2 öğrenci için devamsızlık ve rapor/izin bildirildi. Ayrıntı uygulamada.');
    const inbox = JSON.stringify((await vp.get(`${base}/inbox`)).json());
    expect(inbox).not.toContain('hasta sevkli');
    expect(inbox).toContain('Arda Kaya (12-A): 8 Ekim tam gün devamsız (özürsüz)');
    expect(inbox).toContain('Elif Demir (12-A): 8 Ekim öğleden sonra raporlu (özürlü)');
    expect(inbox).toContain('Not: Veli ile görüşüldü');

    const sheet = (await owner.get(`${base}/internship/sheet?month=2026-10`)).json();
    expect(sheet.students[0].cells[7]).toEqual(['D', 'D']);
    expect(sheet.students[0].totals).toMatchObject({ unexcused: 1, excused: 0 });
    expect(sheet.students[1].totals).toMatchObject({ unexcused: 0, excused: 0.5 });

    // Aynı işaret yeniden kaydedilince bildirim tekrarlanmaz
    expect((await coord.post(`${base}/internship/marks`, { date: '2026-10-08', items: [{ studentId: ids['Arda Kaya'], half: 'am', code: 'D' }] })).json().changed).toBe(0);
  });

  it('koordinatör başka işletmenin öğrencisini işaretleyemez; okul günü ve tatil işaretlenemez', async () => {
    expect((await coord.post(`${base}/internship/marks`, { date: '2026-10-08', items: [{ studentId: ids['Burak Şahin'], half: 'am', code: 'D' }] })).statusCode).toBe(403);
    expect((await coord.post(`${base}/internship/marks`, { date: '2026-10-05', items: [{ studentId: ids['Arda Kaya'], half: 'am', code: 'D' }] })).statusCode).toBe(400);
    expect((await coord.post(`${base}/internship/marks`, { date: '2026-10-28', items: [{ studentId: ids['Arda Kaya'], half: 'pm', code: 'D' }] })).statusCode).toBe(400);
  });

  it('K işletmedeki bütün öğrencilere, T bütün öğrencilere uygulanır ve aynı kapsamdan kalkar', async () => {
    expectStatus(await coord.post(`${base}/internship/marks`, { date: '2026-10-16', items: [{ studentId: ids['Arda Kaya'], half: 'am', code: 'K' }] }), 200);
    let s = (await owner.get(`${base}/internship/sheet?month=2026-10`)).json().students;
    expect(s.map((x: { cells: string[][] }) => x.cells[15]![0])).toEqual(['K', 'K', '?']);

    expectStatus(await coord.post(`${base}/internship/marks`, { date: '2026-10-22', items: [{ studentId: ids['Elif Demir'], half: 'pm', code: 'T' }] }), 200);
    s = (await owner.get(`${base}/internship/sheet?month=2026-10`)).json().students;
    expect(s.map((x: { cells: string[][] }) => x.cells[21]![1])).toEqual(['T', 'T', 'T']);

    expectStatus(await owner.post(`${base}/internship/marks`, { date: '2026-10-22', items: [{ studentId: ids['Burak Şahin'], half: 'pm', code: '-' }] }), 200);
    expectStatus(await coord.post(`${base}/internship/marks`, { date: '2026-10-16', items: [{ studentId: ids['Elif Demir'], half: 'am', code: '-' }] }), 200);
    s = (await owner.get(`${base}/internship/sheet?month=2026-10`)).json().students;
    expect(s.map((x: { cells: string[][] }) => x.cells[21]![1])).toEqual(['?', '?', '?']);
    expect(s.map((x: { cells: string[][] }) => x.cells[15]![0])).toEqual(['?', '?', '?']);
  });

  it('İşletmede (X) elle konur ve silinir; toplu doldurma yalnızca işaretsiz günleri X yapar', async () => {
    expectStatus(await coord.post(`${base}/internship/marks`, { date: '2026-10-09', items: [{ studentId: ids['Arda Kaya'], half: 'am', code: 'X' }] }), 200);
    let arda = (await coord.get(`${base}/internship/sheet?month=2026-10`)).json().students[0];
    expect(arda.cells[8]).toEqual(['X', '?']);
    expectStatus(await coord.post(`${base}/internship/marks`, { date: '2026-10-09', items: [{ studentId: ids['Arda Kaya'], half: 'am', code: '-' }] }), 200);
    arda = (await coord.get(`${base}/internship/sheet?month=2026-10`)).json().students[0];
    expect(arda.cells[8]).toEqual(['?', '?']);
    // 7–9 Ekim, yalnız koordinatörün işletmesi: D (8 Ekim) olduğu gibi kalır
    const r = await coord.post(`${base}/internship/marks/fill`, { from: '2026-10-07', until: '2026-10-09', businessId: biz.usta });
    expectStatus(r, 200);
    const s = (await coord.get(`${base}/internship/sheet?month=2026-10`)).json().students;
    expect(s[0].cells.slice(6, 9)).toEqual([['X', 'X'], ['D', 'D'], ['X', 'X']]);
    expect(s[1].cells[7]).toEqual(['X', 'R']); // silinen sabah işaretsizdi, R olduğu gibi kaldı
    expect(s[0].totals.business).toBe(2);
    // Başka işletmenin öğrencisine dokunulmaz
    const burak = (await owner.get(`${base}/internship/sheet?month=2026-10`)).json().students[2];
    expect(burak.cells[6]).toEqual(['?', '?']);
    // İleri tarihe X konmaz
    expect((await coord.post(`${base}/internship/marks`, { date: '2030-01-07', items: [{ studentId: ids['Arda Kaya'], half: 'am', code: 'X' }] })).statusCode).toBe(400);
  });

  it('ziyaret günü (mobil): kendi işletmeleri önce, iki bölüm ayrı', async () => {
    const day = (await vp.get(`${base}/internship/day?date=2026-10-08`)).json();
    expect(day.businesses.map((b: { name: string }) => b.name)).toEqual(['Kent Dekorasyon', 'Usta Mobilya']);
    const mine = (await coord.get(`${base}/internship/day?date=2026-10-08`)).json();
    expect(mine.businesses).toHaveLength(1);
    expect(mine.businesses[0].students[0]).toMatchObject({ fullName: 'Arda Kaya', am: 'D', pm: 'D', editable: true });
  });

  it('ileri tarihli rapor aralığı: okul günleri ve tatiller atlanır; ileri tarihe D girilemez', async () => {
    const r = await coord.post(`${base}/internship/marks`, {
      date: '2027-05-05',
      until: '2027-05-11',
      items: [
        { studentId: ids['Elif Demir'], half: 'am', code: 'R' },
        { studentId: ids['Elif Demir'], half: 'pm', code: 'R' },
      ],
    });
    expectStatus(r, 200);
    // 5–7 Mayıs (Çar–Cum) işletme günü; hafta sonu ve 10–11 Mayıs (Pzt–Sal, okulda) atlanır
    expect(r.json().changed).toBe(6);
    const sheet = (await owner.get(`${base}/internship/sheet?month=2027-05`)).json();
    const elif = sheet.students.find((x: { fullName: string }) => x.fullName === 'Elif Demir');
    expect(elif.cells.slice(4, 11)).toEqual([['R', 'R'], ['R', 'R'], ['R', 'R'], ['W', 'W'], ['W', 'W'], ['O', 'O'], ['O', 'O']]);
    expect(elif.totals.excused).toBe(3);
    expect(await sendAll()).toBe(6);
    const inbox = JSON.stringify((await vp.get(`${base}/inbox`)).json());
    expect(inbox).toContain('Elif Demir (12-A): 5 Mayıs – 7 Mayıs, 3 gün raporlu (özürlü)');
    expect((await coord.post(`${base}/internship/marks`, { date: '2027-05-12', items: [{ studentId: ids['Elif Demir'], half: 'am', code: 'D' }] })).statusCode).toBe(400);
  });

  it('işletme bilgileri: koordinatör kendi işletmesini düzenler, ziyaret ekranında görünür', async () => {
    const info = { contactName: 'Hasan Usta', trainerName: 'Mehmet Kalfa', email: 'usta@mobilya.test', field: 'Mobilya', notes: 'Sabah 08.00 giriş' };
    expectStatus(await coord.patch(`${base}/internship/businesses/${biz.usta}/info`, info), 200);
    expect((await coord.patch(`${base}/internship/businesses/${biz.kent}/info`, { notes: 'x' })).statusCode).toBe(403);
    expect((await coord.patch(`${base}/internship/businesses/${biz.usta}/info`, { email: 'yanlis' })).statusCode).toBe(400);
    const day = (await coord.get(`${base}/internship/day?date=2026-10-08`)).json();
    expect(day.businesses[0]).toMatchObject({ name: 'Usta Mobilya', editable: true, info });
  });

  it('İ ve H özürlü sayılır', async () => {
    expectStatus(
      await coord.post(`${base}/internship/marks`, {
        date: '2026-10-15',
        items: [
          { studentId: ids['Arda Kaya'], half: 'am', code: 'İ' },
          { studentId: ids['Arda Kaya'], half: 'pm', code: 'H' },
        ],
      }),
      200,
    );
    const arda = (await owner.get(`${base}/internship/sheet?month=2026-10`)).json().students[0];
    expect(arda.cells[14]).toEqual(['İ', 'H']);
    expect(arda.totals).toMatchObject({ permitted: 0.5, referred: 0.5 });
    await sendAll();
  });

  it('alanlar branştan: MEB alan adları tanınır, okul açıp kapatabilir; koordinatör adayları branşa göre', async () => {
    const tchs = (await owner.get(`${base}/teachers`)).json() as { id: string; fullName: string }[];
    const mob = tchs.find((x) => x.fullName === 'Başka Öğretmen')!.id;
    // İşletmeye yalnızca işaretli koordinatör atanır: şu an yalnızca Koordinatör Öğretmen
    expect((await owner.get(`${base}/internship/coordinator-candidates`)).json().teachers.map((x: { fullName: string }) => x.fullName)).toEqual(['Koordinatör Öğretmen']);
    expectStatus(await owner.put(`${base}/internship/teachers/${mob}/branch`, { newBranch: 'Mobilya ve İç Mekân Tasarımı' }), 200);
    const math = (await owner.post(`${base}/teachers`, { fullName: 'Matematik Hoca' })).json().id;
    expectStatus(await owner.put(`${base}/internship/teachers/${math}/branch`, { newBranch: 'Matematik' }), 200);
    const areas = (await owner.get(`${base}/internship/areas`)).json();
    const areaNames = areas.areas.map((a: { name: string }) => a.name);
    expect(areaNames).toContain('Mobilya ve İç Mekân Tasarımı');
    expect(areaNames).not.toContain('Matematik');
    expect(areas.unbranched.map((u: { fullName: string }) => u.fullName)).not.toContain('Koordinatör Öğretmen');
    // İşaretlenebilecekler meslek branşlı öğretmenler (matematik öğretmeni yok); Başka Öğretmen işaretlenir
    const pool = (await owner.get(`${base}/internship/coordinators`)).json().teachers as { fullName: string; designated: boolean }[];
    expect(pool.map((x) => x.fullName).sort()).toEqual(['Başka Öğretmen', 'Koordinatör Öğretmen']);
    expectStatus(await owner.put(`${base}/internship/coordinators`, { teacherIds: [coordTeacherId, mob] }), 200);
    const cands = (await owner.get(`${base}/internship/coordinator-candidates`)).json();
    expect(cands.teachers.map((x: { fullName: string }) => x.fullName).sort()).toEqual(['Başka Öğretmen', 'Koordinatör Öğretmen']);
    // Okul matematik branşını meslek alanı yapabilir (ör. yanlış tanınan ad)
    const mathBranch = areas.branches.find((b: { name: string }) => b.name === 'Matematik').id;
    expectStatus(await owner.patch(`${base}/internship/areas/${mathBranch}`, { vocational: true }), 200);
    expect((await owner.get(`${base}/internship/areas`)).json().areas).toHaveLength(areaNames.length + 1);
    expectStatus(await owner.patch(`${base}/internship/areas/${mathBranch}`, { vocational: null }), 200);
    expect((await coord.patch(`${base}/internship/areas/${mathBranch}`, { vocational: true })).statusCode).toBe(403);
  });

  it('telefon: şablona göre denetlenir; dokunulmayan eski yazım başka alanların kaydını engellemez', async () => {
    const url = `${base}/internship/businesses/${biz.kent}`;
    const phoneOf = async () => (await owner.get(`${base}/internship/businesses`)).json().find((b: { id: string }) => b.id === biz.kent).phone;
    expect((await owner.patch(url, { phone: '0312 555 00' })).statusCode).toBe(400);
    expectStatus(await owner.patch(url, { phone: '+90 312 555 00 00' }), 200);
    expect(await phoneOf()).toBe('03125550000');
    expectStatus(await owner.patch(url, { notes: 'Not' }), 200);
    expect(await phoneOf()).toBe('03125550000');
    const old = '0312 555 00 00 / 12';
    await t.database.db.update(businesses).set({ phone: old }).where(eq(businesses.id, biz.kent!));
    expectStatus(await owner.patch(`${url}/info`, { name: 'Kent Dekorasyon', phone: old }), 200);
    expect(await phoneOf()).toBe(old);
    expect((await owner.patch(`${url}/info`, { phone: `${old}3` })).statusCode).toBe(400);
    expectStatus(await owner.patch(url, { phone: null, notes: null }), 200);
    expect(await phoneOf()).toBeNull();
  });

  it('öğretmen işletme ekler (alanı branşından, koordinatörü kendisi); yalnızca kendi işletmelerini görür', async () => {
    const created = await other.post(`${base}/internship/businesses`, { name: 'Ahşap Atölyesi', coordinatorTeacherId: coordTeacherId });
    expectStatus(created, 200);
    const b = created.json();
    const areas = (await owner.get(`${base}/internship/areas`)).json();
    expect(b.areaId).toBe(areas.areas.find((a: { name: string }) => a.name === 'Mobilya ve İç Mekân Tasarımı').id);
    expect(b.coordinatorTeacherId).not.toBe(coordTeacherId);
    // Başka öğretmen yalnızca kendi eklediğini görür; koordinatör öğretmen bunu görmez
    expect((await other.get(`${base}/internship/businesses`)).json().map((x: { name: string }) => x.name)).toEqual(['Ahşap Atölyesi']);
    expect((await coord.get(`${base}/internship/businesses`)).json().map((x: { name: string }) => x.name)).toEqual(['Usta Mobilya']);
    // Öğrenci listesi yalnızca işletme sınıflarından; başka işletmedeki öğrencinin işletme adı gizli
    const st = (await other.get(`${base}/internship/students`)).json();
    expect(st.classes.map((c: { name: string }) => c.name)).toEqual(['12-A']);
    expect(st.students.find((x: { fullName: string }) => x.fullName === 'Arda Kaya').businessId).toBe('other');
    // Başka işletmedeki öğrenciyi alamaz, boştakini alır
    expect((await other.put(`${base}/internship/businesses/${b.id}/students`, { studentIds: [ids['Arda Kaya']] })).statusCode).toBe(403);
    const free = (await owner.post(`${base}/students/import`, { rows: [{ schoolNo: '130', fullName: 'Can Ak', className: '12-A', birthDate: '2008-01-01' }] }));
    expectStatus(free, 200);
    const can = ((await owner.get(`${base}/students`)).json() as { id: string; fullName: string }[]).find((x) => x.fullName === 'Can Ak')!.id;
    expectStatus(await other.put(`${base}/internship/businesses/${b.id}/students`, { studentIds: [can] }), 200);
    // Silme ve koordinatör değiştirme idarede
    expect((await other.del(`${base}/internship/businesses/${b.id}`)).statusCode).toBe(403);
    expect((await other.patch(`${base}/internship/businesses/${b.id}`, { coordinatorTeacherId: coordTeacherId })).statusCode).toBe(403);
  });

  it('öğrenci listesi: işletme dersi olmayan alt sınıflar listelenmez', async () => {
    expectStatus(await owner.post(`${base}/students/import`, { rows: [{ schoolNo: '901', fullName: 'Dokuzuncu Sınıf', className: '9-A', birthDate: '2011-01-01' }] }), 200);
    const st = (await owner.get(`${base}/internship/students`)).json();
    expect(st.students.some((x: { fullName: string }) => x.fullName === 'Dokuzuncu Sınıf')).toBe(false);
    const nine = ((await owner.get(`${base}/students`)).json() as { id: string; fullName: string }[]).find((x) => x.fullName === 'Dokuzuncu Sınıf')!.id;
    expect((await owner.put(`${base}/internship/businesses/${biz.kent}/students`, { studentIds: [ids['Burak Şahin'], nine] })).statusCode).toBe(400);
  });

  it('öğrenci ekle / işletme değiştir: eski ve yeni işletmenin devam çizelgesi tarihe göre bölünür, öğrenci sayfası', async () => {
    // Koordinatör başka işletmedeki öğrenciyi alamaz, başka işletmeye ekleyemez
    expect((await coord.post(`${base}/internship/students/assign`, { studentIds: [ids['Burak Şahin']], businessId: biz.usta })).statusCode).toBe(403);
    expect((await coord.post(`${base}/internship/students/assign`, { studentIds: [ids['Elif Demir']], businessId: biz.kent })).statusCode).toBe(403);
    // Öğrenciler sekmesi: koordinatör kendi işletmesindekileri, özürsüz devamsızlıkla görür
    const interns = (await coord.get(`${base}/internship/interns`)).json();
    expect(interns.canAdd).toBe(true);
    expect(interns.students.map((x: { fullName: string }) => x.fullName).sort()).toEqual(['Arda Kaya', 'Elif Demir']);
    // İdare Elif'i 15 Ekim'den itibaren Kent Dekorasyon'a taşır
    expectStatus(await owner.post(`${base}/internship/students/assign`, { studentIds: [ids['Elif Demir']], businessId: biz.kent, from: '2026-10-15' }), 200);
    const forms = (await owner.get(`${base}/internship/forms?type=attendance&month=2026-10`)).json();
    const count = Object.fromEntries(forms.items.map((b: { name: string; students: number }) => [b.name, b.students]));
    expect(count['Usta Mobilya']).toBe(2); // Arda + Elif (14 Ekim'e kadar)
    expect(count['Kent Dekorasyon']).toBe(2); // Burak + Elif (15 Ekim'den)
    const pdf = await owner.get(`${base}/internship/forms.pdf?type=attendance&month=2026-10`);
    expectStatus(pdf, 200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    // Öğrenci sayfası: idare iki dönemi de görür; 8 Ekim D eski işletmede kalır
    const rec = (await owner.get(`${base}/internship/students/${ids['Elif Demir']}/record`)).json();
    expect(rec.periods.map((p: { businessName: string; startDate: string | null; endDate: string | null; current: boolean }) => [p.businessName, p.startDate, p.endDate, p.current])).toEqual([
      ['Usta Mobilya', null, '2026-10-14', false],
      ['Kent Dekorasyon', '2026-10-15', null, true],
    ]);
    expect(rec.business.name).toBe('Kent Dekorasyon');
    expect(rec.events.find((e: { date: string; half: string }) => e.date === '2026-10-08' && e.half === 'pm')).toMatchObject({ code: 'R', businessId: biz.usta });
    // Eski koordinatör yalnızca kendi dönemini görür, şu anki işletme bilgisini görmez
    const old = (await coord.get(`${base}/internship/students/${ids['Elif Demir']}/record`)).json();
    expect(old.periods.map((p: { businessName: string }) => p.businessName)).toEqual(['Usta Mobilya']);
    expect(old.business).toBeNull();
    expect((await other.get(`${base}/internship/students/${ids['Elif Demir']}/record`)).statusCode).toBe(403);
    // Aynı gün geri alma: yanlış atama düzeltilir, dönem silinir
    expectStatus(await owner.post(`${base}/internship/students/assign`, { studentIds: [ids['Elif Demir']], businessId: biz.usta, from: '2026-10-15' }), 200);
    const back = (await owner.get(`${base}/internship/students/${ids['Elif Demir']}/record`)).json();
    expect(back.periods.map((p: { businessName: string; endDate: string | null }) => [p.businessName, p.endDate])).toEqual([
      ['Usta Mobilya', '2026-10-14'],
      ['Usta Mobilya', null],
    ]);
  });

  it('işletmeden çıkarma nedenle kaydedilir, yerleştirilmeyi bekleyenlere düşer, bildirim gider; idare yeniden yerleştirir', async () => {
    expectStatus(await owner.post(`${base}/internship/students/assign`, { studentIds: [ids['Burak Şahin']], businessId: null, from: '2026-11-02', reason: 'closed' }), 200);
    const waiting = (await owner.get(`${base}/internship/unplaced`)).json() as { id: string; lastBusinessName: string; endDate: string; endReason: string }[];
    expect(waiting.find((w) => w.id === ids['Burak Şahin'])).toMatchObject({ lastBusinessName: 'Kent Dekorasyon', endDate: '2026-11-01', endReason: 'closed' });
    // Kent Dekorasyon'un alanı yok: koordinatör öğretmen başka alanın bekleyen öğrencisini görmez
    expect(((await coord.get(`${base}/internship/unplaced`)).json() as { id: string }[]).some((w) => w.id === ids['Burak Şahin'])).toBe(false);
    // Koordinatör müdür yardımcısına bildirim
    const items = ((await vp.get(`${base}/inbox`)).json() as { items: { title: string; body: string }[] }).items;
    expect(items.some((x) => x.title === 'Öğrenci işletmeden çıkarıldı' && x.body.includes('Neden: İşletme kapandı'))).toBe(true);
    // Öğrenci sayfasında dönemin nedeni görünür; idare yeniden yerleştirir
    const rec = (await owner.get(`${base}/internship/students/${ids['Burak Şahin']}/record`)).json();
    expect(rec.periods.find((p: { endDate: string | null }) => p.endDate === '2026-11-01')).toMatchObject({ endReason: 'closed' });
    expectStatus(await owner.post(`${base}/internship/students/assign`, { studentIds: [ids['Burak Şahin']], businessId: biz.kent, from: '2026-11-02' }), 200);
    expect(((await owner.get(`${base}/internship/unplaced`)).json() as { id: string }[]).some((w) => w.id === ids['Burak Şahin'])).toBe(false);
  });

  it('meslek öğretmeni de işaretlenmeden modülü görmez; /api/me ünvanı kadrodan verir', async () => {
    const titles = (await owner.get(`${base}/teacher-titles`)).json() as { id: string; name: string }[];
    const title = titles.find((x) => /Uzman/.test(x.name)) ?? titles[0];
    const tid = (await owner.post(`${base}/teachers`, { fullName: 'Kültür Öğretmeni', ...(title ? { titleId: title.id } : {}) })).json().id as string;
    const user = await (async () => {
      expectStatus(await owner.post(`${base}/members`, { email: 'kultur@meslek.test', fullName: 'Kültür Öğretmeni', password: 'GizliSifre42-Kx7vq', role: 'editor', permissions: [], teacherId: tid }), 201);
      return client(t.app, (await login(t.app, 'kultur@meslek.test', 'GizliSifre42-Kx7vq')).token);
    })();
    expectStatus(await owner.put(`${base}/internship/teachers/${tid}/branch`, { newBranch: 'Tarih' }), 200);
    expect((await user.get(`${base}/internship/access`)).json().teacher).toBe(false);
    let school = (await user.get('/api/me')).json().schools[0];
    expect(school.vocational).toBe(false);
    if (title) expect(school.teacherTitle).toBe(title.name);
    expectStatus(await owner.put(`${base}/internship/teachers/${tid}/branch`, { newBranch: 'Elektrik-Elektronik Teknolojisi' }), 200);
    expect((await user.get(`${base}/internship/access`)).json().teacher).toBe(false);
    school = (await user.get('/api/me')).json().schools[0];
    expect(school.vocational).toBe(true);
  });
});

describe('mesleki eğitim yetkileri: yönetim, işaretli koordinatör, alan şefi', () => {
  let admin2: ReturnType<typeof client>;
  let admin2Id: string;
  let admin2MemberId: string;
  beforeAll(async () => {
    const r = await owner.post(`${base}/members`, { email: 'mdy2@meslek.test', fullName: 'İkinci Müdür Yardımcısı', password: 'GizliSifre42-Kx7vq', role: 'admin', permissions: [] });
    expectStatus(r, 201);
    admin2MemberId = r.json().id;
    admin2 = client(t.app, (await login(t.app, 'mdy2@meslek.test', 'GizliSifre42-Kx7vq')).token);
    const me = (await admin2.get('/api/me')).json();
    admin2Id = me.user?.id ?? me.id;
  });

  it('diğer müdür yardımcısı göremez, yönetemez, koordinatör müdür yardımcısını değiştiremez', async () => {
    expect((await admin2.get(`${base}/internship/access`)).json()).toMatchObject({ enabled: true, all: false, manage: false, canPickManager: false });
    expect((await admin2.get(`${base}/internship/businesses`)).statusCode).toBe(403);
    expect((await admin2.get(`${base}/internship/coordinators`)).statusCode).toBe(403);
    expect((await admin2.patch(base, { settings: { internshipManagerUserId: admin2Id } })).statusCode).toBe(403);
    // Başka ayarları değiştirebilir
    expectStatus(await admin2.patch(base, { settings: { tickerSpeed: 95 } }), 200);
  });

  it('"Mesleki eğitimi yönetir" yetkisi verilen müdür yardımcısı yönetir ve koordinatör müdür yardımcısını seçer', async () => {
    expectStatus(await owner.patch(`${base}/members/${admin2MemberId}`, { permissions: ['internship.manage'] }), 200);
    expect((await admin2.get(`${base}/internship/access`)).json()).toMatchObject({ all: true, manage: true, canPickManager: true });
    expect(((await admin2.get(`${base}/internship/businesses`)).json() as unknown[]).length).toBeGreaterThan(0);
    // Seçilebilenler müdür yardımcıları ve yetkisi olanlar; öğretmen seçilemez
    const cands = (await admin2.get(`${base}/internship/manager-candidates`)).json() as { fullName: string }[];
    expect(cands.map((c) => c.fullName)).toEqual(expect.arrayContaining(['Müdür Yardımcısı', 'İkinci Müdür Yardımcısı']));
    expect(cands.some((c) => c.fullName === 'Koordinatör Öğretmen')).toBe(false);
    const coordUser = (await coord.get('/api/me')).json();
    expect((await admin2.patch(base, { settings: { internshipManagerUserId: coordUser.user?.id ?? coordUser.id } })).statusCode).toBe(400);
    expectStatus(await admin2.patch(base, { settings: { internshipManagerUserId: vpId } }), 200);
    expectStatus(await owner.patch(`${base}/members/${admin2MemberId}`, { permissions: [] }), 200);
    expect((await admin2.get(`${base}/internship/businesses`)).statusCode).toBe(403);
  });

  it('kültür dersi öğretmeni koordinatör işaretlenemez ve modülü görmez', async () => {
    const teacherId = (await owner.post(`${base}/teachers`, { fullName: 'Kültür Koordinatör' })).json().id;
    expectStatus(await owner.post(`${base}/members`, { email: 'yeni-koord@meslek.test', fullName: 'Kültür Koordinatör', password: 'GizliSifre42-Kx7vq', role: 'editor', permissions: [], teacherId }), 201);
    const c = client(t.app, (await login(t.app, 'yeni-koord@meslek.test', 'GizliSifre42-Kx7vq')).token);
    expect((await owner.put(`${base}/internship/coordinators`, { teacherIds: [coordTeacherId, teacherId] })).statusCode).toBe(400);
    expect((await c.get(`${base}/internship/access`)).json()).toMatchObject({ teacher: false, coordinator: false, all: false, areaHead: false });
    expect((await c.get(`${base}/internship/businesses`)).statusCode).toBe(403);
    // İşaretlenmemiş öğretmen işletmeye koordinatör atanamaz
    expect((await owner.post(`${base}/internship/businesses`, { name: 'Örnek Atölye', coordinatorTeacherId: teacherId })).statusCode).toBe(400);
  });

  it('alan şefi yalnızca kendi alanının işletmelerini görür, değiştiremez', async () => {
    const titles = (await owner.get(`${base}/teacher-titles`)).json() as { id: string; name: string }[];
    let title = titles.find((x) => /alan şef/i.test(x.name));
    if (!title) title = (await owner.post(`${base}/teacher-titles`, { name: 'Alan Şefi' })).json() as { id: string; name: string };
    const headId = (await owner.post(`${base}/teachers`, { fullName: 'Örnek Alan Şefi', titleId: title!.id })).json().id;
    expectStatus(await owner.put(`${base}/internship/teachers/${headId}/branch`, { newBranch: 'Mobilya ve İç Mekân Tasarımı' }), 200);
    expectStatus(await owner.post(`${base}/members`, { email: 'alan-sefi@meslek.test', fullName: 'Örnek Alan Şefi', password: 'GizliSifre42-Kx7vq', role: 'editor', permissions: [], teacherId: headId }), 201);
    const head = client(t.app, (await login(t.app, 'alan-sefi@meslek.test', 'GizliSifre42-Kx7vq')).token);
    expect((await head.get(`${base}/internship/access`)).json()).toMatchObject({ areaHead: true, all: false, teacher: false });
    const list = (await head.get(`${base}/internship/businesses`)).json() as { name: string; canEdit: boolean }[];
    // Koordinatörü bu alandan olan "Usta Mobilya" görünür; koordinatörsüz ve alansız "Kent Dekorasyon" görünmez
    expect(list.map((x) => x.name)).toContain('Usta Mobilya');
    expect(list.map((x) => x.name)).not.toContain('Kent Dekorasyon');
    expect(list.every((x) => !x.canEdit)).toBe(true);
  });

  it('alan şefi kendisine atanan işletmeyi (koordinatör listesinden çıkarılsa da) kendi işletmesi olarak görür; başka alanın işletmesi görünmez', async () => {
    const teachersList = (await owner.get(`${base}/teachers`)).json() as { id: string; fullName: string }[];
    const headId = teachersList.find((x) => x.fullName.toLocaleLowerCase('tr-TR').includes('alan şef'))!.id;
    const before = ((await owner.get(`${base}/internship/coordinators`)).json().teachers as { id: string; designated: boolean }[]).filter((x) => x.designated).map((x) => x.id);
    expectStatus(await owner.put(`${base}/internship/coordinators`, { teacherIds: [...before, headId] }), 200);
    const own = (await owner.post(`${base}/internship/businesses`, { name: 'Şef Atölyesi', coordinatorTeacherId: headId })).json().id as string;
    // Koordinatör listesinden çıkarıldı; işletme ona atanmış kalır
    expectStatus(await owner.put(`${base}/internship/coordinators`, { teacherIds: before }), 200);
    const head = client(t.app, (await login(t.app, 'alan-sefi@meslek.test', 'GizliSifre42-Kx7vq')).token);
    const list = (await head.get(`${base}/internship/businesses`)).json() as { id: string; name: string; canEdit: boolean }[];
    expect(list.find((x) => x.id === own)).toMatchObject({ canEdit: true, mine: true });
    expect(list.filter((x) => x.id !== own).every((x) => !(x as { mine?: boolean }).mine)).toBe(true);
    // Neden bütün işletmeleri görüyor: alan şefinde yok, müdürde "owner"
    expect((await head.get(`${base}/internship/access`)).json()).toMatchObject({ all: false, why: null });
    expect((await owner.get(`${base}/internship/access`)).json()).toMatchObject({ all: true, why: 'owner' });
    expect(list.filter((x) => x.id !== own).every((x) => !x.canEdit)).toBe(true);
    // Formlar: alan şefi yalnızca kendi işletmesini görür; idare bütün işletmeleri "mine" işaretiyle görür
    const headForms = (await head.get(`${base}/internship/forms?type=attendance&month=2026-11`)).json().items as { id: string; mine: boolean }[];
    expect(headForms.map((x) => x.id)).toEqual([own]);
    expect(headForms[0]!.mine).toBe(true);
    const ownerForms = (await owner.get(`${base}/internship/forms?type=attendance&month=2026-11`)).json().items as { id: string; mine: boolean }[];
    expect(ownerForms.length).toBeGreaterThan(1);
    expect(ownerForms.every((x) => x.mine === false)).toBe(true);
    expectStatus(await owner.del(`${base}/internship/businesses/${own}`), 200);
  });

  it('teknik program: staj tarihleri arasında okul günü yoktur, dışında ders programı geçerlidir', async () => {
    // 12-A pazartesi okulda (5 Ekim). Staj 1-31 Aralık: Aralık pazartesileri işletme günü, Kasım değişmez
    expectStatus(await owner.patch(base, { settings: { internshipTechnical: { classIds: [classId], start: '2026-12-01', end: '2026-12-31' } } }), 200);
    const dec = (await owner.get(`${base}/internship/sheet?month=2026-12`)).json();
    const arda = dec.students.find((s: { fullName: string }) => s.fullName === 'Arda Kaya');
    expect(arda.cells[6]).not.toEqual(['O', 'O']); // 7 Aralık Pazartesi: stajda
    expect(arda.cells[5]).toEqual(['W', 'W']); // hafta sonu yine hafta sonu
    const nov = (await owner.get(`${base}/internship/sheet?month=2026-11`)).json();
    expect(nov.students.find((s: { fullName: string }) => s.fullName === 'Arda Kaya').cells[29]).toEqual(['O', 'O']); // 30 Kasım Pazartesi: okulda
    // Bitiş başlangıçtan önceyse kural uygulanmaz (her şey ders programından)
    expectStatus(await owner.patch(base, { settings: { internshipTechnical: { classIds: [classId], start: '2026-12-31', end: '2026-12-01' } } }), 200);
    const bad = (await owner.get(`${base}/internship/sheet?month=2026-12`)).json();
    expect(bad.students.find((s: { fullName: string }) => s.fullName === 'Arda Kaya').cells[6]).toEqual(['O', 'O']);
    expectStatus(await owner.patch(base, { settings: { internshipTechnical: { classIds: [], start: null, end: null } } }), 200);
  });

  it('mesleki eğitim ayarları: yönetim değiştirir, koordinatör öğretmen değiştiremez; tarih ve sınıf denetlenir', async () => {
    expect((await coord.put(`${base}/internship/settings`, { internshipProgramName: 'Deneme' })).statusCode).toBe(403);
    expectStatus(await vp.put(`${base}/internship/settings`, { internshipProgramName: 'Anadolu Meslek Programı', internshipTechnical: { classIds: [classId], start: '2027-02-01', end: '2027-06-11' } }), 200);
    const got = (await vp.get(`${base}/internship/settings`)).json();
    expect(got.internshipTechnical).toEqual({ classIds: [classId], start: '2027-02-01', end: '2027-06-11' });
    expect(got.internshipManagerUserId).toBe(vpId);
    expect((await vp.put(`${base}/internship/settings`, { internshipTechnical: { classIds: [], start: '2027-06-11', end: '2027-02-01' } })).statusCode).toBe(400);
    expect((await vp.put(`${base}/internship/settings`, { internshipTechnical: { classIds: ['00000000-0000-4000-8000-000000000000'], start: null, end: null } })).statusCode).toBe(400);
    // Koordinatör müdür yardımcısının kendisi (yetki verilmemişse) seçimi değiştiremez
    expect((await vp.put(`${base}/internship/settings`, { internshipManagerUserId: null })).statusCode).toBe(403);
    expectStatus(await owner.put(`${base}/internship/settings`, { internshipTechnical: { classIds: [], start: null, end: null } }), 200);
  });

  it('formlar: kâğıt seçimi, rapor soruları ayarı, koordinatör imzası ve işletme adına imzalayan', async () => {
    const media = (body: Buffer) => [...body.toString('latin1').matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Math.round(Number(m[1])), Math.round(Number(m[2]))]);
    // Kâğıt: A4'e iki form (A4 dikey), tek A4 (yatay), tek A5 (yatay)
    const two = await owner.get(`${base}/internship/forms.pdf?type=attendance&month=2026-10`);
    expectStatus(two, 200);
    expect(media(two.rawPayload)[0]).toEqual([595, 842]);
    const a4 = await owner.get(`${base}/internship/forms.pdf?type=attendance&month=2026-10&paper=a4`);
    expect(media(a4.rawPayload)[0]).toEqual([842, 595]);
    const a5 = await owner.get(`${base}/internship/forms.pdf?type=attendance&month=2026-10&paper=a5`);
    expect(media(a5.rawPayload)[0]).toEqual([595, 421]);
    expect((await owner.get(`${base}/internship/forms.pdf?type=attendance&month=2026-10&paper=a3`)).statusCode).toBe(400);
    // Rapor: varsayılan MEB formu; okul değiştirir, varsayılana döner
    const def = (await owner.get(`${base}/internship/settings`)).json();
    expect(def.reportIsDefault).toBe(true);
    expect(def.internshipCoordinatorSign).toBe(true);
    const sections = def.internshipReport.sections as { title: string; items: { text: string; answer: string }[] }[];
    expect(sections[0]!.items[9]!.answer).toBe('HAYIR');
    expect(sections[1]!.items[2]!.answer).toBe('KONU');
    expect(sections[1]!.items[3]!.answer).toBe('HAYIR');
    expect(sections[2]!.items.map((x) => x.answer)).toEqual(['EVET', 'EVET', 'EVET', 'EVET', '']);
    expect(sections[0]!.items[1]!.text).toContain('planlanmış mı');
    const edited = { ...def.internshipReport, topics: ['Deneme konusu'] };
    expect((await coord.put(`${base}/internship/settings`, { internshipReport: edited })).statusCode).toBe(403);
    expectStatus(await owner.put(`${base}/internship/settings`, { internshipReport: edited, internshipCoordinatorSign: false }), 200);
    const got = (await owner.get(`${base}/internship/settings`)).json();
    expect(got.reportIsDefault).toBe(false);
    expect(got.internshipReport.topics).toEqual(['Deneme konusu']);
    expect(got.internshipCoordinatorSign).toBe(false);
    expect((await owner.get(`${base}/internship/forms?type=report&month=2026-10`)).json().settings).toMatchObject({ coordinatorSign: false, topics: ['Deneme konusu'] });
    for (const q of ['fill=1&topics=auto', 'fill=0', 'topics=0', 'topics=none', 'paper=a4']) expectStatus(await owner.get(`${base}/internship/forms.pdf?type=report&month=2026-10&${q}`), 200);
    expectStatus(await owner.get(`${base}/internship/forms.pdf?type=attendance&month=2026-10`), 200);
    expect((await owner.put(`${base}/internship/settings`, { internshipReport: { sections: [], topics: [] } })).statusCode).toBe(400);
    expectStatus(await owner.put(`${base}/internship/settings`, { internshipReport: null, internshipCoordinatorSign: true }), 200);
    expect((await owner.get(`${base}/internship/settings`)).json().reportIsDefault).toBe(true);
    // İşletme adına imzalayan: koordinatör kendi işletmesinde seçer
    expectStatus(await coord.patch(`${base}/internship/businesses/${biz.usta}/info`, { trainerName: 'Zeynep Kurt', formSigner: 'trainer' }), 200);
    const list = (await owner.get(`${base}/internship/businesses`)).json() as { id: string; formSigner: string }[];
    expect(list.find((b) => b.id === biz.usta)!.formSigner).toBe('trainer');
    expect((await coord.patch(`${base}/internship/businesses/${biz.usta}/info`, { formSigner: 'mudur' })).statusCode).toBe(400);
    // Formlar sayfasında imzalayanın adı görünür; günlük formda da kâğıt seçilir
    const fl = (await owner.get(`${base}/internship/forms?type=attendance&month=2026-10`)).json() as { items: { id: string; signerName: string | null; signerRole: string }[] };
    expect(fl.items.find((b) => b.id === biz.usta)).toMatchObject({ signerName: 'Zeynep KURT', signerRole: 'trainer' });
    expect(media((await owner.get(`${base}/internship/forms.pdf?type=daily&week=2026-10-05&paper=a4`)).rawPayload)[0]).toEqual([595, 842]);
  });
});

describe('dekontlar', () => {
  const upload = async (email: string, studentId: string, month: string, data: Buffer, type = 'image/png') => {
    const token = (await login(t.app, email, 'GizliSifre42-Kx7vq')).token;
    const body = multipartBody('file', 'dekont', data, type);
    return t.app.inject({ method: 'POST', url: `${base}/internship/receipts?studentId=${studentId}&month=${month}`, headers: { ...body.headers, authorization: `Bearer ${token}` }, payload: body.payload });
  };

  it('koordinatör yükler, müdür yardımcısına ad içermeyen bildirim gider; başkası göremez', async () => {
    expectStatus(await owner.patch(base, { settings: { internshipManagerUserId: vpId } }), 200);
    const list = (await coord.get(`${base}/internship/receipts?month=2026-11`)).json();
    expect(list.vp).toBe(false);
    const arda = list.students.find((s: { fullName: string }) => s.fullName === 'Arda Kaya');
    expect(arda.receipt).toBeNull();
    expect(list.students.some((s: { fullName: string }) => s.fullName === 'Burak Şahin')).toBe(false);
    // Başka işletmenin öğrencisi, gelecek ay ve sahte dosya reddedilir
    expect((await upload('koord@meslek.test', ids['Burak Şahin']!, '2026-11', PNG_1PX)).statusCode).toBe(403);
    expect((await upload('koord@meslek.test', arda.id, '2099-01', PNG_1PX)).statusCode).toBe(400);
    expect((await upload('koord@meslek.test', arda.id, '2026-11', Buffer.from('<svg/>'))).statusCode).toBe(400);
    const before = sentPushes.length;
    expectStatus(await upload('koord@meslek.test', arda.id, '2026-11', PNG_1PX), 200);
    await vi.waitFor(() => expect(sentPushes.slice(before).some((p) => p.to.includes(VP_TOKEN))).toBe(true));
    const push = sentPushes.slice(before).find((p) => p.to.includes(VP_TOKEN))!.message;
    expect(push.title).toBe('Dekont yüklendi');
    expect(push.body).not.toContain('Arda');
    const mine = (await coord.get(`${base}/internship/receipts?month=2026-11`)).json().students.find((s: { id: string }) => s.id === arda.id);
    expect(mine.receipt).toMatchObject({ mine: true, pdf: false });
    // Aynı ay ikinci yükleme öncekinin yerine geçer (PDF)
    expectStatus(await upload('koord@meslek.test', arda.id, '2026-11', Buffer.from('%PDF-1.4 deneme'), 'application/pdf'), 200);
    const vpList = (await vp.get(`${base}/internship/receipts?month=2026-11`)).json();
    expect(vpList.vp).toBe(true);
    const r = vpList.students.find((s: { id: string }) => s.id === arda.id).receipt;
    expect(r).toMatchObject({ mine: false, pdf: true, userName: expect.stringContaining('Koordinat') });
    const file = await vp.get(`${base}/internship/receipts/${r.id}/file`);
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toContain('application/pdf');
    expect(file.headers['cache-control']).toContain('no-store');
    // Okul müdürü ve başka öğretmen göremez
    expect((await owner.get(`${base}/internship/receipts?month=2026-11`)).statusCode).toBe(403);
    expect((await other.get(`${base}/internship/receipts/${r.id}/file`)).statusCode).toBe(403);
  });

  it('müdür yardımcısı siler; 30 gün sonra kendiliğinden silinir', async () => {
    const arda = ids['Arda Kaya']!;
    const nov = (await vp.get(`${base}/internship/receipts?month=2026-11`)).json().students.find((s: { id: string }) => s.id === arda).receipt;
    expect((await other.del(`${base}/internship/receipts/${nov.id}`)).statusCode).toBe(403);
    expectStatus(await vp.del(`${base}/internship/receipts/${nov.id}`), 200);
    expect((await vp.get(`${base}/internship/receipts/${nov.id}/file`)).statusCode).toBe(404);
    expectStatus(await upload('koord@meslek.test', arda, '2026-10', PNG_1PX), 200);
    const get = async () => (await coord.get(`${base}/internship/receipts?month=2026-10`)).json().students.find((s: { id: string }) => s.id === arda).receipt;
    expect(await get()).not.toBeNull();
    await runReceiptRetention({ db: t.database.db }, new Date(Date.now() + 31 * 86400_000));
    expect(await get()).toBeNull();
  });
});
