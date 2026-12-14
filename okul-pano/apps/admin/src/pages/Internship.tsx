
/*
 * İşletmelerde mesleki eğitim: işletmeler ve aylık işletmede devam çizelgesi. Okul günleri ders programından,
 * tatiller okulun takviminden kendiliğinden dolar; koordinatör öğretmen X (işletmede), D, İ, R, H, T ve K işaretler;
 * işaretsiz geçmiş gün "?" (kontrol edilmedi) görünür. İşaret tıklanınca hemen kaydedilir (Geri al ile düzeltilir);
 * devamsızlık müdür yardımcısına koordinatör "Gönder" deyince gider (turuncu nokta: henüz gönderilmedi).
 */

export { CELL_CLASS } from './internship/sheetShared.ts';
export { InternLegend, InternshipSheet } from './internship/Sheet.tsx';
export { Businesses } from './internship/Businesses.tsx';
export { InternshipReceipts } from './internship/Receipts.tsx';
export { AreasDialog } from './internship/AreasDialog.tsx';
