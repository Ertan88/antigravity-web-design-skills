import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildClasses, parseCell, parseEokulPage, teacherDisplayName, titleCase, type PdfItem } from '../src/lib/sheets/eokul.ts';
import { client, createTestApp, expectStatus, login, multipartBody, SUPER, type TestCtx } from './helpers.ts';

/*
 * e-Okul ders programı PDF'i: sayfanın metin parçaları (konum + kalın) elle kurulur. Gerçek bir okulun PDF'i depoya
 * konmaz (öğretmen adları kişisel veri).
 */

const DAY_X = [160, 320, 480, 640, 800];
const DAY_NAMES = ['PAZARTESİ', 'SALI', 'ÇARSAMBA', 'PERŞEMBE', 'CUMA'];
const TIMES = ['08:00-08:40', '08:50-09:30', '09:40-10:20'];

type Cell = { day: number; period: number; subject: string; teachers?: string };
function page(header: string, cells: Cell[]): PdfItem[] {
  const items: PdfItem[] = [
    { str: 'T.C.', x: 400, y: 563, w: 20, bold: true },
    { str: header, x: 290, y: 534, w: 300, bold: true },
    ...DAY_NAMES.map((d, i) => ({ str: d, x: DAY_X[i]! - 20, y: 498, w: 40, bold: true })),
  ];
  TIMES.forEach((t, i) => {
    const y = 477 - i * 29;
    items.push({ str: String(i + 1), x: 31, y, w: 4, bold: false }, { str: t, x: 50, y, w: 45, bold: false });
  });
  for (const c of cells) {
    const y = 477 - (c.period - 1) * 29;
    // Ders adı iki parçaya bölünmüş olabilir (PDF'te harf grupları ayrı gelir)
    const half = Math.ceil(c.subject.length / 2);
    items.push({ str: c.subject.slice(0, half), x: DAY_X[c.day - 1]! - 30, y: y + 5, w: half * 4, bold: true });
    items.push({ str: c.subject.slice(half), x: DAY_X[c.day - 1]! - 30 + half * 4, y: y + 5, w: (c.subject.length - half) * 4, bold: true });
    if (c.teachers) items.push({ str: c.teachers, x: DAY_X[c.day - 1]! - 40, y: y - 4, w: 80, bold: false });
  }
  return items;
}

