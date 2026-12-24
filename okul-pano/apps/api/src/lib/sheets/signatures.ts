import type ExcelJS from 'exceljs';
import { cellText, fold } from '../excel.ts';

/*
 * Çizelgenin altındaki imzacılar ("Kemal Aksu / Müdür Yardımcısı", "UYGUNDUR", "Okul Müdürü", onay tarihi) nöbet ya da
 * hata sayılmaz. Okullar bu bölümü tablonun hemen altına, bir boşluk sonrasına ya da açıklamaların altına yazar;
 * bu yüzden sabit satır aranmaz, tablonun bittiği yer bulunur.
 */

/** Ad ile aynı hücrede ("Kemal Aksu\nOkul Müdürü") ya da tek başına yazılmış unvan */
const ROLE_RE =
  /(^| )(mudur|muduru|mudur v|muduru v|mudur vekili|mudur (bas ?)?(yardimcisi|yard|yrd)|md (yrd|yard)|(nobet|servis|tasima) sorumlusu|komisyon (baskani|uyesi))$/;
/** Onay bölümünün kendi yazıları */
const APPROVAL_RE = /^(uygundur|olur|onay|onaylayan|onaylandi|tasdik (olunur|ederim)|duzenleyen|hazirlayan|kontrol eden|imza|imzalar|imza sirkusu|(adi soyadi )?(unvani )?imzasi?)$/;

const cellTexts = (ws: ExcelJS.Worksheet, r: number): Map<number, string> => {
  const out = new Map<number, string>();
  ws.getRow(r).eachCell((cell, col) => {
    const text = cellText(cell.value);
    // Birleştirilmiş hücre yazıyı her sütunda yineler: yalnızca ilki alınır
    if (text && (!cell.isMerged || cell.master.address === cell.address)) out.set(col, text);
  });
  return out;
};
// "Nöbetçi müdür yardımcısı" tablonun kendi yazısıdır (sütun başlığı ya da nöbet satırı), imzacı değildir
const isRole = (text: string) => ROLE_RE.test(fold(text)) && !/\bnobetci\b/.test(fold(text));
const isMarker = (text: string) => isRole(text) || APPROVAL_RE.test(fold(text));

/**
 * Tablonun son satırı; altındaki imza bölümü okunmaz.
 * `isTableRow`: kesin olarak tabloya ait satır (gün adı, sıra no ya da tarih taşır). Son kesin satırdan önce imzacı aranmaz.
 * `gapEnds`: kesin satırlar bittikten sonra boş satırla ayrılan bölüm, unvan yazmasa da tablo dışıdır
 * (`isKnownRow` tanıdığı satırları, ör. bilinen nöbet yerini, tabloda tutar).
 */
export function tableEnd(
  ws: ExcelJS.Worksheet,
  start: number,
  opts: { isTableRow: (r: number) => boolean; isKnownRow?: (r: number) => boolean; gapEnds?: boolean },
): number {
  const end = ws.rowCount;
  let last = start - 1;
  for (let r = start; r <= end; r++) if (opts.isTableRow(r)) last = r;
  const known = (r: number) => opts.isKnownRow?.(r) ?? false;
  const blank = (r: number) => cellTexts(ws, r).size === 0;

  if (opts.gapEnds && last >= start) {
    for (let r = last + 1; r <= end; r++) {
      if (!blank(r)) continue;
      let rest = r;
      while (rest <= end && !known(rest)) rest++;
      if (rest > end) return Math.min(r - 1, markerEnd(r - 1));
    }
  }
  return markerEnd(end);

  function markerEnd(limit: number): number {
    for (let r = last + 1; r <= limit; r++) {
      if (known(r)) continue;
      const markers = [...cellTexts(ws, r)].filter(([, text]) => isMarker(text));
      if (!markers.length) continue;
      // Boşlukla ayrılmış imza bölümünün başı (en çok birkaç satır yukarıda)
      for (let up = r - 1; up > last && up >= r - 4 && !known(up); up--) if (blank(up)) return up - 1;
      // Boşluk yoksa: unvanın üstünde ad yazılıdır; ad unvanın altındaysa üst satır tabloya aittir
      const above = r - 1 > last && !known(r - 1) ? cellTexts(ws, r - 1) : null;
      const below = cellTexts(ws, r + 1);
      const titleOnly = markers.some(([col, text]) => isRole(text) && fold(text).split(' ').length <= 4 && !/\n/.test(text) && above?.has(col) && !below.has(col));
      return titleOnly ? r - 2 : r - 1;
    }
    return limit;
  }
}
