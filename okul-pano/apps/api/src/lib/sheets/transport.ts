import { detectHolidayText, tidyName, WEEKDAY_NAMES } from '@okulpano/shared';
import type ExcelJS from 'exceljs';
import { badRequest } from '../errors.ts';
import {
  addListsSheet,
  cellText,
  fold,
  listRule,
  loadWorkbook,
  MAX_IMPORT_ROWS,
  parseDateCell,
  pickSheet,
  toBuffer,
  validations,
  type SheetIssue,
} from '../excel.ts';
import { MONTHS, SUPERVISOR_ALIASES, titleTextOf, weekdayOf } from './duties.ts';
import { tableEnd } from './signatures.ts';
import { clearRows, excelDate, openTemplate, putRow, sheetTitle, takeRow, type RowShape } from './template.ts';

/*
 * Taşımalı eğitim (servis) nöbet çizelgesi, okulların kullandığı aylık düzende:
 * başlık, "AİT OLDUĞU AY", ardından Nöbet Tarihi | Nöbet Günü | Nöbetçi Öğretmen 1 | (İmza) | Nöbetçi Öğretmen 2 |
 * (İmza) | (Nöbetçi Müdür Yard.).
 * Öğretmen sütunu sayısı serbesttir (3. görevli varsa "Nöbetçi Öğretmen 3" eklenebilir).
 */

export interface TransportEntry {
  row: number;
  date: string;
  names: string[];
  /** Öğretmen yerine tatil yazılmışsa ("29 EKİM CUMHURİYET BAYRAMI") */
  holiday: string | null;
  /** Nöbetçi müdür yardımcısı sütunundaki ad (yalnızca karşılaştırmak için; asıl kayıt okul nöbet çizelgesindedir) */
  supervisor: string | null;
}

const DATE_ALIASES = ['nobet tarihi', 'tarih', 'gorev tarihi', 'servis tarihi'];
const DAY_HEADERS = ['nobet gunu', 'gun', 'gunu', 'gunler'];
const TEACHER_RE = /^(nobetci |gorevli |servis )?(ogretmen|ogretmenler|nobetci|gorevli)( adi soyadi)?( \d)?$/;

