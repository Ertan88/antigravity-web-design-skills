import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

/*
 * İşletmelerde mesleki eğitim formları (PDF). Her form A5 ölçüsünde çizilir. Kâğıt okulun seçimidir (FORM_PAPERS):
 * bir A4'e iki form (ortadan kesilir), her form tek başına A4'te (büyütülür) ya da A5 kâğıtta. Günlük rehberlik formu
 * ve aylık rehberlik raporu A5 dikey, aylık devam çizelgesi A5 yataydır. Türkçe karakterler için yazı tipi gömülür
 * (Liberation, SIL OFL). Yazdırırken ölçek "Gerçek boyut" olmalıdır.
 */

const PT = 72 / 25.4; // 1 mm
const A4_LONG = 297 * PT;
const A4_SHORT = 210 * PT;
const A5_LONG = A4_SHORT; // 210 mm
const A5_SHORT = A4_LONG / 2; // 148,5 mm

const fontDir = (() => {
  const here = dirname(fileURLToPath(import.meta.url));
  // Kaynak: src/lib -> ../../assets, derlenmiş: dist -> ../assets
  return [resolve(here, '../../assets/fonts'), resolve(here, '../assets/fonts')].find((d) => existsSync(d)) ?? resolve(here, '../../assets/fonts');
})();

type Doc = PDFKit.PDFDocument;

function newDoc(layout: 'portrait' | 'landscape', title: string): Doc {
  const doc = new PDFDocument({ size: 'A4', layout, margin: 0, autoFirstPage: false, info: { Title: title, Creator: 'Okul Yayın' } });
  doc.registerFont('sans', `${fontDir}/LiberationSans-Regular.ttf`);
  doc.registerFont('sans-b', `${fontDir}/LiberationSans-Bold.ttf`);
  doc.registerFont('sans-i', `${fontDir}/LiberationSans-Italic.ttf`);
  doc.registerFont('sans-bi', `${fontDir}/LiberationSans-BoldItalic.ttf`);
  doc.registerFont('serif', `${fontDir}/LiberationSerif-Regular.ttf`);
  doc.registerFont('serif-b', `${fontDir}/LiberationSerif-Bold.ttf`);
  return doc;
}

function toBuffer(doc: Doc): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const parts: Buffer[] = [];
    doc.on('data', (c: Buffer) => parts.push(c));
    doc.on('end', () => ok(Buffer.concat(parts)));
    doc.on('error', fail);
    doc.end();
  });
}

/** İki A5'i ayıran kesik çizgi ve makas işareti */
function cutLine(doc: Doc, vertical: boolean) {
  doc.save().lineWidth(0.4).strokeColor('#9a9a9a').dash(3, { space: 3 });
  if (vertical) doc.moveTo(A4_LONG / 2, 8).lineTo(A4_LONG / 2, A4_SHORT - 8).stroke();
  else doc.moveTo(8, A4_LONG / 2).lineTo(A4_SHORT - 8, A4_LONG / 2).stroke();
  doc.undash().restore();
}

/**
 * Kâğıt: "a5x2" bir A4'e iki A5 form (ortadan kesilir; varsayılan), "a4" her form tek başına A4'te (A5 düzeni √2
 * büyütülür), "a5" her form tek başına A5 kâğıtta.
 */
export const FORM_PAPERS = ['a5x2', 'a4', 'a5'] as const;
export type FormPaper = (typeof FORM_PAPERS)[number];

/**
 * Formları sayfalara dizer. `formLandscape`: A5 form yatay mı (devam çizelgesi) dikey mi (rapor, günlük form). Çizim her
 * zaman A5 ölçüsünde yapılır; A4'te ölçeklenir.
 */
