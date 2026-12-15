/** Görev dağılımındaki işler (Kişiler ve Yetkiler › Görev dağılımı › Bildirim ve onay) */
export const RESPONSIBILITY_AREAS = [
  { key: 'leaves', label: 'İzin bildirimleri', text: 'Öğretmenlerin izin talepleri onaya gelir' },
  { key: 'duties', label: 'Nöbet çizelgesi', text: 'Boş kalan nöbet yeri ve köprü günleri' },
  { key: 'issues', label: 'Okul sorunları', text: 'İdarecisi seçilmeyen kategorilerdeki yeni sorunlar' },
  { key: 'announcements', label: 'Duyuru onayı', text: 'Onay bekleyen duyurular' },
] as const;
export type ResponsibilityArea = (typeof RESPONSIBILITY_AREAS)[number]['key'];

/**
 * Bir işin bildirimini alacaklar: görev dağılımında seçilenler (yetkisi olanlarla kesişim), seçilmemişse yetkisi olan
 * bütün kişiler. Seçilen kişiler artık yetkili değilse (ör. rolü değişti) yine yetkililerin tamamına düşer.
 */
export function responsibleFor(chosen: readonly string[] | undefined, eligible: readonly string[]): string[] {
  const pick = (chosen ?? []).filter((id) => eligible.includes(id));
  return pick.length ? pick : [...eligible];
}

/**
 * Okul sorunu bildirimini alacaklar. Kategoriye idareci seçildiyse (ve hâlâ idareciyse) yalnızca o alır; seçilmediyse
 * "idarecisi seçilmeyen kategoriler" listesindekiler, o da boşsa bütün idareciler alır. Ek sorumlular her durumda alır.
 * (Eskiden kategori idarecisi bu listede değilse yok sayılıyordu; ekranda görünen ayar çalışmıyordu.)
 */
export function issueRecipientsFor(owner: string | undefined, fallback: readonly string[] | undefined, managers: readonly string[], helpers: readonly string[] = []): string[] {
  const main = owner && managers.includes(owner) ? [owner] : responsibleFor(fallback, managers);
  return [...new Set([...main, ...helpers])];
}
