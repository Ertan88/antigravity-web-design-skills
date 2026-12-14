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

/**
 * İdare paket deposundaki herhangi bir programı adıyla kurar (package) ya da kaldırır (remove). Tahta yalnızca kendi
 * tanımlı depolarından kurar; kurulum başka paket kaldıracaksa ya da kaldırma sistemin gerekli paketlerini
 * götürecekse yapmaz. .deb dosyasından kurma (deb) da aynı denetimlerden geçer; okulun yüklediği dosya önce tek bir
 * tahtaya kurulup denenir, sonra bütün tahtalara gönderilir. Platformun doğruladığı dosyalar doğrudan kurulur.
 * Bu türleri okul müdürü, müdür yardımcıları ve tahta sorumluları kullanır.
 */
export const BOARD_JOB_KINDS = ['app', 'package', 'remove', 'deb', 'wifi', 'homepage', 'shortcut', 'osupdate'] as const;
export type BoardJobKind = (typeof BOARD_JOB_KINDS)[number];

/** Debian paket adı (seçenek ya da kabuk karakteri olamaz) */
export const BOARD_PACKAGE_RE = /^[a-z0-9][a-z0-9+.-]{1,62}$/;
/** Paketle kurma ve kaldırma için gereken en düşük tahta programı sürümü */
export const BOARD_PACKAGE_MIN_VERSION = '0.17.0';

/**
 * Pardus güncellemeleri (osupdate): önce bir deneme tahtasında, sonra bütün tahtalarda. Tahta kilitli ve ders
 * dışındayken başlar; bütün tahtalara gönderilince her tahta 0-20 dakika arası rastgele bekler. Hiçbir paket
 * kaldırılmaz. Çekirdek ya da masaüstü güncellenirse tahta kilitli ve ders dışındayken kendini yeniden başlatır.
 */
export const BOARD_OSUPDATE_MIN_VERSION = '0.25.0';

/** Tahtanın bildirdiği bekleyen Pardus güncellemeleri (günde bir sayılır) */
export interface BoardOsUpdates {
  pending: number;
  checkedAt: string | null;
  /** Güncellendi, yeniden başlatma bekliyor */
  reboot: boolean;
}

/** .deb dosyasından kurma için gereken en düşük tahta programı sürümü */
export const BOARD_DEB_MIN_VERSION = '0.18.0';
/** Yüklenebilecek en büyük .deb dosyası */
export const BOARD_DEB_MAX_MB = 250;

/** Paket denemesinin (apt-get -s) tahtadan gelen sonucu; .deb dosyasında dosyanın bilgileri de gelir */
export interface BoardPackageCheck {
  version?: string | null;
  maintainer?: string | null;
  /** Kurulurken çalışacak betikler (preinst, postinst…) */
  scripts?: string[];
  /** Kendi paket deposunu ekliyor (program kendi kendine güncellenir) */
  addsRepo?: boolean;
  ok: boolean;
  packages: string[];
  installed: boolean;
  count: number;
  sizeMb: number | null;
  removes: string[];
  blocked?: string[];
  summary: string | null;
}

export const BOARD_JOB_INFO: Record<'wifi' | 'homepage' | 'shortcut', { name: string; hint: string }> = {
  wifi: { name: 'Wi-Fi ağı ekle', hint: 'Ağ adı ve şifre' },
  homepage: { name: 'Tarayıcı ana sayfası', hint: 'Bütün tarayıcılarda' },
  shortcut: { name: 'Masaüstü kısayolu', hint: 'Bir web adresine' },
};

/** Kurulumun durumu bir tahtada: bekliyor (tahta kilitlenip ders dışına çıkınca), kuruldu, hata */
export type BoardJobStatus = 'pending' | 'done' | 'failed';