async function sheets<T>(items: T[], formLandscape: boolean, paper: FormPaper, title: string, draw: (doc: Doc, item: T, x: number, y: number) => void) {
  const doc = newDoc(formLandscape ? 'portrait' : 'landscape', title);
  const a5: [number, number] = formLandscape ? [A5_LONG, A5_SHORT] : [A5_SHORT, A5_LONG];
  if (paper === 'a5x2') {
    // A5 dikey formlar A4 yatayda yan yana; A5 yatay formlar A4 dikeyde alt alta
    const sideBySide = !formLandscape;
    for (let i = 0; i < items.length; i += 2) {
      doc.addPage({ size: sideBySide ? [A4_LONG, A4_SHORT] : [A4_SHORT, A4_LONG], margin: 0 });
      draw(doc, items[i]!, 0, 0);
      if (items[i + 1]) draw(doc, items[i + 1]!, sideBySide ? A5_SHORT : 0, sideBySide ? 0 : A5_SHORT);
      cutLine(doc, sideBySide);
    }
  } else {
    const k = paper === 'a4' ? Math.SQRT2 : 1;
    for (const item of items) {
      doc.addPage({ size: [a5[0] * k, a5[1] * k], margin: 0 });
      doc.save();
      if (k !== 1) doc.transform(k, 0, 0, k, 0, 0);
      draw(doc, item, 0, 0);
      doc.restore();
    }
  }
  if (!items.length) {
    doc.addPage({ size: 'A4', margin: 0 });
    doc.font('sans').fontSize(11).text('Yazdırılacak form yok.', 40, 40);
  }
  return toBuffer(doc);
}

const up = (s: string | null | undefined) => (s ?? '').toLocaleUpperCase('tr-TR');

/* ---------- Günlük rehberlik formu (A5 dikey) ---------- */

export interface DailyForm {
  /** "OKUL ADI PROGRAM" */
  schoolLine: string;
  business: string;
  students: number;
  responsible: number;
  address: string;
  area: string;
  /** GG.AA.YYYY */
  date: string;
  contact: string;
  teacher: string;
  manager: string;
}

function drawDaily(doc: Doc, f: DailyForm, ox: number, oy: number) {
  const m = 9 * PT;
  const x = ox + m;
  const y = oy + 8 * PT;
  const w = A5_SHORT - 2 * m;
  const h = A5_LONG - 16 * PT;
  const pad = 8;
  const lw = 0.9;
  doc.lineWidth(lw).strokeColor('#000').fillColor('#000');
  doc.rect(x, y, w, h).stroke();
  const hline = (yy: number) => doc.moveTo(x, yy).lineTo(x + w, yy).stroke();

  // Başlık
  let cy = y + 7;
  doc.font('sans-b').fontSize(9.2);
  doc.text('İŞLETMELERDE MESLEKİ EĞİTİM GÜNLÜK REHBERLİK FORMU', x + pad, cy, { width: w - 2 * pad, align: 'center' });
  cy = doc.y + 3;
  doc.text(up(f.schoolLine), x + pad, cy, { width: w - 2 * pad, align: 'center' });
  cy = doc.y + 6;
  hline(cy);

  // Bilgiler
  const labelW = 150;
  const rows: [string, string][] = [
    ['İşletmenin Adı / Öğrenci Sayısı', `${up(f.business)} / ${f.students}`],
    ['İzlemede Sorumlu Olduğu Öğrenci Sayısı', String(f.responsible)],
    ['İşletme Adresi', f.address],
    ['Meslek Alan/Dalı', up(f.area)],
    ['Görev Tarihi', f.date],
  ];
  cy += 6;
  for (const [label, value] of rows) {
    doc.font('sans').fontSize(8.2).text(label, x + pad, cy, { width: labelW - 4 });
    const lh = doc.y - cy;
    doc.text(':', x + pad + labelW, cy);
    doc.font('sans-b').fontSize(8.2).text(value || '', x + pad + labelW + 8, cy, { width: w - 2 * pad - labelW - 8 });
    cy = Math.max(cy + lh, doc.y) + 4;
  }
  cy += 2;
  hline(cy);

  // Alt bölümler aşağıdan yukarıya: açıklama, imzalar
  const noteH = 62;
  const sigH = 92;
  const noteY = y + h - noteH;
  const sigY = noteY - sigH;
  hline(sigY);
  hline(noteY);

  // Gövde
  doc.font('sans-b').fontSize(8.6).text('Aylık Rehberlik Formuna Göre :', x + pad, cy + 7, { underline: true });
  const bodyTop = doc.y + 6;
  const prompts = [
    'İşletmede mesleki eğitim gören öğrencilerin eğitimini olumsuz yönde etkileyen hususlar : (varsa yazınız)',
    'Belirlenen aksaklıklarla ilgili yapılan rehberlik ve alınan önlemler :',
    'Aylık Rehberlik formunda belirtilmesinde yarar görülen hususlar:',
  ];
  const step = (sigY - bodyTop) / prompts.length;
  prompts.forEach((p, i) => doc.font('sans').fontSize(8.2).text(p, x + pad + 12, bodyTop + i * step, { width: w - 2 * pad - 12 }));

  // İmzalar
  const colW = w / 3;
  const sig: [string, string][] = [
    ['İşletme Eğitim Yetkilisi', f.contact],
    ['Koordinatör Öğretmen', f.teacher],
    ['Koordinatör Müdür Yardımcısı', f.manager],
  ];
  sig.forEach(([title, name], i) => {
    const sx = x + i * colW + 2;
    doc.font('sans').fontSize(8).text(title, sx, sigY + 12, { width: colW - 4, align: 'center' });
    doc.font('sans-b').fontSize(8).text(name || ' ', sx, sigY + 32, { width: colW - 4, align: 'center' });
    doc.font('sans').fontSize(8).text('İmza/Kaşe', sx, sigY + 52, { width: colW - 4, align: 'center' });
  });

  // Açıklama
  doc.font('sans').fontSize(7.2);
  doc.text(
    "AÇIKLAMALAR : Bu form koordinatör öğretmen tarafından her görev haftası başında koordinatör Md. Yrd.'ndan alınır. Görev sonrasında okula geldiği gün içinde imzaları tamamlanmış olarak Koordinatör Md. Yrd.'na teslim edilir.",
    x + pad,
    noteY + 6,
    { width: w - 2 * pad },
  );
  doc.text('Bu form "Aylık Rehberlik Formu"nun doldurulmasında esas alınır ve rapora eklenir.', x + pad, doc.y + 4, { width: w - 2 * pad });
}

