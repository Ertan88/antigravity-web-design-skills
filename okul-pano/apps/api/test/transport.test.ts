import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { client, createTestApp, expectStatus, login, multipartBody, SUPER, type TestCtx } from './helpers.ts';

let t: TestCtx;
let schoolId: string;
let owner: ReturnType<typeof client>;
let ownerToken: string;
const path = (p: string) => `/api/schools/${schoolId}/${p}`;
const ids: Record<string, string> = {};

beforeAll(async () => {
  t = await createTestApp();
  const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', {
    name: 'Develi Lisesi',
    slug: 'develi-lisesi',
    ownerEmail: 'mudur@develi.local',
    ownerName: 'Müdür',
    ownerPassword: 'MudurDV123!-Kx7vq',
  });
  expectStatus(res, 201);
  schoolId = res.json().id;
  ownerToken = (await login(t.app, 'mudur@develi.local', 'MudurDV123!-Kx7vq')).token;
  owner = client(t.app, ownerToken);
  for (const fullName of ['Ayşe Demir', 'Ali Kaya', 'Fatma Aydın', 'Mehmet Öztürk', 'Zeynep Arslan']) {
    const r = await owner.post(path('teachers'), { fullName });
    expectStatus(r, 201);
    ids[fullName] = r.json().id;
  }
  // Pazartesi üç, Salı iki nöbetçi; diğer günler nöbet yok
  for (const [weekday, name, area] of [
    [1, 'Ayşe Demir', 'Bahçe'],
    [1, 'Ali Kaya', 'Kantin'],
    [1, 'Fatma Aydın', '1. Kat'],
    [2, 'Mehmet Öztürk', 'Bahçe'],
    [2, 'Zeynep Arslan', 'Kantin'],
  ] as const) {
    expectStatus(await owner.post(path('duties'), { month: '2026-11', weekday, area, teacherId: ids[name] }), 201);
  }
  // Ali Kaya 9 Kasım'da izinli
  expectStatus(await owner.post(path('leaves'), { teacherId: ids['Ali Kaya'], startDate: '2026-11-09', endDate: '2026-11-09' }), 201);
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
});


