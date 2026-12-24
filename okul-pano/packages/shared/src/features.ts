/**
 * Paket özellikleri: Temel pakette olmayan (Profesyonel) özellikler. Denemede hepsi açıktır (okul yedeği hariç: deneme
 * hesabı bütün veriyi dışarı almasın). Platform yöneticisi okula özel açıp kapatabilir (featureOverrides).
 *
 * Paket düşünce veri silinmez; yalnızca erişim kapanır (saklama süreleri işlemeye devam eder). Akıllı tahta kilidi
 * kapanınca tahtalar kilitlemeyi bırakır, masaüstü açık kalır.
 */
export const FEATURES = {
  boards: 'Akıllı tahta kilidi',
  internship: 'Mesleki eğitim',
  conduct: 'Öğrenci işlemleri',
  backup: 'Okul yedeği',
} as const;
export type Feature = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as Feature[];

/** Kilit kartında ve platform listesinde kısa açıklama */
export const FEATURE_TEXT: Record<Feature, string> = {
  boards: 'Akıllı tahtalar teneffüste ve boş derste kilitlenir; öğretmen telefonla karekod okutarak açar. Kat planı, arıza bildirimi, dosya gönderme, toplu kurulum.',
  internship: 'İşletmeler, öğrenci yerleştirme, işletmede devam, koordinatör ziyaretleri, formlar ve dekontlar.',
  conduct: 'Öğrenci gözlemleri, ayın öğrencisi, dönem göstergesi ve rehberlik uyarıları.',
  backup: 'Okulun bütün verisi tek dosyada indirilir ve gerektiğinde geri yüklenir.',
};

/** Yolun ilk parçası → özellik (/api/schools/:id/<parça>/...) */
export const FEATURE_ROUTES: Record<string, Feature> = {
  boards: 'boards',
  internship: 'internship',
  conduct: 'conduct',
  // Okul yedeği kendi yolunda denetlenir (durum sorgusu kilitliyken de yanıt verir)
};

export type FeatureOverrides = Partial<Record<Feature, boolean>>;

/** Paketin kendi özellikleri (istisnalar hariç) */
export function planFeatures(plan: string): Record<Feature, boolean> {
  const all = plan === 'pro' || plan === 'trial';
  return { boards: all, internship: all, conduct: all, backup: plan === 'pro' };
}

/** Okulun açık özellikleri: paket + platform yöneticisinin okula özel istisnası */
export function schoolFeatures(school: { plan: string; featureOverrides?: FeatureOverrides | null }): Record<Feature, boolean> {
  const base = planFeatures(school.plan);
  const o = school.featureOverrides ?? {};
  for (const k of FEATURE_KEYS) if (typeof o[k] === 'boolean') base[k] = o[k]!;
  return base;
}

/** Sunucunun döndürdüğü kod: istemci "Profesyonel pakette" kartını gösterir */
export const FEATURE_LOCKED_CODE = 'feature_locked';
