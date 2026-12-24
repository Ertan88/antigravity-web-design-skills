import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { academicYearLabel, academicYearOf } from '@okulpano/shared';
import ExcelJS from 'exceljs';

/*
 * Nöbet çizelgelerinin hazır şablonları (assets/sheets). Yazı tipi, renk, sütun genişliği, imza sütunu ve alttaki
 * açıklamalar şablondan olduğu gibi gelir; kod yalnızca okul adını, eğitim öğretim yılını, ayı ve çizelge
 * satırlarını yazar. Görünüm değişecekse kod değil, şablon dosyası değiştirilir.
 */

const DIR = (() => {
  const here = dirname(fileURLToPath(import.meta.url));
  const dirs = [resolve(here, '../../../assets/sheets'), resolve(here, '../assets/sheets')];
  return dirs.find((d) => existsSync(d)) ?? dirs[0]!;
})();
const files = new Map<string, Buffer>();

export async function openTemplate(name: 'okul-nobet' | 'servis-nobet'): Promise<{ wb: ExcelJS.Workbook; ws: ExcelJS.Worksheet }> {
  let data = files.get(name);
  if (!data) files.set(name, (data = readFileSync(resolve(DIR, `${name}.xlsx`))));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data as unknown as ArrayBuffer);
  wb.creator = 'Okulyayın';
  wb.created = wb.modified = new Date();
  return { wb, ws: wb.worksheets[0]! };
}

/** Başlığın ilk iki bilgisi: büyük harfle okul adı ve ayın eğitim öğretim yılı ("2026-2027") */
export const sheetTitle = (schoolName: string, year: number, month: number) => ({
  school: schoolName.toLocaleUpperCase('tr-TR'),
  year: academicYearLabel(academicYearOf(`${year}-${String(month).padStart(2, '0')}-01`)),
});

export interface RowShape {
  height: number | undefined;
  cells: { style: Partial<ExcelJS.Style>; value: ExcelJS.CellValue }[];
}

/** Bir satırın yüksekliği, hücre biçimleri ve değerleri (1. sütundan `cols` sütununa kadar) */
export function takeRow(ws: ExcelJS.Worksheet, r: number, cols: number): RowShape {
  const row = ws.getRow(r);
  return {
    height: row.height,
    cells: Array.from({ length: cols }, (_, i) => {
      const cell = row.getCell(i + 1);
      // Birleştirilmiş alanın içindeki hücreler baş hücrenin değerini gösterir; yalnızca baş hücreninki alınır
      return { style: structuredClone(cell.style), value: cell.isMerged && cell.master.address !== cell.address ? null : structuredClone(cell.value) };
    }),
  };
}

export function putRow(ws: ExcelJS.Worksheet, r: number, shape: RowShape, withValues = false) {
  const row = ws.getRow(r);
  if (shape.height !== undefined) row.height = shape.height;
  shape.cells.forEach((c, i) => {
    const cell = row.getCell(i + 1);
    cell.style = structuredClone(c.style);
    cell.value = withValues ? structuredClone(c.value) : null;
  });
}

/** `from` satırından sonrasını boşaltır: birleştirmeler çözülür, değer ve biçimler silinir */
export function clearRows(ws: ExcelJS.Worksheet, from: number) {
  for (const range of [...(ws.model.merges ?? [])] as string[]) if (Number(/\d+/.exec(range)![0]) >= from) ws.unMergeCells(range);
  for (let r = from; r <= ws.rowCount; r++) {
    ws.getRow(r).eachCell({ includeEmpty: true }, (cell) => {
      cell.value = null;
      cell.style = {};
    });
  }
}

/** YYYY-AA-GG -> Excel tarihi (gerçek tarih değeri; biçimi hücreden gelir) */
export const excelDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