async function upload(buf: Buffer) {
  const body = multipartBody('file', 'servis.xlsx', buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return t.app.inject({
    method: 'POST',
    url: path('transport-duties/import/preview'),
    headers: { ...body.headers, authorization: `Bearer ${ownerToken}` },
    payload: body.payload,
  });
}

/** Okulun servis nöbet çizelgesi düzeni: başlık, ay satırı, Nöbet Tarihi | Nöbet Günü | Nöbetçi Öğretmen 1 | 2 */
async function schoolSheet(rows: (string | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Worksheet');
  ws.mergeCells('A1:D1');
  ws.getCell('A1').value = 'ÖĞRETMEN SERVİS NÖBET ÇİZELGESİ';
  ws.mergeCells('A2:D2');
  ws.getCell('A2').value = 'AİT OLDUĞU AY: KASIM';
  ws.getRow(3).values = ['Nöbet Tarihi', 'Nöbet Günü', 'Nöbetçi Öğretmen 1', 'Nöbetçi Öğretmen 2'];
  rows.forEach((r, i) => (ws.getRow(4 + i).values = r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

type Day = { date: string; teachers: { id: string; fullName: string }[] };

describe('taşımalı öğrenci (servis) görevlileri', () => {
  it('okulun çizelgesini okur: büyük harf, Türkçe karakter hatası ve kısaltmalı isimler kadroyla eşleşir', async () => {
    expectStatus(await owner.post(path('teachers'), { fullName: 'Yasemin Emlek Hakverdi' }), 201);
    const buf = await schoolSheet([
      ['02.11.2026', 'PAZARTESİ', 'AYŞE DEMİR', 'ALI KAYA'],
      ['03.11.2026', 'SALI', 'YASEMİN E.HAKVERDİ', 'M. ÖZTÜRK'],
      ['04.11.2026', 'ÇARŞAMBA', 'Hasan Yok', 'Zeynep Arslan'],
      ['31.11.2026', 'PERŞEMBE', 'Fatma Aydın', null],
    ]);
    const res = await upload(buf);
    expectStatus(res, 200);
    const body = res.json();
    expect(body.rows.map((r: { date: string; teachers: { fullName: string }[] }) => `${r.date} ${r.teachers.map((x) => x.fullName).join(', ')}`)).toEqual([
      '2026-11-02 Ayşe Demir, Ali Kaya',
      '2026-11-03 Yasemin Emlek Hakverdi, Mehmet Öztürk',
      '2026-11-04 Zeynep Arslan',
    ]);
    expect(body.issues).toEqual([{ row: 7, message: 'Tarih anlaşılamadı: "31.11.2026"' }]);
    // Kadroda hiç benzeri olmayan isim hata değil: kaydederken kadroya eklenebilir
    expect(body.newTeachers).toEqual(['Hasan Yok']);
    expect(body.rows[2].newTeachers).toEqual([{ name: 'Hasan Yok', position: 0 }]);
    expect(body.totals).toMatchObject({ new: 3, update: 0, unchanged: 0 });

    // Kadroya eklenmesi istenmedi: yalnızca kadrodakiler yazılır
    const saved = await owner.post(path('transport-duties/import'), {
      days: body.rows.map((r: { date: string; teachers: { id: string }[] }) => ({ date: r.date, teacherIds: r.teachers.map((x) => x.id) })),
    });
    expect(saved.json()).toEqual({ days: 3, teachersAdded: 0 });
    const days = (await owner.get(path('transport-duties?month=2026-11'))).json() as Day[];
    expect(days.map((d) => `${d.date}:${d.teachers.length}`)).toEqual(['2026-11-02:2', '2026-11-03:2', '2026-11-04:1']);

    // Aynı dosya tekrar yüklenirse yalnızca kadroya eklenmemiş öğretmenin günü değişiklik olarak kalır
    const again = (await upload(buf)).json();
    expect(again.totals).toMatchObject({ new: 0, update: 1, unchanged: 2 });

    // Bu kez kadroya eklenmesi istenir: öğretmen kadroya girer ve o güne yazılır
    const added = await owner.post(path('transport-duties/import'), {
      days: [{ date: '2026-11-04', teacherIds: again.rows[2].teachers.map((x: { id: string }) => x.id), newTeachers: [{ name: 'Hasan Yok', position: 0 }] }],
    });
    expect(added.json()).toEqual({ days: 1, teachersAdded: 1 });
    const roster = (await owner.get(path('teachers'))).json() as { fullName: string }[];
    expect(roster.filter((x) => x.fullName === 'Hasan Yok')).toHaveLength(1);
    expect((await upload(buf)).json().totals).toMatchObject({ new: 0, update: 0, unchanged: 3 });
  });

  it('dışa aktarma okulun düzenindedir ve geri yüklenince değişiklik çıkmaz; şablon yalnızca hafta içi tarihleri içerir', async () => {
    const res = await owner.get(path('transport-duties/export?month=2026-11'));
    expectStatus(res, 200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.rawPayload as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Servis Nöbet Çizelgesi')!;
    expect(ws.getCell('A1').value).toBe('ÖĞRETMEN SERVİS NÖBET ÇİZELGESİ');
    expect(ws.getCell('A2').value).toBe('AİT OLDUĞU AY: KASIM 2026');
    expect(ws.getRow(3).values).toEqual([undefined, 'Nöbet Tarihi', 'Nöbet Günü', 'Nöbetçi Öğretmen 1', 'Nöbetçi Öğretmen 2']);
    expect(ws.getRow(4).values).toEqual([undefined, '02.11.2026', 'PAZARTESİ', 'Ayşe Demir', 'Ali Kaya']);
    // Kasım 2026: 21 iş günü
    expect(ws.getCell(24, 1).value).toBe('30.11.2026');
    expect(ws.getCell(25, 1).value).toBeFalsy();
    expect((await upload(res.rawPayload)).json().totals).toMatchObject({ new: 0, update: 0, unchanged: 3, skipped: 0 });

    const tpl = await owner.get(path('transport-duties/template?month=2026-11'));
    const twb = new ExcelJS.Workbook();
    await twb.xlsx.load(tpl.rawPayload as unknown as ArrayBuffer);
    expect(twb.getWorksheet('Servis Nöbet Çizelgesi')!.getCell('C4').value).toBeFalsy();
  });

  it('başlıktaki ay esas alınır: eski aydan kalan tarihler o aya taşınır; tatil yazısı hata değil tatildir', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Worksheet');
    ws.getCell('A1').value = 'ÖĞRETMEN SERVİS NÖBET ÇİZELGESİ';
    ws.getCell('A2').value = 'AİT OLDUĞU AY: ARALIK';
    ws.getRow(3).values = ['Nöbet Tarihi', 'Nöbet Günü', 'Nöbetçi Öğretmen 1', 'Nöbetçi Öğretmen 2'];
    ws.getRow(4).values = ['02.11.2026', 'PAZARTESİ', 'Ayşe Demir', 'Ali Kaya'];
    ws.getRow(5).values = ['03.11.2026', 'SALI', 'YARIYIL TATİLİ', null];
    const res = await upload(Buffer.from(await wb.xlsx.writeBuffer()));
    const body = res.json();
    expect(body.month).toMatchObject({ month: '2026-12', titleMonth: '2026-12', datesMonth: '2026-11', conflict: true });
    // Kasım'ın 1. pazartesi / salısı -> Aralık'ın 1. pazartesi / salısı
    expect(body.rows.map((r: { date: string; from: string }) => `${r.date}<${r.from}`)).toEqual(['2026-12-07<2026-11-02']);
    expect(body.holidays).toEqual([{ date: '2026-12-01', name: 'Yarıyıl Tatili' }]);
    expect(body.issues).toEqual([]);
  });

  it('çizelge ayın tamamıdır: dosyada olmayan günler temizlenir, resmî tatilde görevli yazılmaz', async () => {
    // 29 Ekim'de (Cumhuriyet Bayramı) önceden kalmış bir kayıt var
    expectStatus(await owner.put(path('transport-duties/2026-10-29'), { teacherIds: [ids['Ali Kaya']] }), 200);
    // Tatil gününde kayıt olsa da listede görevli gösterilmez
    expect(((await owner.get(path('transport-duties?month=2026-10'))).json() as Day[]).map((d) => d.date)).not.toContain('2026-10-29');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Worksheet');
    ws.getCell('A1').value = 'ÖĞRETMEN SERVİS NÖBET ÇİZELGESİ';
    ws.getCell('A2').value = 'AİT OLDUĞU AY: EKİM';
    ws.getRow(3).values = ['Nöbet Tarihi', 'Nöbet Günü', 'Nöbetçi Öğretmen 1', 'Nöbetçi Öğretmen 2'];
    ws.getRow(4).values = ['28.10.2026', 'ÇARŞAMBA', 'Ayşe Demir', null];
    ws.getRow(5).values = ['30.10.2026', 'CUMA', 'Ali Kaya', null];
    const body = (await upload(Buffer.from(await wb.xlsx.writeBuffer()))).json();
    const oct29 = body.rows.find((r: { date: string }) => r.date === '2026-10-29');
    expect(oct29).toMatchObject({ cleared: true, missing: true, holiday: '29 Ekim Cumhuriyet Bayramı', teachers: [] });

    // Dosyada tatil gününe isim yazılmışsa alınmaz, uyarı verilir
    ws.getRow(6).values = ['29.10.2026', 'PERŞEMBE', 'Ayşe Demir', null];
    const again = (await upload(Buffer.from(await wb.xlsx.writeBuffer()))).json();
    expect(again.rows.find((r: { date: string }) => r.date === '2026-10-29')).toMatchObject({ cleared: true, teachers: [] });
    expect(again.issues).toEqual([{ row: 6, message: '29.10.2026 tatil (29 Ekim Cumhuriyet Bayramı); görevli yazılmadı' }]);

    const saved = await owner.post(path('transport-duties/import'), {
      days: again.rows.map((r: { date: string; teachers: { id: string }[] }) => ({ date: r.date, teacherIds: r.teachers.map((x) => x.id) })),
    });
    expectStatus(saved, 200);
    const days = (await owner.get(path('transport-duties?month=2026-10'))).json() as Day[];
    expect(days.map((d) => d.date)).toEqual(['2026-10-28', '2026-10-30']);
  });

  it('bir ayın tüm servis nöbetleri temizlenir', async () => {
    expectStatus(await owner.put(path('transport-duties/2026-12-07'), { teacherIds: [ids['Ali Kaya']] }), 200);
    expect((await owner.post(path('transport-duties/clear'), { month: '2026-12' })).json()).toEqual({ removed: 1 });
  });

  it('elle düzenleme günü değiştirir, boş liste kaldırır; geçersiz istekler reddedilir', async () => {
    expectStatus(await owner.put(path('transport-duties/2026-11-02'), { teacherIds: [ids['Zeynep Arslan'], ids['Ayşe Demir']] }), 200);
    expectStatus(await owner.put(path('transport-duties/2026-11-04'), { teacherIds: [] }), 200);
    const days = (await owner.get(path('transport-duties?month=2026-11'))).json() as Day[];
    expect(days.find((d) => d.date === '2026-11-02')!.teachers.map((x) => x.fullName)).toEqual(['Zeynep Arslan', 'Ayşe Demir']);
    expect(days.find((d) => d.date === '2026-11-04')).toBeUndefined();

    expect((await owner.put(path('transport-duties/2026-13-45'), { teacherIds: [] })).statusCode).toBe(400);
    expect((await owner.get(path('transport-duties?month=2026-1'))).statusCode).toBe(400);
    expect((await owner.put(path('transport-duties/2026-11-05'), { teacherIds: ['6f1c1f3e-0000-4000-8000-000000000000'] })).statusCode).toBe(400);
  });

  it('nöbet dengesi eğitim yılı toplamını sayar; adil dağıtım boş günleri en az tutandan başlayarak doldurur', async () => {
    type Stat = { fullName: string; month: number; total: number };
    // 2027-28 eğitim yılı: Ayşe eylülde 2 nöbet tuttu; ekimde 5'inde başka biri görevli
    for (const date of ['2027-09-14', '2027-09-15']) expectStatus(await owner.put(path(`transport-duties/${date}`), { teacherIds: [ids['Ayşe Demir']] }), 200);
    expectStatus(await owner.put(path('transport-duties/2027-10-05'), { teacherIds: [ids['Zeynep Arslan']] }), 200);

    const before = (await owner.get(path('transport-duties/stats?month=2027-10'))).json();
    expect(before.from).toBe('2027-09-01');
    expect(before.teachers.map((x: Stat) => `${x.fullName} ${x.month}/${x.total}`)).toEqual(['Zeynep Arslan 1/1', 'Ayşe Demir 0/2']);

    const pool = [ids['Ayşe Demir'], ids['Ali Kaya'], ids['Fatma Aydın']];
    const res = await owner.post(path('transport-duties/auto-fill'), { month: '2027-10', perDay: 1, teacherIds: pool });
    expectStatus(res, 200);
    // Ekim 2027: 21 iş günü, 29 Ekim tatil, 5 Ekim dolu -> 19 gün
    expect(res.json()).toEqual({ days: 19, assignments: 19 });

    const after = (await owner.get(path('transport-duties/stats?month=2027-10'))).json();
    const total = Object.fromEntries(after.teachers.map((x: Stat) => [x.fullName, x.total]));
    expect(total).toEqual({ 'Ayşe Demir': 7, 'Ali Kaya': 7, 'Fatma Aydın': 7, 'Zeynep Arslan': 1 });

    const days = (await owner.get(path('transport-duties?month=2027-10'))).json() as Day[];
    expect(days.find((d) => d.date === '2027-10-29')).toBeUndefined();
    expect(days.find((d) => d.date === '2027-10-05')!.teachers.map((x) => x.fullName)).toEqual(['Zeynep Arslan']);
    // Önce hiç nöbet tutmamış olanlar: ilk iki iş günü Ayşe'ye gitmez
    expect(days.slice(0, 2).flatMap((d) => d.teachers.map((x) => x.fullName))).not.toContain('Ayşe Demir');

    // Dolu ay tekrar dağıtılırsa değişiklik olmaz; yetersiz havuz reddedilir
    expect((await owner.post(path('transport-duties/auto-fill'), { month: '2027-10', perDay: 1, teacherIds: pool })).json()).toEqual({ days: 0, assignments: 0 });
    expectStatus(await owner.post(path('transport-duties/auto-fill'), { month: '2027-11', perDay: 2, teacherIds: [ids['Ali Kaya']] }), 400);
  });

  it('derslerden önceki mesleki çalışma günlerine görev yazılmaz (dersler 14 Eylül 2026)', async () => {
    const pool = [ids['Ayşe Demir'], ids['Ali Kaya']];
    const res = await owner.post(path('transport-duties/auto-fill'), { month: '2026-09', perDay: 1, teacherIds: pool });
    expectStatus(res, 200);
    // Eylül 2026: 14–30 Eylül arası 13 iş günü
    expect(res.json()).toMatchObject({ days: 13 });
    const days = (await owner.get(path('transport-duties?month=2026-09'))).json() as Day[];
    expect(days.filter((d) => d.teachers.length).every((d) => d.date >= '2026-09-14')).toBe(true);
  });
});

describe('servis nöbeti ve izin', () => {
  type Day = { date: string; teachers: { id: string; fullName: string }[] };
  const day = async (date: string) => ((await owner.get(path(`transport-duties?month=${date.slice(0, 7)}`))).json() as Day[]).find((d) => d.date === date);

  it('izin girilince öğretmen izin günlerindeki servis nöbetinden çıkarılır; izinli öğretmen yazılamaz', async () => {
    expectStatus(await owner.put(path('transport-duties/2027-03-02'), { teacherIds: [ids['Mehmet Öztürk'], ids['Fatma Aydın']] }), 200);
    expectStatus(await owner.put(path('transport-duties/2027-03-03'), { teacherIds: [ids['Mehmet Öztürk']] }), 200);
    expectStatus(await owner.post(path('leaves'), { teacherId: ids['Mehmet Öztürk'], startDate: '2027-03-02', endDate: '2027-03-03' }), 201);
    expect((await day('2027-03-02'))?.teachers.map((x) => x.fullName)).toEqual(['Fatma Aydın']);
    expect(await day('2027-03-03')).toBeUndefined();
    // İzinli gün ve istatistik: tutmadığı nöbet sayılmaz
    const res = await owner.put(path('transport-duties/2027-03-02'), { teacherIds: [ids['Fatma Aydın'], ids['Mehmet Öztürk']] });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('Mehmet Öztürk o gün izinli');
  });

  it('elle çıkarma: gelemeyen görevli o günden kaldırılır', async () => {
    expectStatus(await owner.put(path('transport-duties/2027-03-04'), { teacherIds: [ids['Zeynep Arslan'], ids['Fatma Aydın']] }), 200);
    expectStatus(await owner.put(path('transport-duties/2027-03-04'), { teacherIds: [ids['Fatma Aydın']] }), 200);
    expect((await day('2027-03-04'))?.teachers.map((x) => x.fullName)).toEqual(['Fatma Aydın']);
  });

  it('otomatik dağıtım izinli öğretmeni o güne yazmaz', async () => {
    expectStatus(await owner.post(path('leaves'), { teacherId: ids['Ayşe Demir'], startDate: '2027-04-01', endDate: '2027-04-30' }), 201);
    const r = await owner.post(path('transport-duties/auto-fill'), { month: '2027-04', perDay: 1, teacherIds: [ids['Ayşe Demir'], ids['Ali Kaya']] });
    expectStatus(r, 200);
    const days = (await owner.get(path('transport-duties?month=2027-04'))).json() as Day[];
    expect(days.flatMap((d) => d.teachers.map((x) => x.fullName))).not.toContain('Ayşe Demir');
  });
});