export const dailyFormsPdf = (forms: DailyForm[], paper: FormPaper = 'a5x2') => sheets(forms, false, paper, 'Günlük rehberlik formu', drawDaily);

/* ---------- Aylık devam-devamsızlık bildirim çizelgesi (A5 yatay, MEB formu) ---------- */

export interface AttendanceStudent {
  name: string;
  no: string;
  /** "BİLİŞİM TEKNOLOJİLERİ / Yazılım Geliştirme" */
  area: string;
  className: string;
  /** Her gün için sabah ve öğle: yazılacak harf (O, T, İ, H, R, D) */
  cells: [string, string][];
  /** Her gün için sabah ve öğle: işletme günü değilse gri (hafta sonu, okul, tatil, işletmede olmadığı gün) */
  gray: [boolean, boolean][];
  excused: string;
  unexcused: string;
}

export interface AttendanceForm {
  /** Okul adı (türüyle) ve program */
  school: string;
  business: string;
  phone: string;
  email: string;
  /** "2026/Ekim" */
  month: string;
  /** "01.Ekim.2026 - 31.Ekim.2026" */
  period: string;
  daysInMonth: number;
  /** Belgenin düzenlendiği tarih (GG.AA.YYYY ya da boş) */
  issued: string;
  /** İşletme adına imzalayan (yetkili ya da usta öğretici) */
  businessSigner: string;
  /** Koordinatör öğretmen; null ise imza yeri yok (okul ayarı) */
  teacher: string | null;
  manager: string;
  students: AttendanceStudent[];
}

/** Bir çizelgeye sığan en çok öğrenci; fazlası sonraki çizelgede aynı başlıkla */
export const ATTENDANCE_ROWS = 8;

const ATT_TITLE = 'İŞLETMELERDE MESLEK EĞİTİMİ GÖREN ÖĞRENCİLERİN AYLIK DEVAM DEVAMSIZLIK BİLDİRİM ÇİZELGESİ';
const ATT_NOTE =
  'Bu çizelge, işletme tarafından tutulacak, öğrencinin işletmede bulunması gereken günlere ait devamsızlık durumları ilgili sütunda, yanda gösterilen uygun sembolle belirlenecektir. (İ), (H), (R) sembolleri ile gösterilen devamsızlıklar toplamı özürlü devamsızlık sütununa yazılacaktır.';
