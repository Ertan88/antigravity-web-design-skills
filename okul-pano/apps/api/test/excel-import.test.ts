import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { upcomingHolidays } from '../src/routes/holidays.ts';
import { client, createTestApp, expectStatus, login, multipartBody, SUPER, type TestCtx } from './helpers.ts';

let t: TestCtx;
let schoolId: string;
let ownerToken: string;
let owner: ReturnType<typeof client>;
const path = (p: string) => `/api/schools/${schoolId}/${p}`;

async function xlsx(rows: ExcelJS.CellValue[][], sheetName = 'Sayfa1'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function preview(resource: 'students' | 'duties', buf: Buffer, token = ownerToken, query = '') {
  const body = multipartBody('file', 'liste.xlsx', buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return t.app.inject({
    method: 'POST',
    url: path(`${resource}/import/preview${query}`),
    headers: { ...body.headers, authorization: `Bearer ${token}` },
    payload: body.payload,
  });
}

async function readSheet(payload: Buffer, name: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(payload as unknown as ArrayBuffer);
  return { wb, ws: wb.getWorksheet(name)! };
}

beforeAll(async () => {
  t = await createTestApp();
  const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', {
    name: 'Yunus Emre Ortaokulu',
    slug: 'yunus-emre',
    ownerEmail: 'mudur@ye.local',
    ownerName: 'Müdür',
    ownerPassword: 'MudurYE123!-Kx7vq',
  });
  expectStatus(res, 201);
  schoolId = res.json().id;
  ownerToken = (await login(t.app, 'mudur@ye.local', 'MudurYE123!-Kx7vq')).token;
  owner = client(t.app, ownerToken);
  expectStatus(await owner.post(path('classes'), { name: '7-A' }), 201);
  for (const fullName of ['Ayşe Demir', 'Ali Kaya', 'Fatma Aydın', 'Mehmet Öztürk']) {
    expectStatus(await owner.post(path('teachers'), { fullName }), 201);
  }
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('öğrenci Excel', () => {
  it('e-Okul biçimini okur: ayrı ad/soyad ve sınıf/şube sütunları, farklı tarih yazımları', async () => {
    const buf = await xlsx([
      ['T.C. Yunus Emre Ortaokulu', null, null, null, null, null],
      ['Okul No', 'Adı', 'Soyadı', 'Sınıfı', 'Şubesi', 'Doğum Tarihi'],
      [101, 'Elif', 'Yılmaz', 7, 'a', new Date(Date.UTC(2013, 2, 14))],
      [102, 'Can', 'Demir', 7, 'B', '02.11.2012'],
      [103, 'Deniz', 'Ak', 7, 'A', 41500],
      [104, 'Ece', 'Sarı', 7, 'A', '31.02.2013'],
      [105, 'Kerem', 'Uçar', 7, 'A', null],
      [106, 'Zeynep', 'Koç', 7, 'A', '01.01.1950'],
      // Aynı okul numarası dosyada iki kez: ikinci satır atlanır
      [101, 'elif', 'YILMAZ', 7, 'A', '14/03/2013'],
    ]);
    const res = await preview('students', buf);
    expectStatus(res, 200);
    const body = res.json();
    expect(body.rows.map((r: { fullName: string; className: string; birthDate: string; status: string }) => `${r.fullName}|${r.className}|${r.birthDate}|${r.status}`)).toEqual([
      'Elif Yılmaz|7-A|2000-03-14|new',
      'Can Demir|7-B|2000-11-02|new',
      'Deniz Ak|7-A|2000-08-14|new',
    ]);
    expect(body.issues.map((i: { row: number }) => i.row)).toEqual([6, 7, 8, 9]);
    expect(body.issues[0].message).toMatch(/okunamadı/);
    expect(body.issues[1].message).toMatch(/boş/);
    expect(body.issues[2].message).toMatch(/1950/);
    expect(body.issues[3].message).toMatch(/iki kez/);
    expect(body.additions).toEqual([{ label: 'Oluşturulacak sınıflar', values: ['7-B'] }]);
    expect(body.totals).toEqual({ new: 3, update: 0, unchanged: 0, skipped: 4 });
  });

  it('içe aktarır; tekrar yüklemek çift kayıt açmaz, sınıf değişikliğini günceller', async () => {
    const rows = [
      { schoolNo: '101', fullName: 'Elif Yılmaz', className: '7-A', birthDate: '2013-03-14' },
      { schoolNo: '102', fullName: 'Can Demir', className: '7-B', birthDate: '2012-11-02' },
    ];
    expect((await owner.post(path('students/import'), { rows })).json()).toEqual({ created: 2, updated: 0, unchanged: 0, classesCreated: 1 });
    const again = await owner.post(path('students/import'), { rows: [{ ...rows[0], className: '8/a' }, rows[1]] });
    expect(again.json()).toEqual({ created: 0, updated: 1, unchanged: 1, classesCreated: 1 });
    // Aynı isimli ama farklı okul numaralı öğrenci ayrı kişidir
    const twin = await owner.post(path('students/import'), { rows: [{ schoolNo: '150', fullName: 'Elif Yılmaz', className: '7-A', birthDate: '2013-05-01' }] });
    expect(twin.json().created).toBe(1);
    const list = (await owner.get(path('students'))).json() as { fullName: string }[];
    expect(list.filter((s) => s.fullName === 'Elif Yılmaz')).toHaveLength(2);
  });

  it('şablon sınıf listesi ve tarih doğrulamasıyla gelir; dışa aktarma sınıfa göre sıralı ve geri yüklenebilir', async () => {
    const tpl = await owner.get(path('students/template'));
    expectStatus(tpl, 200);
    expect(tpl.headers['content-disposition']).toContain('ogrenci-sablonu.xlsx');
    const { wb, ws } = await readSheet(tpl.rawPayload, 'Öğrenciler');
    expect(ws.getRow(1).values).toEqual([undefined, 'Okul No', 'Ad Soyad', 'Sınıf', 'Doğum Tarihi']);
    expect(ws.getCell('C2').dataValidation).toMatchObject({ type: 'list' });
    expect(ws.getCell('D2').dataValidation).toMatchObject({ type: 'date' });
    expect(wb.getWorksheet('Listeler')!.getColumn(1).values.filter(Boolean)).toEqual(['7-A', '7-B', '8-A']);

    const exp = await owner.get(path('students/export'));
    expect(exp.headers['content-disposition']).toMatch(/ogrenciler-yunus-emre-ortaokulu-\d{4}-\d{2}-\d{2}\.xlsx/);
    const sheet = (await readSheet(exp.rawPayload, 'Öğrenciler')).ws;
    const names = sheet.getSheetValues().slice(2).map((r) => (r as ExcelJS.CellValue[]).slice(1, 4).join(' '));
    expect(names).toEqual(['150 Elif Yılmaz 7-A', '102 Can Demir 7-B', '101 Elif Yılmaz 8-A']);
    expect(sheet.getCell('D2').value).toBeInstanceOf(Date);
    // Yıl saklanmaz: dışa aktarmada yalnızca gün ve ay
    expect(sheet.getCell('D2').numFmt).toBe('dd.mm');

    const roundtrip = await preview('students', exp.rawPayload);
    expect(roundtrip.json().totals).toEqual({ new: 0, update: 0, unchanged: 3, skipped: 0 });
  });
});

describe('nöbet çizelgesi Excel', () => {
  it('çizelge biçimini okur: çoklu öğretmen, yanlış yazılan isme öneri, boş yer', async () => {
    const buf = await xlsx([
      ['Nöbet Yeri', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma'],
      ['Bahçe', 'Ayşe Demir', 'Ali Kaya, Fatma Aydın', null, null, 'Ayse Demır'],
      ['1. Kat', null, 'Mehmet Öztürk', null, 'Hasan Yok', null],
      [null, 'Ali Kaya', null, null, null, null],
      ['bahçe', 'ayşe demir', null, null, null, null],
    ]);
    const res = await preview('duties', buf);
    expectStatus(res, 200);
    const body = res.json();
    expect(body.layout).toBe('matrix');
    expect(body.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(body.rows.map((r: { day: string; area: string; teacherName: string }) => `${r.day}|${r.area}|${r.teacherName}`)).toEqual([
      'Pazartesi|Bahçe|Ayşe Demir',
      'Salı|Bahçe|Ali Kaya',
      'Salı|Bahçe|Fatma Aydın',
      // Yalnızca Türkçe harfleri farklı yazılan isim kadrodakiyle eşleşir
      'Cuma|Bahçe|Ayşe Demir',
      'Salı|1. Kat|Mehmet Öztürk',
      // Kadroda hiç benzeri olmayan isim hata değil: kaydederken kadroya eklenebilir
      'Perşembe|1. Kat|Hasan Yok',
    ]);
    expect(body.rows.filter((r: { teacherNew: boolean }) => r.teacherNew)).toHaveLength(1);
    expect(body.newTeachers).toEqual(['Hasan Yok']);
    expect(body.issues).toEqual([{ row: 4, message: expect.stringMatching(/Nöbet yeri boş/) }]);
    expect(body.additions).toEqual([{ label: 'Yeni nöbet yerleri', values: ['Bahçe', '1. Kat'] }]);
    expect(body.totals).toMatchObject({ new: 6, unchanged: 0, removed: 0 });
  });

  it('"değiştir" dosyadaki günleri yeniler, dosyada olmayan günlere dokunmaz; "ekle" yalnızca eksikleri ekler', async () => {
    const teachers = (await owner.get(path('teachers'))).json() as { id: string; fullName: string }[];
    const ali = teachers.find((x) => x.fullName === 'Ali Kaya')!;
    expectStatus(await owner.post(path('duties'), { month: '2026-09', weekday: 6, area: 'Pansiyon', teacherId: ali.id }), 201);
    expectStatus(await owner.post(path('duties'), { month: '2026-09', weekday: 1, area: 'Kantin', teacherId: ali.id }), 201);

    const rows = [
      { weekday: 1, area: 'Bahçe', teacherName: 'Ayşe Demir' },
      { weekday: 2, area: 'Bahçe', teacherName: 'ali kaya' },
      { weekday: 2, area: '1. Kat', teacherName: 'Mehmet Öztürk' },
      { weekday: 3, area: 'Bahçe', teacherName: 'Bilinmeyen Kişi' },
    ];
    const replaced = await owner.post(path('duties/import'), { month: '2026-09', mode: 'replace', weekdays: [1, 2, 3, 4, 5], rows });
    expect(replaced.json()).toEqual({ created: 3, removed: 1, unchanged: 0, skipped: 1, supervisors: 0, holidays: 0, teachersAdded: 0 });
    let list = (await owner.get(path('duties'))).json() as { weekday: number; area: string; sortOrder: number }[];
    expect(list.map((d) => `${d.weekday}|${d.area}`).sort()).toEqual(['1|Bahçe', '2|1. Kat', '2|Bahçe', '6|Pansiyon']);
    // Yerler dosyadaki sırayla dizilir
    expect(list.find((d) => d.weekday === 2 && d.area === 'Bahçe')!.sortOrder).toBe(0);
    expect(list.find((d) => d.weekday === 2 && d.area === '1. Kat')!.sortOrder).toBe(1);

    const merged = await owner.post(path('duties/import'), {
      month: '2026-09',
      mode: 'merge',
      weekdays: [1],
      rows: [
        { weekday: 1, area: 'bahçe', teacherName: 'Ayşe Demir' },
        { weekday: 1, area: 'Kantin', teacherName: 'Fatma Aydın' },
      ],
    });
    expect(merged.json()).toEqual({ created: 1, removed: 0, unchanged: 1, skipped: 0, supervisors: 0, holidays: 0, teachersAdded: 0 });
    list = (await owner.get(path('duties'))).json();
    expect(list).toHaveLength(5);
  });

  it('her günün yer sırası dosyadaki o günün satır sırasıdır (günler farklı sıra taşıyabilir)', async () => {
    // Pazartesi: A, B, C, D; Salı: A, B, "C ve D" (birleşik yer), Spor. Salı'da birleşik yer Spor'dan önce gelir.
    const rows = [
      { weekday: 1, area: 'Atölye Önü', teacherName: 'Ayşe Demir' },
      { weekday: 1, area: 'Ek Bina', teacherName: 'Ali Kaya' },
      { weekday: 1, area: 'Ana Bina Kat 1', teacherName: 'Fatma Aydın' },
      { weekday: 1, area: 'Spor Sahası', teacherName: 'Mehmet Öztürk' },
      { weekday: 2, area: 'Atölye Önü', teacherName: 'Ali Kaya' },
      { weekday: 2, area: 'Ek Bina', teacherName: 'Ayşe Demir' },
      { weekday: 2, area: 'Ana Bina Kat 1-2', teacherName: 'Mehmet Öztürk' },
      { weekday: 2, area: 'Spor Sahası', teacherName: 'Fatma Aydın' },
    ];
    expectStatus(await owner.post(path('duties/import'), { month: '2026-12', mode: 'replace', weekdays: [1, 2], rows }), 200);
    const order = async (weekday: number) =>
      ((await owner.get(path('duties'))).json() as { month: string; weekday: number; area: string }[]).filter((d) => d.month === '2026-12' && d.weekday === weekday).map((d) => d.area);
    expect(await order(1)).toEqual(['Atölye Önü', 'Ek Bina', 'Ana Bina Kat 1', 'Spor Sahası']);
    expect(await order(2)).toEqual(['Atölye Önü', 'Ek Bina', 'Ana Bina Kat 1-2', 'Spor Sahası']);

    // Aynı dosya sırası değiştirilip "ekle" ile yüklenince var olan kayıtların sırası da dosyaya uyar
    const swapped = [rows[7]!, rows[4]!, rows[5]!, rows[6]!];
    const merged = await owner.post(path('duties/import'), { month: '2026-12', mode: 'merge', weekdays: [2], rows: swapped });
    expect(merged.json()).toMatchObject({ created: 0, unchanged: 4 });
    expect(await order(2)).toEqual(['Spor Sahası', 'Atölye Önü', 'Ek Bina', 'Ana Bina Kat 1-2']);
  });

  it('dışa aktarma okulun aylık çizelge düzenindedir, yalnızca hafta içini içerir ve geri yüklenince değişiklik çıkmaz', async () => {
    const res = await owner.get(path('duties/export?month=2026-09'));
    expectStatus(res, 200);
    expect(res.headers['content-disposition']).toMatch(/nobet-cizelgesi-yunus-emre-ortaokulu-/);
    const { wb, ws } = await readSheet(res.rawPayload, 'OKUL NÖBET');
    expect(ws.getCell('B1').value).toBe('YUNUS EMRE ORTAOKULU\n2026-2027 EĞİTİM-ÖĞRETİM YILI ÖĞRETMEN NÖBET ÇİZELGESİ');
    expect(ws.getCell('B2').text).toBe('AİT OLDUĞU AY: EYLÜL');
    expect([ws.getCell('F3').text, ws.getCell('G4').value, ws.getCell('H4').value]).toEqual(['NÖBETÇİ ÖĞRETMEN\nİMZA', 'TARİH', 'NÖBETÇİ MÜD.YARD.']);
    // Pazartesi bloğu şablondaki gibi 7 satırdır. Dersler 14 Eylül 2026'da başlar (MEB takvimi), öncesi yazılmaz
    expect([ws.getCell('B5').value, ws.getCell('B11').value, ws.getCell('B12').value]).toEqual(['PAZARTESİ', 'PAZARTESİ', 'SALI']);
    expect([ws.getCell('C5').value, ws.getCell('D5').value, ws.getCell('E5').value]).toEqual([1, 'Ayşe Demir', 'Bahçe']);
    expect([ws.getCell('D6').value, ws.getCell('E6').value]).toEqual(['Fatma Aydın', 'Kantin']);
    expect([5, 6, 7, 8].map((r) => (ws.getCell(r, 7).value as Date | null)?.toISOString().slice(0, 10))).toEqual(['2026-09-14', '2026-09-21', '2026-09-28', undefined]);
    expect(ws.getCell('B32').value).toBe('CUMA');
    // Görünüm şablondan: yazı tipi, mavi/beyaz satırlar, alttaki kırmızı açıklamalar
    expect(ws.getCell('D5').font).toMatchObject({ name: 'Times New Roman', size: 22, bold: true });
    expect([5, 6, 12, 13, 38].map((r) => ws.getCell(r, 5).fill?.type === 'pattern' && (ws.getCell(r, 5).fill as { pattern: string }).pattern)).toEqual(['solid', 'none', 'none', 'solid', 'none']);
    expect((ws.getCell('D40').value as Date).toISOString().slice(0, 10)).toBe('2026-09-14');
    expect(ws.getCell('B43').text).toMatch(/^4 \. Nöbetçi öğretmenler/);
    expect(ws.getCell('D5').dataValidation).toMatchObject({ type: 'list' });
    expect(wb.worksheets.filter((x) => x.state === 'visible')).toHaveLength(1);

    const roundtrip = (await preview('duties', res.rawPayload)).json();
    expect(roundtrip.layout).toBe('monthly');
    expect(roundtrip.month).toMatchObject({ month: '2026-09', titleMonth: '2026-09', conflict: false });
    expect(roundtrip.weekdays).toEqual([1, 2]);
    expect(roundtrip.issues).toEqual([]);
    expect(roundtrip.totals).toMatchObject({ new: 0, unchanged: 4, removed: 0, skipped: 0, supervisors: 0 });
  });

  it('dönem içindeki tam gün tatil tarihiyle yazılır, yanında tatil adı çıkar; MEB takvimi kapalıysa bütün günler yazılır', async () => {
    const dates = (ws: ExcelJS.Worksheet) =>
      [...Array(ws.rowCount).keys()].map((i) => [ws.getCell(i + 1, 7).value, ws.getCell(i + 1, 8).value] as const).flatMap(([d, n]) => (d instanceof Date ? [[d.toISOString().slice(0, 10).split('-').reverse().join('.'), n] as const] : []));
    const oct = await readSheet((await owner.get(path('duties/export?month=2026-10'))).rawPayload, 'OKUL NÖBET');
    const bayram = dates(oct.ws).find(([d]) => d === '29.10.2026');
    expect(bayram?.[1]).toBe('29 Ekim Cumhuriyet Bayramı');
    // Arife (28 Ekim, yarım gün) nöbet günüdür: tatil adı yazılmaz
    expect(dates(oct.ws).find(([d]) => d === '28.10.2026')?.[1] ?? null).toBeNull();
    // Geri yüklenince tatil, müdür yardımcısı sanılmaz
    const back = (await preview('duties', (await owner.get(path('duties/export?month=2026-10'))).rawPayload)).json();
    expect(back.issues).toEqual([]);
    expect(back.totals.supervisors).toBe(0);

    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { followMebCalendar: false } }), 200);
    const sep = await readSheet((await owner.get(path('duties/export?month=2026-09'))).rawPayload, 'OKUL NÖBET');
    expect(dates(sep.ws).map(([d]) => d)).toContain('07.09.2026');
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { followMebCalendar: true } }), 200);
  });

  it('okulun aylık çizelgesini okur: birleşik gün blokları, sıra no, tarih ve nöbetçi müdür yardımcısı', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Worksheet');
    ws.mergeCells('A1:F1');
    ws.getCell('A1').value = 'ÖĞRETMEN NÖBET ÇİZELGESİ';
    ws.mergeCells('A2:F2');
    ws.getCell('A2').value = 'AİT OLDUĞU AY: EKİM';
    ws.mergeCells('A3:A4');
    ws.getCell('A3').value = 'GÜNLER';
    ws.mergeCells('B3:C4');
    ws.getCell('B3').value = 'NÖBETÇİ ÖĞRETMENİN\nADI VE SOYADI';
    ws.mergeCells('D3:D4');
    ws.getCell('D3').value = 'NÖBET YERİ';
    ws.mergeCells('E3:F3');
    ws.getCell('E3').value = 'NÖBETÇİ MÜDÜR YARD. VE\nNÖBET GÜNLERİ';
    ws.getCell('E4').value = 'TARİH';
    ws.getCell('F4').value = 'NÖBETÇİ MÜDÜR YARD. ';
    const rows: [string, number, string, string, string | null, string | null][] = [
      ['PAZARTESİ', 1, 'MEHMET ÖZTÜRK', 'TESİSAT VE MOTOR ATÖLYELERİ ÖNÜ', '05.10.2026', 'KEMAL AKSU'],
      ['PAZARTESİ', 2, 'Ali KAYA', 'EK BİNA KAT 1', '12.10.2026', 'DERYA GÜLER'],
      ['PAZARTESİ', 3, '', 'ÖN BAHÇE', null, null],
      ['SALI', 1, 'Fatma AYDIN', 'EK BİNA KAT 1-2', '06.10.2026', 'K.AKSU'],
      ['SALI', 2, 'Hasan Yok', 'SPOR SAHASI', '31.02.2026', 'DERYA GÜLER'],
    ];
    rows.forEach((r, i) => ws.getRow(5 + i).values = r);
    ws.mergeCells('A5:A7');
    ws.mergeCells('A8:A9');
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const res = await preview('duties', buf);
    expectStatus(res, 200);
    const body = res.json();
    expect(body.layout).toBe('monthly');
    expect(body.month).toEqual({ month: '2026-10', titleMonth: '2026-10', datesMonth: '2026-10', conflict: false, source: 'title' });
    expect(body.weekdays).toEqual([1, 2]);
    expect(body.rows.map((r: { day: string; area: string; teacherName: string }) => `${r.day}|${r.area}|${r.teacherName}`)).toEqual([
      'Pazartesi|TESİSAT VE MOTOR ATÖLYELERİ ÖNÜ|Mehmet Öztürk',
      'Pazartesi|EK BİNA KAT 1|Ali Kaya',
      'Salı|EK BİNA KAT 1-2|Fatma Aydın',
      'Salı|SPOR SAHASI|Hasan Yok',
    ]);
    expect(body.newTeachers).toEqual(['Hasan Yok']);
    expect(body.supervisors).toEqual([
      { date: '2026-10-05', name: 'KEMAL AKSU', from: null, status: 'new' },
      { date: '2026-10-06', name: 'K.AKSU', from: null, status: 'new' },
      { date: '2026-10-12', name: 'DERYA GÜLER', from: null, status: 'new' },
    ]);
    expect(body.issues).toEqual([{ row: 9, message: 'Tarih anlaşılamadı: "31.02.2026"' }]);

    // Kadroya ekleme seçilmedi: kadroda olmayanın satırı gönderilmez
    const saved = await owner.post(path('duties/import'), {
      month: body.month.month,
      mode: 'merge',
      weekdays: body.weekdays,
      rows: body.rows.filter((r: { teacherNew: boolean }) => !r.teacherNew).map(({ weekday, area, teacherName }: { weekday: number; area: string; teacherName: string }) => ({ weekday, area, teacherName })),
      supervisors: body.supervisors.map(({ date, name }: { date: string; name: string }) => ({ date, name })),
    });
    expect(saved.json()).toMatchObject({ created: 3, supervisors: 3 });
    const october = (await owner.get(path('duty-supervisors?month=2026-10'))).json() as { date: string; name: string }[];
    expect(october.map((x) => `${x.date} ${x.name}`)).toEqual(['2026-10-05 KEMAL AKSU', '2026-10-06 K.AKSU', '2026-10-12 DERYA GÜLER']);

    // Aynı tarihe ikinci kayıt eklenemez; düzeltme ise yeniden yüklemeyle güncellenir
    expect((await owner.post(path('duty-supervisors'), { date: '2026-10-05', name: 'Başka Biri' })).statusCode).toBe(409);
    const again = (await preview('duties', buf)).json();
    expect(again.supervisors.map((x: { status: string }) => x.status)).toEqual(['unchanged', 'unchanged', 'unchanged']);

    // "Değiştir": dosyadaki ayda dosyada olmayan tarih silinir
    expectStatus(await owner.post(path('duty-supervisors'), { date: '2026-10-20', name: 'Derya Güler' }), 201);
    await owner.post(path('duties/import'), { month: '2026-10', mode: 'replace', weekdays: [7], rows: [], supervisors: [{ date: '2026-10-05', name: 'Kemal Aksu' }] });
    const after = (await owner.get(path('duty-supervisors?month=2026-10'))).json() as { date: string; name: string }[];
    expect(after.map((x) => `${x.date} ${x.name}`)).toEqual(['2026-10-05 Kemal Aksu']);
  });

  it('uzun liste biçimini de okur (Gün | Nöbet Yeri | Öğretmen)', async () => {
    const buf = await xlsx([
      ['Gün', 'Nöbet Yeri', 'Nöbetçi Öğretmen'],
      ['Pzt', 'Bahçe', 'Ayşe Demir'],
      ['Perşembe', 'Kantin', 'Ali Kaya'],
      ['Bayram', 'Kantin', 'Ali Kaya'],
    ]);
    const body = (await preview('duties', buf, ownerToken, '?month=2026-09')).json();
    expect(body.layout).toBe('list');
    expect(body.weekdays).toEqual([1, 4]);
    expect(body.rows.map((r: { status: string }) => r.status)).toEqual(['unchanged', 'new']);
    expect(body.issues).toEqual([{ row: 4, message: 'Gün anlaşılamadı: "Bayram"' }]);
  });

  it('şablon kadrodaki öğretmenlerle, okulun nöbet yerleriyle ve ayın tarihleriyle gelir', async () => {
    const res = await owner.get(path('duties/template?month=2026-11'));
    const { wb, ws } = await readSheet(res.rawPayload, 'OKUL NÖBET');
    expect(ws.getCell('B2').text).toBe('AİT OLDUĞU AY: KASIM');
    expect(ws.getCell('D5').value).toBeFalsy();
    expect(ws.getCell('G5').value).toEqual(new Date('2026-11-02T00:00:00Z'));
    expect(ws.getCell('H5').value).toBeFalsy();
    expect(wb.getWorksheet('Listeler')!.getColumn(1).values.filter(Boolean)).toEqual(['Ali Kaya', 'Ayşe Demir', 'Fatma Aydın', 'Mehmet Öztürk']);
    const areas = wb.getWorksheet('Listeler')!.getColumn(2).values.filter(Boolean);
    // Kasım'ın çizelgesi yok: nöbet yerleri en yakın önceki ayın (Ekim) çizelgesinden gelir
    expect(areas).toContain('TESİSAT VE MOTOR ATÖLYELERİ ÖNÜ');
    expect(areas).not.toContain('Pansiyon');
    // Boş şablon geri yüklenirse hiçbir şey değişmez, hata da çıkmaz
    const body = (await preview('duties', res.rawPayload)).json();
    expect(body.issues).toEqual([]);
    expect(body.rows).toEqual([]);
    expect((await owner.get(path('duties/template?month=2026-13'))).statusCode).toBe(400);
  });

  it('başlıktaki ay ile tarihler çelişirse bildirir; eski aydan kalan tarihleri seçilen aya taşır; tatilleri tanır', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Worksheet');
    ws.getCell('A1').value = 'AİT OLDUĞU AY: KASIM';
    ws.getRow(2).values = ['GÜNLER', 'NÖBETÇİ ÖĞRETMENİN ADI VE SOYADI', 'NÖBET YERİ', 'TARİH', 'NÖBETÇİ MÜDÜR YARD.'];
    // Gün yalnızca bloğun ilk satırında yazılı (birleştirilmemiş); tarihler Ekim'den kalmış
    ws.getRow(3).values = ['PAZARTESİ', 'Ayşe Demir', 'Bahçe', '05.10.2026', 'Kemal Aksu'];
    ws.getRow(4).values = [null, 'Ali Kaya', 'Kantin', '12.10.2026', 'Derya Güler'];
    ws.getRow(5).values = ['SALI', 'RESMİ TATİL', 'Bahçe', null, null];
    ws.getRow(6).values = ['PERŞEMBE', '29 EKİM CUMHURİYET BAYRAMI', 'Bahçe', '29.10.2026', 'CUMHURİYET BAYRAMI'];
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const res = (await preview('duties', buf, ownerToken, '?month=2026-12')).json();
    // Seçilen ay (Aralık) geçerli; başlık Kasım, tarihler Ekim diyor
    expect(res.month).toEqual({ month: '2026-12', titleMonth: '2026-11', datesMonth: '2026-10', conflict: true, source: 'chosen' });
    expect(res.rows.map((r: { day: string; teacherName: string }) => `${r.day}|${r.teacherName}`)).toEqual(['Pazartesi|Ayşe Demir', 'Pazartesi|Ali Kaya']);
    // 1. ve 2. pazartesi -> Aralık'ın 1. ve 2. pazartesisi
    expect(res.supervisors.map((x: { date: string; from: string }) => `${x.date}<${x.from}`)).toEqual(['2026-12-07<2026-10-05', '2026-12-14<2026-10-12']);
    expect(res.issues).toEqual([]);
    expect(res.undatedHolidays).toEqual([
      { name: 'Resmi Tatil', day: 'Salı' },
      { name: 'Cumhuriyet Bayramı', day: null },
      { name: '29 Ekim Cumhuriyet Bayramı', day: 'Perşembe' },
    ]);

    // Başlıktaki ay varsayılandır
    expect((await preview('duties', buf)).json().month).toMatchObject({ month: '2026-11', source: 'title', conflict: true });

    // Ekim seçilirse Cumhuriyet Bayramı tarihine oturur
    const oct = (await preview('duties', buf, ownerToken, '?month=2026-10')).json();
    expect(oct.holidays).toEqual([{ date: '2026-10-29', name: '29 Ekim Cumhuriyet Bayramı' }]);
    const saved = await owner.post(path('duties/import'), {
      month: '2026-10',
      mode: 'merge',
      weekdays: [],
      rows: [],
      holidays: oct.holidays,
    });
    expect(saved.json()).toMatchObject({ holidays: 1 });
    const holidays = (await owner.get(path('holidays?month=2026-10'))).json() as { date: string; name: string; source: string }[];
    expect(holidays).toEqual([
      { id: null, date: '2026-10-28', name: 'Cumhuriyet Bayramı Arifesi', source: 'official', manual: false },
      { id: expect.any(String), date: '2026-10-29', name: '29 Ekim Cumhuriyet Bayramı', source: 'school', manual: false },
    ]);

    // Yaklaşan tatiller: arife yarım gün, 30 Ekim cuma olası köprü günü; köprü tatil yapılınca öneri kalkar
    const up = await upcomingHolidays(t.database.db, schoolId, '2026-10-20', 20);
    expect(up.halfDays).toEqual([{ date: '2026-10-28', name: 'Cumhuriyet Bayramı Arifesi' }]);
    expect(up.bridges).toEqual([{ date: '2026-10-30', near: '29 Ekim Cumhuriyet Bayramı' }]);
    expectStatus(await owner.post(path('holidays'), { date: '2026-10-30', name: 'İdari İzin (Köprü Günü)' }), 201);
    expect((await upcomingHolidays(t.database.db, schoolId, '2026-10-20', 20)).bridges).toEqual([]);
    // Arife tam gün tatil yapılırsa yarım gün listesinden çıkar
    expectStatus(await owner.post(path('holidays'), { date: '2026-10-28', name: 'Cumhuriyet Bayramı Arifesi' }), 201);
    expect((await upcomingHolidays(t.database.db, schoolId, '2026-10-20', 20)).halfDays).toEqual([]);
  });

  it('bir ayın çizelgesi başka aya kopyalanır ve ay ay temizlenir', async () => {
    const copy = await owner.post(path('duties/copy'), { from: '2026-09', to: '2026-12' });
    expect(copy.json()).toEqual({ copied: 5 });
    const list = (await owner.get(path('duties'))).json() as { month: string }[];
    expect(list.filter((d) => d.month === '2026-12')).toHaveLength(5);
    expect((await owner.post(path('duties/clear'), { month: '2026-12' })).json()).toEqual({ removed: 5 });
    expect(((await owner.get(path('duties'))).json() as { month: string }[]).filter((d) => d.month === '2026-12')).toHaveLength(0);
    expect((await owner.post(path('duty-supervisors/clear'), { month: '2026-10' })).json()).toEqual({ removed: 1 });
    expect((await owner.post(path('duties/clear'), { month: '2026-1' })).statusCode).toBe(400);
  });

  it('kadrosu girilmemiş öğretmenler istenirse kadroya eklenir ve nöbetleri yazılır', async () => {
    const buf = await xlsx([
      ['Nöbet Yeri', 'Pazartesi', 'Salı'],
      ['Spor Salonu', 'Kemal Sunal', 'Zeki Müren'],
      ['Kütüphane', 'KEMAL SUNAL', null],
    ]);
    const body = (await preview('duties', buf, ownerToken, '?month=2026-12')).json();
    // Aynı kişinin farklı yazımı tek öğretmen
    expect(body.newTeachers).toEqual(['Kemal Sunal', 'Zeki Müren']);
    expect(body.totals).toMatchObject({ new: 3, skipped: 0 });

    const saved = await owner.post(path('duties/import'), {
      month: '2026-12',
      mode: 'replace',
      addTeachers: true,
      weekdays: body.weekdays,
      rows: body.rows.map(({ weekday, area, teacherName }: { weekday: number; area: string; teacherName: string }) => ({ weekday, area, teacherName })),
    });
    expect(saved.json()).toMatchObject({ created: 3, skipped: 0, teachersAdded: 2 });
    const roster = (await owner.get(path('teachers'))).json() as { fullName: string }[];
    expect(roster.filter((x) => ['Kemal Sunal', 'Zeki Müren'].includes(x.fullName))).toHaveLength(2);

    // Tekrar yüklenince kadroda bulunur, değişiklik çıkmaz
    const again = (await preview('duties', buf, ownerToken, '?month=2026-12')).json();
    expect(again.newTeachers).toEqual([]);
    expect(again.totals).toMatchObject({ new: 0, unchanged: 3 });
  });

  it('nöbet yetkisi olmayan editör çizelge yükleyemez', async () => {
    expectStatus(
      await owner.post(path('members'), {
        email: 'ogr@ye.local',
        fullName: 'Öğrenci İşleri',
        password: 'Ogrenci123!-Kx7vq',
        role: 'editor',
        permissions: ['students.manage'],
      }),
      201,
    );
    const token = (await login(t.app, 'ogr@ye.local', 'Ogrenci123!-Kx7vq')).token;
    const buf = await xlsx([['Nöbet Yeri', 'Pazartesi', 'Salı'], ['Bahçe', 'Ayşe Demir', null]]);
    expect((await preview('duties', buf, token)).statusCode).toBe(403);
    expect((await client(t.app, token).post(path('duties/import'), { mode: 'merge', weekdays: [1], rows: [] })).statusCode).toBe(403);
    expect((await preview('students', await xlsx([['Okul No', 'Ad Soyad', 'Doğum Tarihi'], ['5', 'X Y', '01.01.2012']]), token)).statusCode).toBe(200);
  });
});
