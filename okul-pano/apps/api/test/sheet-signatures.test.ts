import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildDutiesWorkbook, parseDutiesWorkbook } from '../src/lib/sheets/duties.ts';
import { buildTransportWorkbook, monthSchoolDays, parseTransportWorkbook } from '../src/lib/sheets/transport.ts';

/* Çizelgenin altındaki imzacılar nöbet, müdür yardımcısı ya da hata olarak okunmaz; tablodaki satırlar eksilmez. */

type Cells = Record<string, string | Date>;
const SIGNERS: [string, (row: number, cols: string[]) => Cells][] = [
  ['ad üstte, unvan altta', (r, [a, b, c]) => ({ [`${a}${r}`]: 'Kemal Aksu', [`${b}${r}`]: 'Derya Güler', [`${c}${r}`]: 'Selim Tan', [`${a}${r + 1}`]: 'Müdür Yardımcısı', [`${b}${r + 1}`]: 'Müdür Yardımcısı', [`${c}${r + 1}`]: 'Okul Müdürü' })],
  ['unvan üstte, ad altta', (r, [a, , c]) => ({ [`${a}${r}`]: 'Müdür Yardımcısı', [`${c}${r}`]: 'Okul Müdürü', [`${a}${r + 1}`]: 'Kemal Aksu', [`${c}${r + 1}`]: 'Selim Tan' })],
  ['ad ve unvan aynı hücrede', (r, [a, , c]) => ({ [`${a}${r}`]: 'Kemal Aksu\nMüdür Yardımcısı', [`${c}${r}`]: 'Selim Tan\nOkul Müdürü' })],
  ['onay yazısı ve tarihiyle', (r, [, b, c]) => ({ [`${c}${r}`]: 'UYGUNDUR', [`${b}${r + 1}`]: new Date(Date.UTC(2026, 11, 1)), [`${c}${r + 1}`]: '01.12.2026', [`${c}${r + 2}`]: 'Selim Tan', [`${c}${r + 3}`]: 'Okul Müdürü' })],
];

async function sign(buf: Buffer, at: number, sheet: number, cols: string[], cells: (row: number, cols: string[]) => Cells, cut = false): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as never);
  const ws = wb.worksheets[sheet]!;
  if (cut) {
    // Açıklamaları olmayan çizelge: tablodan sonrası silinir
    for (let r = ws.rowCount; r >= at - 1; r--) {
      ws.getRow(r).eachCell((c) => c.isMerged && ws.unMergeCells(c.master.address));
      ws.getRow(r).eachCell((c) => (c.value = null));
    }
  }
  for (const [ref, value] of Object.entries(cells(at, cols))) ws.getCell(ref).value = value;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const rowOf = async (buf: Buffer, find: (text: string) => boolean): Promise<{ first: number; count: number }> => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as never);
  const ws = wb.worksheets[0]!;
  let first = 0;
  ws.eachRow((row, r) => row.eachCell((c) => !first && typeof c.text === 'string' && find(c.text) && (first = r)));
  return { first, count: ws.rowCount };
};

const areas = ['Zemin Kat', '1. Kat', '2. Kat', 'Bahçe', 'Kantin'];
const names = ['Ayşe Demir', 'Ali Kaya', 'Fatma Aydın', 'Mehmet Öztürk', 'Zeynep Arslan'];
const listed = monthSchoolDays(2026, 12);
const supervisors = new Map(listed.map((d) => [d.date, 'Kemal Aksu']));
const base = { schoolName: 'Örnek Anadolu Lisesi', teachers: names, year: 2026, month: 12, supervisors };
const duties = () =>
  buildDutiesWorkbook({ ...base, areas, weekdays: [1, 2, 3, 4, 5], days: new Map([1, 2, 3, 4, 5].map((d) => [d, areas.map((area, i) => ({ area, teacherName: names[(i + d) % 5]! }))])) });
const transport = () => buildTransportWorkbook({ ...base, days: new Map(listed.map((d, i) => [d.date, [names[i % 5]!, names[(i + 1) % 5]!]])) });