export async function parseTransportWorkbook(
  data: Buffer,
): Promise<{ sheetName: string; entries: TransportEntry[]; titleText: string; issues: SheetIssue[] }> {
  const wb = await loadWorkbook(data);
  const findHeader = (ws: ExcelJS.Worksheet) => {
    for (let r = 1; r <= Math.min(ws.rowCount, 10); r++) {
      let dateCol: number | undefined;
      let supCol: number | undefined;
      let dayCol: number | undefined;
      const teacherCols: number[] = [];
      ws.getRow(r).eachCell((cell, col) => {
        const text = fold(cellText(cell.value));
        if (dateCol === undefined && DATE_ALIASES.includes(text)) dateCol = col;
        else if (dayCol === undefined && DAY_HEADERS.includes(text)) dayCol = col;
        else if (TEACHER_RE.test(text) && !teacherCols.includes(col)) teacherCols.push(col);
        else if (SUPERVISOR_ALIASES.name.includes(text as never)) supCol = col;
      });
      if (dateCol !== undefined && teacherCols.length) return { row: r, dateCol, dayCol, teacherCols, supCol };
    }
    return null;
  };
  const ws = pickSheet(wb, 'servis', (s) => Boolean(findHeader(s)));
  const header = findHeader(ws);
  if (!header) {
    throw badRequest('Çizelge okunamadı. Şablondaki gibi "Nöbet Tarihi" ve "Nöbetçi Öğretmen 1", "Nöbetçi Öğretmen 2" başlıkları olmalı.');
  }

  const byDate = new Map<string, TransportEntry>();
  const issues: SheetIssue[] = [];
  // Tablonun altındaki imzacılar ve onay tarihi okunmaz: nöbet satırında tarihle birlikte gün adı da vardır
  const hasDate = (r: number) => parseDateCell(ws.getRow(r).getCell(header.dateCol).value) !== null;
  const hasDay = (r: number) => header.dayCol !== undefined && hasDate(r) && weekdayOf(cellText(ws.getRow(r).getCell(header.dayCol).value)) !== null;
  const rows = Array.from({ length: Math.max(0, ws.rowCount - header.row) }, (_, i) => header.row + 1 + i);
  const end = tableEnd(ws, header.row + 1, { isTableRow: rows.some(hasDay) ? hasDay : hasDate, gapEnds: true });
  for (let r = header.row + 1; r <= end; r++) {
    const row = ws.getRow(r);
    const dateCell = row.getCell(header.dateCol).value;
    const rawDate = cellText(dateCell);
    // Hafta sonu satırı bütün sütunları kaplar; altındaki açıklamalar da çizelge değildir
    if (/^hafta ?sonu/.test(fold(rawDate))) continue;
    if (rawDate.length > 60) break;
    const cells = header.teacherCols.map((c) => tidyName(cellText(row.getCell(c).value))).filter((n) => n.length >= 2);
    const supText = header.supCol ? tidyName(cellText(row.getCell(header.supCol).value)) : '';
    // Tatil adı öğretmen ya da (okul nöbet çizelgesindeki gibi) müdür yardımcısı sütununa yazılır
    const holiday = [...cells, supText].map((c) => detectHolidayText(c)).find(Boolean) ?? null;
    const supervisor = supText && !detectHolidayText(supText) ? supText : null;
    const names = cells.filter((c) => !detectHolidayText(c));
    if (!rawDate && !names.length) continue;
    const date = parseDateCell(dateCell);
    if (!date) {
      issues.push({ row: r, message: rawDate ? `Tarih anlaşılamadı: "${rawDate}"` : 'Tarih boş' });
      continue;
    }
    if (names.some((n) => n.length > 80)) {
      issues.push({ row: r, message: 'Öğretmen adı çok uzun' });
      continue;
    }
    // Aynı tarih iki kez yazılmışsa sonraki geçerli
    byDate.set(date, { row: r, date, names: [...new Set(names)], holiday, supervisor });
    if (byDate.size > MAX_IMPORT_ROWS) throw badRequest(`Tek seferde en fazla ${MAX_IMPORT_ROWS} gün aktarılabilir.`);
  }
  return {
    sheetName: ws.name,
    entries: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    titleText: titleTextOf(ws, header.row),
    issues,
  };
}

/** Ayın hafta içi günleri (YYYY-AA-GG) */
export function monthSchoolDays(year: number, month: number, weekdays = [1, 2, 3, 4, 5]): { date: string; weekday: number }[] {
  const out: { date: string; weekday: number }[] = [];
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  for (let d = 1; d <= count; d++) {
    const weekday = ((new Date(Date.UTC(year, month - 1, d)).getUTCDay() + 6) % 7) + 1;
    if (weekdays.includes(weekday)) out.push({ date: `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`, weekday });
  }
  return out;
}

/**
 * Şablon / dışa aktarma. Görünüm `assets/sheets/servis-nobet.xlsx` dosyasından gelir: Nöbet Tarihi | Nöbet Günü |
 * Nöbetçi Öğretmen 1 | İmza | Nöbetçi Öğretmen 2 | İmza | Nöbetçi Müdür Yard., haftalar arasında hafta sonu satırı,
 * altta açıklamalar. Dönem, tatil ve müdür yardımcısı kuralları okul nöbet çizelgesiyle aynıdır.
 */