describe('e-Okul ders programı ayrıştırma', () => {
  it('başlık, günler, ders saatleri ve hücreler', () => {
    const p = parseEokulPage(
      page('ATP - 9. Sınıf / A Şubesi ELEKTRİK-ELEKTRONİK TEKNOLOJİSİ ALANI', [
        { day: 1, period: 1, subject: 'FİZİK', teachers: 'SERHAT GÖKÇEK' },
        { day: 2, period: 1, subject: 'TARİH' },
        { day: 3, period: 2, subject: 'TEMEL ELEKTRİK-ELEKTRONİK', teachers: 'ÇİĞDEM YILMAZ, YASİN CEPECİ' },
        { day: 1, period: 3, subject: 'SEÇMELİ DERS', teachers: 'MEVLÜT AKBAŞ - SEÇMELİ PEYGAMBERİMİZİN HAYATI' },
      ]),
      1,
    )!;
    expect(p).toMatchObject({ program: 'ATP', grade: 9, section: 'A', field: 'ELEKTRİK-ELEKTRONİK TEKNOLOJİSİ ALANI', branch: null });
    expect(p.times).toEqual({ 1: '08:00-08:40', 2: '08:50-09:30', 3: '09:40-10:20' });
    expect(p.entries).toEqual([
      { weekday: 1, periodNo: 1, subject: 'Fizik', teachers: ['SERHAT GÖKÇEK'] },
      { weekday: 2, periodNo: 1, subject: 'Tarih', teachers: [] },
      { weekday: 3, periodNo: 2, subject: 'Temel Elektrik-Elektronik', teachers: ['ÇİĞDEM YILMAZ', 'YASİN CEPECİ'] },
      { weekday: 1, periodNo: 3, subject: 'Peygamberimizin Hayatı (Seçmeli)', teachers: ['MEVLÜT AKBAŞ'] },
    ]);
    expect(parseEokulPage([{ str: 'Başka bir belge', x: 10, y: 10, w: 50, bold: false }], 2)).toBeNull();
  });

  it('seçmeli hücrede birden çok ders, adların yazımı', () => {
    expect(parseCell('SEÇMELİ DERS', 'AYŞE KAYA - SEÇMELİ SPOR EĞİTİMİ, ALİ CAN - SEÇMELİ TEMEL MATEMATİK')).toEqual([
      { subject: 'Spor Eğitimi (Seçmeli)', teachers: ['AYŞE KAYA'] },
      { subject: 'Temel Matematik (Seçmeli)', teachers: ['ALİ CAN'] },
    ]);
    expect(titleCase('DİN KÜLTÜRÜ VE AHLÂK BİLGİSİ')).toBe('Din Kültürü ve Ahlâk Bilgisi');
    expect(titleCase('BEDEN EĞİTİMİ VE SPOR/GÖRSEL SANATLAR/MÜZİK')).toBe('Beden Eğitimi ve Spor/Görsel Sanatlar/Müzik');
    expect(titleCase('T.C. İNKILÂP TARİHİ')).toBe('T.C. İnkılâp Tarihi');
    expect(titleCase('BİLGİSAYAR KONTROLLÜ ÜRETİM (CNC/CAM)')).toBe('Bilgisayar Kontrollü Üretim (CNC/CAM)');
    expect(teacherDisplayName('YASEMİN EMLEK HAKVERDİ')).toBe('Yasemin Emlek HAKVERDİ');
    expect(teacherDisplayName('Seda Sencer')).toBe('Seda SENCER');
  });

  it('dallar tek sınıfta birleşir; sınıf adı e-Okul gibi program önekli', () => {
    const parse = (header: string, cells: Cell[], n: number) => parseEokulPage(page(header, cells), n)!;
    const classes = buildClasses([
      parse('AMP - 11. Sınıf / A Şubesi MAKİNE ALANI (Makine Bakım Onarım Dalı)', [
        { day: 1, period: 1, subject: 'TARİH', teachers: 'AYŞE KAYA' },
        { day: 1, period: 2, subject: 'BAKIM ATÖLYESİ', teachers: 'ALİ CAN' },
      ], 1),
      parse('AMP - 11. Sınıf / A Şubesi MAKİNE ALANI (Bilgisayarlı Makine İmalatı Dalı)', [
        { day: 1, period: 1, subject: 'TARİH', teachers: 'AYŞE KAYA' },
        { day: 1, period: 2, subject: 'CNC ATÖLYESİ', teachers: 'VELİ ER' },
      ], 2),
      parse('ATP - 11. Sınıf / A Şubesi ELEKTRİK ALANI', [{ day: 2, period: 1, subject: 'FİZİK', teachers: 'AYŞE KAYA' }], 3),
      parse('AMP - 11. Sınıf / B Şubesi BİLİŞİM ALANI', [{ day: 2, period: 1, subject: 'FİZİK' }], 4),
    ]);
    expect(classes.map((c) => c.name)).toEqual(['AMP 11-A', 'ATP 11-A', 'AMP 11-B']);
    const amp = classes[0]!;
    expect(amp.groups).toEqual(['Makine Bakım Onarım', 'Bilgisayarlı Makine İmalatı']);
    // Ortak ders bir kez, dal dersleri dal adıyla
    expect(amp.entries).toEqual([
      { weekday: 1, periodNo: 1, subject: 'Tarih', teachers: ['AYŞE KAYA'], group: null },
      { weekday: 1, periodNo: 2, subject: 'Bakım Atölyesi', teachers: ['ALİ CAN'], group: 'Makine Bakım Onarım' },
      { weekday: 1, periodNo: 2, subject: 'CNC Atölyesi', teachers: ['VELİ ER'], group: 'Bilgisayarlı Makine İmalatı' },
    ]);
  });
});

