/**
 * Telefon bildirimlerinin türleri (tasarım A2, 1B, 2B): her türün logonun içinde kendi simgesi, rengi ve Android'de
 * ayrı bildirim kanalı vardır; öğretmen telefon ayarlarından türleri tek tek sessize alabilir. Simgeler uygulamada
 * (mobile/modules/duty-alarm/android/src/main/res/drawable/bildirim_<tür>.xml), kanallar mobile/src/push.ts'te kurulur.
 * Kanal adı ve sesi Android'de sonradan değiştirilemez: yeni tür eklenebilir, var olanın kimliği değiştirilmez.
 */
export const PUSH_CATEGORIES = ['alarm', 'nobet', 'acil', 'onay', 'duyuru', 'sorun', 'ogrenci', 'takvim', 'hesap'] as const;
export type PushCategory = (typeof PUSH_CATEGORIES)[number];

export const PUSH_CATEGORY_INFO: Record<PushCategory, { name: string; color: string }> = {
  alarm: { name: 'Alarm', color: '#7C3AED' },
  nobet: { name: 'Nöbet ve ders', color: '#0E5E66' },
  acil: { name: 'Acil durum', color: '#DC2626' },
  onay: { name: 'Onay bekliyor', color: '#CA8A04' },
  duyuru: { name: 'Duyuru ve sonuç', color: '#2563EB' },
  sorun: { name: 'Sorun ve tahta', color: '#EA580C' },
  ogrenci: { name: 'Öğrenci ve staj', color: '#16A34A' },
  takvim: { name: 'Takvim ve sınav', color: '#DB2777' },
  hesap: { name: 'Hesap ve destek', color: '#57534E' },
};

/** Bildirim kutusundaki tür (kind) → telefon bildiriminin türü; listede olmayan "Duyuru ve sonuç" sayılır */
const KIND_CATEGORY: Record<string, PushCategory> = {
  emergency: 'acil',
  'duty-assign': 'nobet',
  'duty-dropped': 'nobet',
  'duty-gap': 'nobet',
  'lesson-cover': 'nobet',
  'cover-needed': 'nobet',
  bell: 'nobet',
  approval: 'onay',
  'leave-request': 'onay',
  'leave-withdrawn': 'onay',
  enroll: 'onay',
  approved: 'duyuru',
  returned: 'duyuru',
  'leave-reviewed': 'duyuru',
  issue: 'sorun',
  'board-problem': 'sorun',
  'board-fault': 'sorun',
  'board-call': 'duyuru',
  'board-outbox': 'sorun',
  'screen-security': 'sorun',
  conduct: 'ogrenci',
  internship: 'ogrenci',
  'month-student': 'ogrenci',
  'transport-leave': 'ogrenci',
  exam: 'takvim',
  'special-day': 'takvim',
  'meb-calendar': 'takvim',
  'school-holiday': 'takvim',
  owner: 'hesap',
  promotion: 'hesap',
  'support-ticket': 'hesap',
  'support-reply': 'hesap',
  'support-access': 'hesap',
  'support-revoked': 'hesap',
  'support-expired': 'hesap',
  contact: 'hesap',
  'trial-review': 'hesap',
  'plan-features': 'hesap',
  'institution-code': 'hesap',
};

export const pushCategoryOf = (kind: string): PushCategory => KIND_CATEGORY[kind] ?? 'duyuru';

/** Android bildirim kanalının kimliği (alarm kanalı telefondaki alarm modülünündür) */
export const pushChannelId = (c: PushCategory) => (c === 'alarm' ? 'okul-yayin-alarm' : `oy-${c}`);
/** Uygulamadaki tek renkli simgenin adı (drawable) */
export const pushIconName = (c: PushCategory) => `bildirim_${c}`;