const ATT_SYMBOLS: [string, string][] = [
  ['1- (İ) İzinli', '5- (D) Özürsüz Devamsız'],
  ['2- (H) Hasta Sevkli', '6- (S) Sabah'],
  ['3- (R) Raporlu', '7- (Ö) Öğle'],
  ['4- (T) Resmî Tatil', '8- (X) İşletmede'],
];

function drawAttendance(doc: Doc, f: AttendanceForm, ox: number, oy: number) {
  const mx = 8 * PT;
  const x = ox + mx;
  const w = A5_LONG - 2 * mx;
  const top = oy + 6.5 * PT;
  const bottom = oy + A5_SHORT - 6.5 * PT;
  doc.lineWidth(0.6).strokeColor('#000').fillColor('#000');
  const r2 = (v: number) => Math.round(v * 2) / 2;
  const cell = (cx: number, cy: number, cw: number, ch: number) => doc.rect(cx, cy, cw, ch).stroke();
  /** Kutunun ortasına yazı; sığmazsa yazı küçülür */
  const ctext = (s: string, cx: number, cy: number, cw: number, ch: number, font = 'sans', size = 6.5, align: 'center' | 'left' = 'center') => {
    if (!s) return;
    let sz = size;
    doc.font(font).fontSize(sz);
    while (sz > 3.6 && (doc.heightOfString(s, { width: cw - 3 }) > ch - 1 || s.split(/\s+/).some((wd) => doc.widthOfString(wd) > cw - 3))) {
      sz -= 0.2;
      doc.fontSize(sz);
    }
    const th = doc.heightOfString(s, { width: cw - 3 });
    doc.text(s, cx + 1.5, cy + (ch - th) / 2 + 0.4, { width: cw - 3, align, lineBreak: true, lineGap: -0.4 });
  };
  const gray = (cx: number, cy: number, cw: number, ch: number, color = '#c4c4c4') => doc.save().fillColor(color).rect(cx, cy, cw, ch).fill().restore();

  // Başlık
  doc.font('sans-b').fontSize(8.4).text(ATT_TITLE, x, top, { width: w, align: 'center' });
  let cy = r2(doc.y + 3);

  // Sütunlar: Adı Soyadı · No · Alan/Dalı · Sınıfı · Günler (S/Ö) · 1–31 · Özürlü · Özürsüz
  const nameW = 76;
  const noW = 18;
  const areaW = 86;
  const clsW = 26;
  const halfW = 17;
  const stuW = nameW + noW + areaW + clsW;
  const totMin = 19;
  const dayW = Math.floor(((w - stuW - halfW - totMin * 2) / 31) * 4) / 4;
  const totW = (w - stuW - halfW - dayW * 31) / 2;
  const dayX = (i: number) => x + stuW + halfW + i * dayW;
  const totX = dayX(31);
  const col = { name: x, no: x + nameW, area: x + nameW + noW, cls: x + nameW + noW + areaW, half: x + stuW };

  // Üst tablo: Okul/Kurumun Adı | İşletmenin (Adı, Telefonu ve Faksı, e-Posta adresi, Ay, Tarih)
  const h1 = 10;
  const h2 = 10;
  const h3 = 20;
  const rightW = w - stuW;
  const seg: [string, string, number][] = [
    ['Adı', up(f.business), 0.34],
    ['Telefonu ve Faksı', f.phone, 0.19],
    ['e-Posta adresi', f.email, 0.21],
    ['Ay', f.month, 0.12],
    ['Tarih', f.issued, 0.14],
  ];
  cell(x, cy, stuW, h1);
  ctext('Okul/Kurumun Adı', x, cy, stuW, h1, 'sans-b', 6.6);
  cell(x + stuW, cy, rightW, h1);
  ctext('İşletmenin', x + stuW, cy, rightW, h1, 'sans-b', 6.6);
  cell(x, cy + h1, stuW, h2);
  ctext('Adı', x, cy + h1, stuW, h2, 'sans-b', 6.2);
  cell(x, cy + h1 + h2, stuW, h3);
  ctext(up(f.school), x, cy + h1 + h2, stuW, h3, 'sans-b', 6.4);
  let sx = x + stuW;
  seg.forEach(([label, value, ratio], i) => {
    const sw = i === seg.length - 1 ? x + w - sx : r2(rightW * ratio);
    cell(sx, cy + h1, sw, h2);
    ctext(label, sx, cy + h1, sw, h2, 'sans-b', 6.2);
    cell(sx, cy + h1 + h2, sw, h3);
    ctext(value, sx, cy + h1 + h2, sw, h3, 'sans-b', 6.4);
    sx += sw;
  });
  cy += h1 + h2 + h3;

  // Dönem satırı: Öğrencinin | 01.Ekim.2026 - 31.Ekim.2026 | Toplam Devamsız
  const h4 = 11;
  const h5 = 13;
  cell(x, cy, stuW, h4);
  ctext('Öğrencinin', x, cy, stuW, h4, 'sans-b', 6.6);
  cell(col.half, cy, halfW + dayW * 31, h4);
  ctext(f.period, col.half, cy, halfW + dayW * 31, h4, 'sans-b', 7.2);
  cell(totX, cy, totW * 2, h4);
  ctext('Toplam Devamsız', totX, cy, totW * 2, h4, 'sans-b', 5.6);
  cy += h4;
  const heads: [string, number, number][] = [
    ['Adı Soyadı', col.name, nameW],
    ['No', col.no, noW],
    ['Alan/Dalı', col.area, areaW],
    ['Sınıfı', col.cls, clsW],
    ['Günler', col.half, halfW],
  ];
  for (const [t, hx, hw] of heads) {
    cell(hx, cy, hw, h5);
    ctext(t, hx, cy, hw, h5, 'sans-b', 6.2);
  }
  for (let i = 0; i < 31; i++) {
    if (i >= f.daysInMonth) gray(dayX(i), cy, dayW, h5, '#a9a9a9');
    cell(dayX(i), cy, dayW, h5);
    ctext(String(i + 1), dayX(i), cy, dayW, h5, 'sans-b', 5.6);
  }
  cell(totX, cy, totW, h5);
  ctext('Özürlü', totX, cy, totW, h5, 'sans-b', 5);
  cell(totX + totW, cy, totW, h5);
  ctext('Özürsüz', totX + totW, cy, totW, h5, 'sans-b', 5);
  cy += h5;

  // Alt bölüm (MEB formundaki gibi tek satır): imzalar, açıklama, semboller
  const sigH = 60;
  const sigY = r2(bottom - sigH);

  // Öğrenci satırları (her öğrenci için S ve Ö); en az bir satır
  const n = Math.max(1, f.students.length);
  const rowH = Math.min(17, Math.floor(((sigY - 4 - cy) / (n * 2)) * 2) / 2);
  for (let r = 0; r < n; r++) {
    const s = f.students[r];
    const bh = rowH * 2;
    for (const [, hx, hw] of heads.slice(0, 4)) cell(hx, cy, hw, bh);
    if (s) {
      ctext(s.name, col.name, cy, nameW, bh, 'sans-b', 6.4, 'left');
      ctext(s.no, col.no, cy, noW, bh, 'sans', 6.2);
      ctext(s.area, col.area, cy, areaW, bh, 'sans', 5.4);
      ctext(s.className, col.cls, cy, clsW, bh, 'sans', 6);
    }
    (['S', 'Ö'] as const).forEach((half, hi) => {
      const ry = cy + hi * rowH;
      cell(col.half, ry, halfW, rowH);
      ctext(half, col.half, ry, halfW, rowH, 'sans-b', 6);
      for (let i = 0; i < 31; i++) {
        if (i >= f.daysInMonth) gray(dayX(i), ry, dayW, rowH, '#a9a9a9');
        else if (s?.gray[i]?.[hi]) gray(dayX(i), ry, dayW, rowH);
        cell(dayX(i), ry, dayW, rowH);
        const v = s?.cells[i]?.[hi] ?? '';
        if (v) ctext(v, dayX(i), ry, dayW, rowH, 'sans-b', 6);
      }
    });
    cell(totX, cy, totW, bh);
    cell(totX + totW, cy, totW, bh);
    if (s) {
      ctext(s.excused, totX, cy, totW, bh, 'sans-b', 7);
      ctext(s.unexcused, totX + totW, cy, totW, bh, 'sans-b', 7);
    }
    cy += bh;
  }

  // Alt satır (MEB formundaki gibi yan yana): İşletme Eğitim Yetkilisi · Koordinatör Öğretmen (okul ayarı) · İncelendi ·
  // açıklama · semboller. Sıkışmasın diye açıklama ve sembollere yeterli genişlik verilir; imzalar kalan yeri paylaşır.
  const sigs: { title: string; name: string; sub: string }[] = [
    { title: 'İşletme Eğitim Yetkilisi', name: f.businessSigner, sub: 'Kaşe - İmza' },
    ...(f.teacher !== null ? [{ title: 'Koordinatör Öğretmen', name: f.teacher, sub: 'İmza' }] : []),
    { title: 'İncelendi', name: f.manager, sub: 'İmza' },
  ];
  const noteW = r2(w * 0.205);
  const symW = r2(w * 0.265);
  const sw = (w - noteW - symW) / sigs.length;
  sigs.forEach((g, i) => {
    const gx = x + i * sw;
    cell(gx, sigY, sw, sigH);
    doc.font('sans-b').fontSize(7).text(g.title, gx + 2, sigY + 5, { width: sw - 4, align: 'center' });
    doc.font('sans').fontSize(6.6).text('__/__/____', gx, sigY + 16, { width: sw, align: 'center' });
    doc.font('sans-b').fontSize(6.6).text(g.name || ' ', gx + 3, sigY + 27, { width: sw - 6, align: 'center', height: 9, ellipsis: true });
    doc.font('sans').fontSize(6.4).text(g.sub, gx, sigY + sigH - 11, { width: sw, align: 'center' });
  });
  const nx = x + sw * sigs.length;
  cell(nx, sigY, noteW, sigH);
  // Açıklama kutuya sığana kadar küçülür (en çok 5,6 nk)
  let ns = 5.6;
  doc.font('sans').fontSize(ns);
  while (ns > 4.4 && doc.heightOfString(ATT_NOTE, { width: noteW - 6, lineGap: 0.2 }) > sigH - 5) {
    ns -= 0.1;
    doc.fontSize(ns);
  }
  const nh = doc.heightOfString(ATT_NOTE, { width: noteW - 6, lineGap: 0.2 });
  doc.text(ATT_NOTE, nx + 3, sigY + (sigH - nh) / 2, { width: noteW - 6, lineGap: 0.2 });
  const yx = nx + noteW;
  cell(yx, sigY, symW, sigH);
  doc.font('sans-b').fontSize(6.2).text('Devamsızlığın Gösterileceği Semboller', yx + 2, sigY + 5, { width: symW - 4, align: 'center' });
  const colW = (symW - 8) / 2;
  ATT_SYMBOLS.forEach(([a, b], i) => {
    const yy = sigY + 18 + i * 9.5;
    doc.font('sans').fontSize(5.9).text(a, yx + 4, yy, { width: colW + 6, lineBreak: false });
    if (b) doc.text(b, yx + 4 + colW + 2, yy, { width: colW, lineBreak: false });
  });
}