export async function buildTransportWorkbook(opts: {
  schoolName: string;
  teachers: string[];
  year: number;
  month: number;
  /** YYYY-AA-GG -> görevliler; şablonda boş */
  days?: Map<string, string[]>;
  /** YYYY-AA-GG -> müdür yardımcısı */
  supervisors?: Map<string, string>;
  isListed?: (iso: string) => boolean;
  /** YYYY-AA-GG -> tam gün tatil adı: tarih yazılır, müdür yardımcısı yerine tatil adı çıkar */
  holidays?: Map<string, string>;
}): Promise<Buffer> {
  const { wb, ws } = await openTemplate('servis-nobet');
  const slots = Math.max(2, ...[...(opts.days?.values() ?? [])].map((n) => n.length));
  // Bir günde ikiden çok görevli varsa "öğretmen + imza" sütun çifti müdür yardımcısından önce yinelenir
  const source = [1, 2, 3, ...Array.from({ length: slots }, (_, i) => (i ? [6, 7] : [4, 5])).flat(), 8];
  const supCol = source.length;
  const widths = source.map((c) => ws.getColumn(c).width);
  const wide = (r: number): RowShape => {
    const shape = takeRow(ws, r, 8);
    return { ...shape, cells: source.map((c) => structuredClone(shape.cells[c - 1]!)) };
  };
  const [head2, head3, head4, head5, blue, white, weekend, notes, notes2] = [2, 3, 4, 5, 6, 7, 10, 34, 35].map(wide) as [RowShape, RowShape, RowShape, RowShape, RowShape, RowShape, RowShape, RowShape, RowShape];

  // mergeCellsWithoutStyle: birleşen hücreler şablondaki kenar çizgilerini korur
  const title = sheetTitle(opts.schoolName, opts.year, opts.month);
  clearRows(ws, 2);
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  [head2, head3, head4, head5].forEach((shape, i) => putRow(ws, 2 + i, shape, true));
  ws.mergeCellsWithoutStyle(2, 2, 2, supCol);
  ws.getCell('B2').value = `${title.school}\n${title.year} EĞİTİM-ÖĞRETİM YILI\nTAŞIMA VE ÖĞLE YEMEĞİ ÖĞRETMEN NÖBET ÇİZELGESİ`;
  ws.mergeCellsWithoutStyle('B3:B4');
  ws.mergeCellsWithoutStyle(3, 3, 4, supCol);
  ws.getCell('C3').value = MONTHS[opts.month]!;
  for (let i = 0; i < slots; i++) ws.getCell(5, 4 + i * 2).value = `NÖBETÇİ ÖĞRETMEN ${i + 1}`;
  ws.name = MONTHS[opts.month]!;

  // Görevlisi yazılmış gün, ders dönemi dışında kalsa da çizelgede görünür
  const days = monthSchoolDays(opts.year, opts.month).filter((d) => (opts.isListed?.(d.date) ?? true) || opts.days?.has(d.date));
  let r = 6;
  days.forEach((d, i) => {
    putRow(ws, r, i % 2 ? white : blue);
    const row = ws.getRow(r);
    row.getCell(2).value = excelDate(d.date);
    row.getCell(3).value = WEEKDAY_NAMES[d.weekday]!.toLocaleUpperCase('tr-TR');
    (opts.days?.get(d.date) ?? []).forEach((name, k) => (row.getCell(4 + k * 2).value = name));
    row.getCell(supCol).value = opts.holidays?.get(d.date) ?? opts.supervisors?.get(d.date) ?? null;
    r++;
    // Haftanın son satırından sonra hafta sonu satırı
    const next = days[i + 1];
    if (!next || next.weekday <= d.weekday || Date.parse(next.date) - Date.parse(d.date) > 6 * 86400_000) {
      putRow(ws, r, weekend);
      ws.mergeCellsWithoutStyle(r, 2, r, supCol);
      ws.getCell(r, 2).value = 'HAFTASONU TATİLİ';
      r++;
    }
  });
  const last = Math.max(r - 1, 6);
  putRow(ws, r, notes, true);
  putRow(ws, r + 1, notes2);
  ws.mergeCellsWithoutStyle(r, 2, r + 1, supCol);
  // Şablonun baskı ölçeği belirtilmemişti; çizelge tek yatay sayfaya sığdırılır
  Object.assign(ws.pageSetup, { paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 1, printArea: `B2:${ws.getColumn(supCol).letter}${r + 1}` });

  const [teacherRange] = addListsSheet(wb, [opts.teachers]);
  for (let i = 0; i < slots; i++) {
    const col = ws.getColumn(4 + i * 2).letter;
    validations(ws).add(
      `${col}6:${col}${last}`,
      listRule(teacherRange!, 'Öğretmen', {
        allowNew: true,
        error: "Bu isim kadroda yok. İsimler Öğretmen Kadrosu'ndaki gibi ya da kısaltmalı (ör. Y. Demir) yazılabilir.",
      }),
    );
  }
  return toBuffer(wb);
}
