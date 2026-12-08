/**
 * Tahtalara toplu kurulum ve ayar (tasarım 2A). Kurulabilecekler sabit bir listedir: sunucu tahtaya serbest komut
 * gönderemez, yalnızca bu listeden bir seçim ve onun alanlarını gönderir. Programın hangi paketle kurulacağı tahta
 * programının içindedir (tahta/okulyayin_tahta/jobs.py); bu liste yalnızca adları ve açıklamaları taşır.
 */
export const BOARD_APPS = [
  { id: 'geogebra', name: 'GeoGebra', hint: 'Matematik programı' },
  { id: 'stellarium', name: 'Stellarium', hint: 'Gökyüzü ve gök cisimleri' },
  { id: 'gcompris', name: 'GCompris', hint: 'İlkokul eğitim etkinlikleri' },
  { id: 'vlc', name: 'VLC', hint: 'Video ve ses oynatıcı' },
] as const;
export type BoardAppId = (typeof BOARD_APPS)[number]['id'];
export const BOARD_APP_IDS = BOARD_APPS.map((a) => a.id) as [BoardAppId, ...BoardAppId[]];

export const BOARD_JOB_KINDS = ['app', 'wifi', 'homepage', 'shortcut'] as const;
export type BoardJobKind = (typeof BOARD_JOB_KINDS)[number];

export const BOARD_JOB_INFO: Record<Exclude<BoardJobKind, 'app'>, { name: string; hint: string }> = {
  wifi: { name: 'Wi-Fi ağı ekle', hint: 'Ağ adı ve şifre' },
  homepage: { name: 'Tarayıcı ana sayfası', hint: 'Bütün tarayıcılarda' },
  shortcut: { name: 'Masaüstü kısayolu', hint: 'Bir web adresine' },
};

/** Kurulumun durumu bir tahtada: bekliyor (tahta kilitlenip ders dışına çıkınca), kuruldu, hata */
export type BoardJobStatus = 'pending' | 'done' | 'failed';