export const attendanceFormsPdf = (forms: AttendanceForm[], paper: FormPaper = 'a5x2') =>
  sheets(forms, true, paper, 'Aylık devam devamsızlık bildirim çizelgesi', drawAttendance);

/* ---------- Aylık rehberlik rapor formu (A5 dikey, MEB formu) ---------- */

export interface ReportForm {
  /** Okul adı (türüyle) ve program */
  school: string;
  /** "İLÇE/İL" */
  place: string;
  /** "BİLİŞİM TEKNOLOJİLERİ ALANI" */
  area: string;
  business: string;
  address: string;
  /** İşletme adına imzalayan (yetkili ya da usta öğretici) */
  businessSigner: string;
  teacher: string;
  /** Görev tarihleri (GG.AA.YYYY) */
  dates: string[];
  /** Sorular ve değerlendirme sütunu: yazı ya da rehberlik konuları listesi */
  sections: { title: string; items: { text: string; answer: string | string[] }[] }[];
  /** D bölümü başlığı ve alttaki açıklama */
  dTitle: string;
  note: string;
}

const REPORT_TITLE = 'İŞLETMELERDE MESLEKİ EĞİTİM KOORDİNATÖRLERİNİN İŞLETMEYE YAPACAĞI AYLIK REHBERLİK RAPOR FORMU';