describe('çizelgenin altındaki imzacılar', () => {
  it.each(SIGNERS)('okul nöbet çizelgesi: %s', async (_name, cells) => {
    const buf = await duties();
    const plain = await parseDutiesWorkbook(buf);
    expect(plain.entries).toHaveLength(25);
    expect(plain.issues).toEqual([]);
    const notes = await rowOf(buf, (x) => /geçerlidir|^1 \./.test(x));
    expect(notes.first).toBeGreaterThan(38);
    for (const [at, cut] of [[notes.count + 2, false], [notes.first + 1, true], [notes.first, true]] as const) {
      const signed = await parseDutiesWorkbook(await sign(buf, at, 0, ['D', 'E', 'H'], cells, cut));
      expect({ ...signed, titleText: '' }, `satır ${at}`).toEqual({ ...plain, titleText: '' });
    }
  });

  it.each(SIGNERS)('servis nöbet çizelgesi: %s', async (_name, cells) => {
    const buf = await transport();
    const plain = await parseTransportWorkbook(buf);
    expect(plain.entries).toHaveLength(listed.length);
    expect(plain.issues).toEqual([]);
    const notes = await rowOf(buf, (x) => x.startsWith('TAŞIMA NÖBETİNDE'));
    expect(notes.first).toBeGreaterThan(30);
    for (const [at, cut] of [[notes.count + 2, false], [notes.first + 1, true], [notes.first, true]] as const) {
      // İmzacılar tarih sütununa da yazılabilir
      for (const cols of [['D', 'F', 'H'], ['B', 'D', 'H']]) {
        const signed = await parseTransportWorkbook(await sign(buf, at, 0, cols, cells, cut));
        expect(signed.entries, `satır ${at} ${cols}`).toEqual(plain.entries);
        expect(signed.issues).toEqual([]);
      }
    }
  });

  const book = async (rows: (string | null)[][]) => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Nöbet').addRows(rows);
    return Buffer.from(await wb.xlsx.writeBuffer());
  };

  it('günler tablosu: son nöbet satırı kalır, hemen altındaki imzacılar okunmaz', async () => {
    const table = [
      ['Nöbet Yeri', 'Pazartesi', 'Salı', 'Çarşamba'],
      ['Bahçe', 'Ayşe Demir', 'Ali Kaya', 'Fatma Aydın'],
      ['Nöbetçi Müdür Yardımcısı', 'Kemal Aksu', 'Derya Güler', 'Kemal Aksu'],
      ['Kantin', 'Ali Kaya', null, null],
    ];
    const plain = await parseDutiesWorkbook(await book(table));
    expect(plain.entries).toHaveLength(7);
    for (const tail of [
      [['Kemal Aksu', null, 'Selim Tan'], ['Müdür Yardımcısı', null, 'Okul Müdürü']],
      [[], ['Kemal Aksu', null, 'Selim Tan'], ['Müdür Yardımcısı', null, 'Okul Müdürü']],
      [['Müdür Yardımcısı', null, 'Okul Müdürü'], ['Kemal Aksu', null, 'Selim Tan']],
    ]) {
      const signed = await parseDutiesWorkbook(await book([...table, ...tail]));
      expect(signed.entries).toEqual(plain.entries);
      expect(signed.issues).toEqual([]);
    }
  });

  it('uzun liste: gün yalnızca ilk satırdaysa son günün satırları kalır; tablodaki gerçek hata yine bildirilir', async () => {
    const table = [
      ['Gün', 'Nöbet Yeri', 'Nöbetçi Öğretmen'],
      ['Pazartesi', 'Bahçe', 'Ayşe Demir'],
      [null, 'Kantin', 'Ali Kaya'],
      ['Salı', 'Bahçe', 'Fatma Aydın'],
      [null, 'Kantin', 'Zeynep Arslan'],
      [null, 'Yeni Bina', 'Mehmet Öztürk'],
    ];
    const signed = await parseDutiesWorkbook(await book([...table, [], [null, 'Derya Güler', 'Kemal Aksu'], [null, 'Müdür Yardımcısı', 'Okul Müdürü']]));
    expect(signed.entries).toHaveLength(5);
    expect(signed.issues).toEqual([]);
    const faulty = await parseDutiesWorkbook(await book([...table, [null, null, 'Hasan Er']]));
    expect(faulty.issues).toEqual([{ row: 7, message: 'Nöbet yeri boş' }]);
  });
});