describe('e-Okul ders programı yükleme', () => {
  let t: TestCtx;
  let owner: ReturnType<typeof client>;
  let ownerToken: string;
  let base: string;

  beforeAll(async () => {
    t = await createTestApp();
    const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
    const res = await root.post('/api/platform/schools', { name: 'Program Lisesi', slug: 'program-lisesi', ownerEmail: 'mudur@program.test', ownerName: 'Müdür', ownerPassword: 'MudurSifre42-Kx7vq' });
    expectStatus(res, 201);
    base = `/api/schools/${res.json().id}`;
    ownerToken = (await login(t.app, 'mudur@program.test', 'MudurSifre42-Kx7vq')).token;
    owner = client(t.app, ownerToken);
    expectStatus(await owner.post(`${base}/teachers`, { fullName: 'Ayşe KAYA' }), 201);
  });

  afterAll(async () => {
    await t.app.close();
    await t.database.close();
  });

  it('PDF olmayan dosya reddedilir', async () => {
    const body = multipartBody('file', 'program.txt', Buffer.from('merhaba'), 'text/plain');
    const res = await t.app.inject({ method: 'POST', url: `${base}/timetable/import/eokul/preview`, headers: { ...body.headers, authorization: `Bearer ${ownerToken}` }, payload: body.payload });
    expect(res.statusCode).toBe(400);
  });

  it('uygula: sınıflar ve öğretmenler eklenir, bölünmüş derste iki öğretmen, dal dersleri dal adıyla', async () => {
    const res = await owner.post(`${base}/timetable/import/eokul/apply`, {
      createTeachers: true,
      classes: [
        {
          name: 'AMP 11-A',
          entries: [
            { weekday: 1, periodNo: 1, subject: 'Tarih', teachers: ['AYŞE KAYA'], group: null },
            { weekday: 1, periodNo: 2, subject: 'Temel Elektrik', teachers: ['ÇİĞDEM YILMAZ', 'YASİN CEPECİ'], group: null },
            { weekday: 1, periodNo: 3, subject: 'Bakım Atölyesi', teachers: ['ALİ CAN'], group: 'Makine Bakım Onarım' },
            { weekday: 1, periodNo: 3, subject: 'CNC Atölyesi', teachers: ['VELİ ER'], group: 'Bilgisayarlı Makine İmalatı' },
            { weekday: 2, periodNo: 1, subject: 'Rehberlik', teachers: [], group: null },
          ],
        },
      ],
    });
    expectStatus(res, 200);
    // Ayşe KAYA kadroda; dört öğretmen eklenir
    expect(res.json()).toMatchObject({ classesCreated: 1, teachersCreated: 4, entries: 6, bellsUpdated: 0 });
    const staff = (await owner.get(`${base}/teachers`)).json() as { fullName: string }[];
    expect(staff.map((s) => s.fullName).sort()).toEqual(['Ali CAN', 'Ayşe KAYA', 'Veli ER', 'Yasin CEPECİ', 'Çiğdem YILMAZ'].sort());
    const tt = (await owner.get(`${base}/timetable`)).json() as { periodNo: number; weekday: number; groupLabel: string | null }[];
    expect(tt.filter((e) => e.weekday === 1 && e.periodNo === 2)).toHaveLength(2);
    expect(tt.filter((e) => e.groupLabel).map((e) => e.groupLabel).sort()).toEqual(['Bilgisayarlı Makine İmalatı', 'Makine Bakım Onarım']);

    // Yeniden yüklemek programı değiştirir (eklenmez); öğretmen eklenmesin denirse öğretmensiz yazılır
    const again = await owner.post(`${base}/timetable/import/eokul/apply`, {
      createTeachers: false,
      classes: [{ name: 'AMP 11-A', entries: [{ weekday: 3, periodNo: 1, subject: 'Fizik', teachers: ['YENİ ÖĞRETMEN'], group: null }] }],
    });
    expect(again.json()).toMatchObject({ classesCreated: 0, teachersCreated: 0, entries: 1 });
    const after = (await owner.get(`${base}/timetable`)).json() as { teacherId: string | null; subject: string }[];
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ subject: 'Fizik', teacherId: null });
  });

  it('elle hücre: bölünmüş sınıfta iki öğretmen; hücre bütünüyle değişir', async () => {
    const classes = (await owner.get(`${base}/classes`)).json() as { id: string; name: string }[];
    const staff = (await owner.get(`${base}/teachers`)).json() as { id: string; fullName: string }[];
    const id = (n: string) => staff.find((s) => s.fullName === n)!.id;
    const cls = classes.find((c) => c.name === 'AMP 11-A')!;
    expectStatus(
      await owner.put(`${base}/timetable/cell`, { weekday: 4, periodNo: 1, classGroupId: cls.id, subject: 'Teknik Resim', teacherId: id('Çiğdem YILMAZ'), extraTeacherIds: [id('Yasin CEPECİ')] }),
      200,
    );
    let cell = ((await owner.get(`${base}/timetable`)).json() as { weekday: number; teacherId: string }[]).filter((e) => e.weekday === 4);
    expect(cell.map((e) => e.teacherId).sort()).toEqual([id('Çiğdem YILMAZ'), id('Yasin CEPECİ')].sort());
    expectStatus(await owner.put(`${base}/timetable/cell`, { weekday: 4, periodNo: 1, classGroupId: cls.id, subject: 'Teknik Resim', teacherId: id('Ali CAN') }), 200);
    cell = ((await owner.get(`${base}/timetable`)).json() as { weekday: number; teacherId: string }[]).filter((e) => e.weekday === 4);
    expect(cell.map((e) => e.teacherId)).toEqual([id('Ali CAN')]);
  });

  it('toplu silme: öğretmenin dersleri, sınıfın programı, bütün program', async () => {
    const classes = (await owner.get(`${base}/classes`)).json() as { id: string; name: string }[];
    const staff = (await owner.get(`${base}/teachers`)).json() as { id: string; fullName: string }[];
    const id = (n: string) => staff.find((s) => s.fullName === n)!.id;
    const cls = classes.find((c) => c.name === 'AMP 11-A')!;
    await owner.post(`${base}/timetable/import/eokul/apply`, {
      createTeachers: false,
      classes: [
        { name: 'AMP 11-A', entries: [{ weekday: 1, periodNo: 1, subject: 'Temel Elektrik', teachers: ['ÇİĞDEM YILMAZ', 'YASİN CEPECİ'], group: null }, { weekday: 1, periodNo: 2, subject: 'Tarih', teachers: ['AYŞE KAYA'], group: null }] },
        { name: 'AMP 9-B', entries: [{ weekday: 2, periodNo: 1, subject: 'Fizik', teachers: ['AYŞE KAYA'], group: null }] },
      ],
    });
    const count = async () => ((await owner.get(`${base}/timetable`)).json() as unknown[]).length;
    expect(await count()).toBe(4);
    // Bölünmüş dersten yalnızca o öğretmen çıkar
    expect((await owner.post(`${base}/timetable/clear`, { scope: 'teacher', id: id('Çiğdem YILMAZ') })).json()).toEqual({ deleted: 1 });
    expect((await owner.post(`${base}/timetable/clear`, { scope: 'class', id: cls.id })).json()).toEqual({ deleted: 2 });
    expect(await count()).toBe(1);
    // Bütün program: onay kelimesi gerekir
    expect((await owner.post(`${base}/timetable/clear`, { scope: 'all' })).statusCode).toBe(400);
    expect((await owner.post(`${base}/timetable/clear`, { scope: 'all', confirm: 'delete-all' })).json()).toEqual({ deleted: 1 });
    expect(await count()).toBe(0);
  });

  it('zil düzeni e-Okul’dan: tek saat düzeni → "N derslik gün"; iki saat düzeni → ikili öğretim', async () => {
    const p = (no: number, start: string, end: string) => ({ no, start, end });
    const lesson = (weekday: number, n: number) => Array.from({ length: n }, (_, i) => ({ weekday, periodNo: i + 1, subject: 'Matematik', teachers: [], group: null }));
    const eokul = [p(1, '08:00', '08:40'), p(2, '08:50', '09:30'), p(3, '09:40', '10:20'), p(4, '10:30', '11:10')];
    // Tekli öğretim: günlerin çoğu 3 ders → "3 derslik gün"; özel eğitim sınıfı sayılmaz
    const single = {
      createTeachers: false,
      classes: [
        { name: '9-A', entries: [...lesson(1, 3), ...lesson(2, 3), ...lesson(3, 4)] },
        { name: '9-F', entries: [...lesson(1, 4), ...lesson(2, 4)] },
      ],
      bells: [{ periods: eokul, classNames: ['9-A', '9-F'] }],
      exemptClasses: ['9-F'],
    };
    expect((await owner.post(`${base}/timetable/import/eokul/apply`, single)).json()).toMatchObject({ bellsUpdated: 1, exempt: 1 });
    expectStatus(await owner.post(`${base}/timetable/import/eokul/apply`, single), 200);
    let schedules = (await owner.get(`${base}/bell-schedules`)).json() as { name: string; weekdays: number[]; lessonCount: number; shift: string | null; periods: unknown[] }[];
    expect(schedules.map((s) => [s.name, s.lessonCount, s.periods.length, s.weekdays.length])).toEqual([['3 derslik gün', 3, 3, 0]]);
    let classes = (await owner.get(`${base}/classes`)).json() as { id: string; name: string; bellExempt: boolean; shift: string | null }[];
    expect(classes.find((c) => c.name === '9-F')!.bellExempt).toBe(true);

    // İki farklı saat düzeni: sabahçı / öğlenci
    const noon = [p(1, '12:50', '13:30'), p(2, '13:35', '14:15'), p(3, '14:20', '15:00')];
    expectStatus(
      await owner.post(`${base}/timetable/import/eokul/apply`, {
        createTeachers: false,
        classes: [
          { name: '9-A', entries: lesson(1, 3) },
          { name: '5-A', entries: lesson(1, 2) },
        ],
        bells: [
          { periods: noon, classNames: ['5-A'] },
          { periods: eokul, classNames: ['9-A'] },
        ],
      }),
      200,
    );
    schedules = (await owner.get(`${base}/bell-schedules`)).json() as typeof schedules;
    expect(schedules.find((s) => s.shift === 'afternoon')).toMatchObject({ name: '2 derslik gün · Öğlenci', lessonCount: 2 });
    classes = (await owner.get(`${base}/classes`)).json() as typeof classes;
    expect(classes.find((c) => c.name === '5-A')!.shift).toBe('afternoon');
    expect(classes.find((c) => c.name === '9-A')!.shift).toBe('morning');
    const school = (await owner.get(base)).json() as { settings: { dualShift: boolean } };
    expect(school.settings.dualShift).toBe(true);

    // Panelden: vardiya ve zil hesabı
    const id = (n: string) => classes.find((c) => c.name === n)!.id;
    expectStatus(await owner.post(`${base}/classes/shift`, { classIds: [id('5-A')], shift: 'morning' }), 200);
    expectStatus(await owner.post(`${base}/classes/bell-exempt`, { classIds: [id('9-F')], exempt: false }), 200);
    classes = (await owner.get(`${base}/classes`)).json() as typeof classes;
    expect(classes.find((c) => c.name === '5-A')!.shift).toBe('morning');
    expect(classes.find((c) => c.name === '9-F')!.bellExempt).toBe(false);
  });
});
