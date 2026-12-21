import type { InboxItem } from './data.ts';

/** Paneldeki adresleri uygulamadaki ekranlara çevirir */
export const ROUTES: Record<string, string> = {
  approval: '/onaylar',
  'leave-request': '/onaylar',
  returned: '/duyurular',
  approved: '/duyurular',
  'duty-gap': '/nobet',
  'month-student': '/duyuru-yeni',
  'support-access': '/okullar',
  'support-revoked': '/okullar',
  'support-expired': '/okullar',
  'meb-calendar': '/takvim',
  'school-holiday': '/tatiller',
  internship: '/isletme-devam',
  enroll: '/kullanicilar?filtre=onay',
  exam: '/sinav-takvimi',
  bell: '/programim',
  conduct: '/rehberlik',
  'duty-assign': '/nobet',
  'duty-dropped': '/nobet',
  emergency: '/acil',
  'screen-security': '/panolar',
  // Görev dersi ana ekranda ve ders programında "GÖREV" etiketiyle görünür
  'lesson-cover': '/',
  'leave-reviewed': '/izin',
  'leave-withdrawn': '/onaylar',
  'cover-needed': '/gorevlendirme',
  // Tanıtım sitesinden gelen iletişim talebi (platform yöneticisi)
  contact: '/platform/iletisim',
  'board-fault': '/tahta/arizalar',
};

/**
 * Bildirimin uygulamadaki ekranı (bildirim kutusu ve üstten çıkan kart aynı kuralı kullanır). Bildirimin `to` alanı
 * web panelin adresidir; uygulamada doğrudan açılmaz. Eşleşmeyen bildirim bildirim kutusunda açılır.
 */
export function inboxRoute(n: Pick<InboxItem, 'kind' | 'to'>): string | undefined {
  // Sorun ve destek bildirimleri doğrudan ilgili yazışmayı açar
  const id = /[?&]id=([\w-]+)/.exec(n.to ?? '')?.[1];
  if (n.kind === 'issue') return id ? `/sorun/${id}` : '/sorunlar';
  if (n.kind === 'support-reply') return id ? `/talep/${id}` : '/platforma-yaz';
  if (n.kind === 'support-ticket') return id ? `/talep/${id}?p=1` : '/platform/destek';
  const day = n.kind === 'exam' ? /[?&]gun=(\d{4}-\d{2}-\d{2})/.exec(n.to ?? '')?.[1] : null;
  if (day) return `/sinav-takvimi?gun=${day}`;
  // Dekont: yüklenen ayın dekontları açılır
  if (n.kind === 'internship' && n.to?.startsWith('/isletme-devam/dekontlar')) return n.to;
  // İşletmede devamsızlık: bildirilen gün açılır
  const date = n.kind === 'internship' ? /[?&]gun=(\d{4}-\d{2}-\d{2})/.exec(n.to ?? '')?.[1] : null;
  return date ? `/isletme-devam?tarih=${date}` : ROUTES[n.kind];
}