function drawReport(doc: Doc, f: ReportForm, ox: number, oy: number) {
  const m = 7 * PT;
  const x = ox + m;
  const y = oy + 6.5 * PT;
  const w = A5_SHORT - 2 * m;
  const h = A5_LONG - 13 * PT;
  const pad = 6;
  const iw = w - 2 * pad;
  doc.lineWidth(0.7).strokeColor('#000').fillColor('#000');
  doc.rect(x, y, w, h).stroke();
  const hline = (yy: number, x1 = x, x2 = x + w) => doc.moveTo(x1, yy).lineTo(x2, yy).stroke();
  const vline = (xx: number, y1: number, y2: number) => doc.moveTo(xx, y1).lineTo(xx, y2).stroke();

  // Başlık
  doc.font('sans-b').fontSize(7.6).text(REPORT_TITLE, x + pad + 6, y + 4, { width: iw - 12, align: 'center' });
  let cy = doc.y + 3;
  hline(cy);

  // Okul ve yer
  doc.font('sans').fontSize(7).text(up(f.school), x + pad, cy + 5, { width: iw, align: 'center' });
  if (f.place) doc.text(up(f.place), x + pad, doc.y + 1, { width: iw - 8, align: 'right' });
  cy = doc.y + 4;

  // Giriş metni
  doc.font('sans').fontSize(6.9);
  doc.text('Okul / Kurumumuz', x + pad + 40, cy, { continued: true }).font('sans-b').text(`   ${up(f.area) || '………………………… ALANI'}`);
  doc.font('sans').text(
    'öğrencilerinin, meslek eğitimi gördüğü işletmede yapmış olduğum bir aylık koordinatörlük görevlerim sırasında tespit ettiğim hususlar aşağıda belirtilmiştir.',
    x + pad,
    doc.y + 1.5,
    { width: iw },
  );
  const introEnd = doc.y;
  doc.text('Bilgilerinizi ve gereğini arz ederim.', x + pad + 40, introEnd + 3);

  // İşletme (solda) ve görev tarihleri (sağda)
  const rightW = 74;
  const leftW = iw - rightW - 8;
  const top = doc.y + 4;
  doc.font('sans').fontSize(6.6).text('İŞLETMENİN ADI / ADRESİ :', x + pad, top, { width: leftW });
  doc.font('sans-b').fontSize(6.9).text(up(f.business), x + pad, doc.y + 1.5, { width: leftW });
  doc.font('sans').fontSize(6.5).text(f.address || ' ', x + pad, doc.y + 1, { width: leftW });
  const leftEnd = doc.y;
  const rx = x + w - pad - rightW;
  doc.font('sans').fontSize(6.8).text('GÖREV TARİHLERİ :', rx, introEnd - 1, { width: rightW, align: 'center', underline: true });
  let dy = doc.y + 2;
  const dates = f.dates.length ? f.dates : ['…. / …. / ……', '…. / …. / ……', '…. / …. / ……', '…. / …. / ……'];
  for (const d of dates) {
    doc.font('sans').fontSize(6.8).text(d, rx, dy, { width: rightW, align: 'center' });
    dy = doc.y + 1.5;
  }

  // İmzalar: İşletme Eğitim Sorumlusu · Koordinatör Öğretmen (imza için boşluk bırakılır)
  const sigTop = Math.max(leftEnd, dy) + 6;
  const half = iw / 2;
  const sig = (cx: number, title: string, name: string) => {
    doc.font('sans').fontSize(6.8).text(title, cx, sigTop, { width: half, align: 'center' });
    doc.font('sans-b').fontSize(6.8).text(name || ' ', cx, doc.y + 1.5, { width: half, align: 'center' });
    doc.font('sans').fontSize(6.6).text('İmza/Kaşe', cx, sigTop + 32, { width: half, align: 'center' });
  };
  sig(x + pad, 'İşletme Eğitim Sorumlusu', f.businessSigner);
  sig(x + pad + half, 'Koordinatör Öğretmen', f.teacher);
  const tTop = sigTop + 44;

  // Sorular tablosu
  const qW = Math.round(w * 0.62 * 2) / 2;
  const ax = x + qW;
  const aW = w - qW;
  const fs = 5.9;
  const hdrH = 13;
  const noteH = 11;
  type Row = { kind: 'head' | 'item' | 'd'; text: string; answer: string | string[]; group: number };
  const rows: Row[] = [];
  for (const s of f.sections) {
    rows.push({ kind: 'head', text: s.title, answer: '', group: rows.length });
    s.items.forEach((it, i) => rows.push({ kind: 'item', text: `${i + 1}. ${it.text}`, answer: it.answer, group: i === 0 ? rows.length - 1 : rows.length }));
  }
  rows.push({ kind: 'd', text: f.dTitle, answer: '', group: rows.length });
  const textH = (r: Row) => {
    doc.font(r.kind === 'item' ? 'sans' : 'sans-b').fontSize(fs);
    return doc.heightOfString(r.text, { width: qW - 5 });
  };
  const topicsH = (r: Row) => {
    if (!Array.isArray(r.answer) || !r.answer.length) return 0;
    doc.font('sans').fontSize(5.6);
    return r.answer.reduce((a, t) => a + doc.heightOfString(`• ${t}`, { width: aW - 6 }), 0) + 3;
  };
  const natural = rows.map((r) => Math.max(textH(r) + 3, r.kind === 'item' ? topicsH(r) : 0) + (r.kind === 'd' ? 6 : 0));
  const tableBottom = y + h - noteH;
  const extra = Math.max(0, (tableBottom - tTop - hdrH - natural.reduce((a, b) => a + b, 0)) / rows.filter((r) => r.kind !== 'head').length);

  hline(tTop);
  vline(ax, tTop, tableBottom);
  doc.font('sans-b').fontSize(6.4).text('KOORDİNATÖRÜN REHBERLİK YAPTIĞI KONULAR', x, tTop + 3.5, { width: qW, align: 'center' });
  doc.text('Değerlendirme ve Yapılan Tavsiyeler', ax, tTop + 3.5, { width: aW, align: 'center' });
  let ry = tTop + hdrH;
  // Değerlendirme hücresi: bölüm başlığı ile ilk soru aynı hücrede
  const groups = new Map<number, { y1: number; y2: number; answer: string | string[] }>();
  rows.forEach((r, i) => {
    const rh = natural[i]! + (r.kind === 'head' ? 0 : extra);
    hline(ry, x, ax);
    if (r.group === i) hline(ry, ax, x + w);
    const g = groups.get(r.group) ?? { y1: ry, y2: ry, answer: '' };
    g.y2 = ry + rh;
    if (r.kind === 'item') g.answer = r.answer;
    groups.set(r.group, g);
    const th = textH(r);
    const ty = ry + Math.max(1.5, (rh - th) / 2);
    if (r.kind === 'item') doc.font('sans').fontSize(fs).text(r.text, x + 2.5, ty, { width: qW - 5 });
    else doc.font('sans-b').fontSize(fs + 0.3).text(r.text, x + 2.5, ty, { width: qW - 5, underline: r.kind === 'd' });
    ry += rh;
  });
  for (const g of groups.values()) {
    const a = g.answer;
    if (Array.isArray(a)) {
      if (!a.length) continue;
      doc.font('sans').fontSize(5.6);
      const th = a.reduce((s, t) => s + doc.heightOfString(`• ${t}`, { width: aW - 6 }), 0);
      let ty = g.y1 + Math.max(1.5, (g.y2 - g.y1 - th) / 2);
      for (const t of a) {
        doc.text(`• ${t}`, ax + 3, ty, { width: aW - 6 });
        ty = doc.y;
      }
    } else if (a) {
      doc.font('sans-b').fontSize(6.6).text(a, ax, (g.y1 + g.y2) / 2 - 3.4, { width: aW, align: 'center' });
    }
  }
  hline(tableBottom);
  doc.font('sans').fontSize(6.3).text(f.note, x + 3, tableBottom + 2.8, { width: w - 6, lineBreak: false });
}


export const reportFormsPdf = (forms: ReportForm[], paper: FormPaper = 'a5x2') => sheets(forms, false, paper, 'Aylık rehberlik rapor formu', drawReport);
