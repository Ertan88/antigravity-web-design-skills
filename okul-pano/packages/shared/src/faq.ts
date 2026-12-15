/**
 * Sık sorulan sorular: tek kaynak. Tanıtım sitesi (`site`) ve mobil uygulamanın Yardım ekranı (`app`) buradan okur.
 * `{trialDays}` ve `{region}` sunucunun ayarından doldurulur. Okula özel bilgi yazılmaz.
 */
export type FaqPlace = 'site' | 'app';

export interface FaqItem {
  q: string;
  a: string;
  places: FaqPlace[];
  /** Yalnızca okul yönetiminde (müdür, müdür yardımcısı) gösterilir */
  managers?: boolean;
}

export const FAQ_ITEMS: FaqItem[] = [
  {
    q: 'Hangi TV gerekir?',
    a: 'İnternete bağlanan her TV ya da bilgisayar yeterlidir. Android TV kutularında kendi uygulamamız açılışta kendiliğinden başlar.',
    places: ['site'],
  },
  {
    q: 'İnternet kesilirse ne olur?',
    a: 'Pano son aldığı bilgiyle çalışmaya devam eder; zil ve saat aksamaz. Bağlantı gelince kendini günceller. Akıllı tahta internetsizken tahtadaki karekodu okutunca telefonda çıkan 6 haneli kodla açılır.',
    places: ['site', 'app'],
  },
  {
    q: 'Kurulum ne kadar sürer?',
    a: 'Kayıt ve TV eşleştirme yaklaşık 10 dakika sürer. Öğretmen ve nöbet listeleri Excel ile birkaç dakikada yüklenir.',
    places: ['site'],
  },
  {
    q: 'Ücretsiz deneme ne kadar sürer?',
    a: 'Deneme {trialDays} gün sürer. Denemede okul yedeği dışındaki bütün özellikler açıktır.',
    places: ['site'],
  },
  {
    q: 'Temel ve Profesyonel paket arasındaki fark nedir?',
    a: 'Temel pakette pano, duyurular, kayan yazı, ders programı, nöbet, izinler, sınav ve çalışma takvimi, okul sorunları ve mobil uygulama bulunur. Profesyonel pakette bunlara ek olarak akıllı tahta kilidi, işletmelerde mesleki eğitim, öğrenci takibi (gözlem, ayın öğrencisi, dönem göstergesi, rehberlik uyarıları) ve okul yedeği vardır. Fiyat için bizimle iletişime geçin.',
    places: ['site'],
  },
  {
    q: 'Deneme bitince ne olur?',
    a: 'Panel salt okunur olur ve panolarda "abonelik sona erdi" ekranı çıkar. Veriler silinmez; dilediğiniz zaman dışa aktarabilir ya da sildirebilirsiniz.',
    places: ['site'],
  },
  {
    q: 'Verilerimiz güvende mi?',
    a: 'Okulun verisi yalnızca okulun yetkililerine görünür. Veriler {region} konumundaki sunucularda saklanır. Okul Yayın ekibi, okul müdürü süreli destek erişimi vermedikçe okulun verilerini göremez. Ayrıntılar KVKK aydınlatma metnindedir.',
    places: ['site'],
  },
  {
    q: 'Okul ile Okul Yayın arasındaki veri sözleşmesi nedir?',
    a: 'Okulun sisteme girdiği verilerde veri sorumlusu okuldur; Okul Yayın bu verileri okul adına işler. Bu ilişki Veri İşleme Sözleşmesi ile kurulur. Okul müdürü sözleşmeyi kayıtta, sonradan değişirse panelde ya da telefonda okul adına onaylar.',
    places: ['site', 'app'],
    managers: true,
  },
  {
    q: 'Nöbet hatırlatmaları neden gelmiyor?',
    a: 'Menü › Bildirimler bölümünden telefon bildirimlerinin açık olduğunu kontrol edin. Telefonun pil tasarrufu ya da "Rahatsız etmeyin" ayarı bildirimleri geciktirebilir; Okul Yayın için pil kısıtlamasını kapatmanız önerilir.',
    places: ['app'],
  },
  {
    q: 'Hatırlatma saatlerini nasıl değiştiririm?',
    a: 'Menü › Bildirimler bölümünde "Akşamdan haber ver", "Nöbet sabahı" ve "Gün sonu: nöbet defteri" için hazır saatlerden birini ya da "Özel saat" seçeneğiyle kendi saatinizi seçebilirsiniz.',
    places: ['app'],
  },
  {
    q: 'İzin bildirimimi nasıl yaparım?',
    a: 'Menü › İzinlerim sayfasının altındaki "İzin bildir" düğmesine dokunun. Bildiriminiz okul yönetiminin onayına gider; onaylanınca panoda izinli olarak görünür.',
    places: ['app'],
  },
  {
    q: 'Alarmlarım okulun tatillerinde de çalar mı?',
    a: 'Alarmı kurarken "Tatillerde çalmasın" seçeneğini açarsanız alarm okulun çalışma takvimindeki tatil ve ara tatil günlerinde çalmaz. Alarmlar yalnızca bu telefonda saklanır.',
    places: ['app'],
  },
  {
    q: 'Akıllı tahtayı telefonumla nasıl açarım?',
    a: 'Alt menünün ortasındaki "Okut" düğmesine dokunup tahtadaki karekodu okutun. Tahtayı kimlerin açabileceğini okul yönetimi belirler.',
    places: ['app'],
  },
  {
    q: 'Bazı menüler neden kilitli görünüyor?',
    a: 'Kilitli görünen bölümler okulunuzun paketinde yoktur. Daha önce girilen kayıtlar silinmez; paket değişince yerinde olur. Paket hakkında bilgiyi okul müdürü "Bize yazın" bölümünden alabilir.',
    places: ['app'],
  },
  {
    q: 'Şifremi nasıl değiştiririm?',
    a: "Menü'nün en üstündeki profil kartına dokunun; açılan Hesabım sayfasının Güvenlik bölümünden şifrenizi değiştirebilir, iki adımlı doğrulamayı açabilir ve diğer cihazlardaki oturumları kapatabilirsiniz.",
    places: ['app'],
  },
  {
    q: 'Okuldaki bir arızayı nasıl bildiririm?',
    a: 'Menü › Okula bildir bölümünden arıza, temizlik, ısınma gibi sorunları fotoğrafla birlikte okul yönetimine iletebilirsiniz.',
    places: ['app'],
  },
  {
    q: 'Kişisel verilerim kimlerle paylaşılıyor?',
    a: 'Okulunuzun verilerini yalnızca okulunuzdaki yetkili kişiler görür. Okul Yayın ekibi, okul müdürü süreli destek erişimi vermedikçe okulun verilerini göremez. Ayrıntılar Gizlilik politikası sayfasındadır.',
    places: ['app'],
  },
  {
    q: 'Hesabım nasıl silinir?',
    a: 'Hesabınızı okulunuzun yönetimi kaldırır. Okuldan ayrıldıysanız okul müdürünüze ya da Menü › Yardım ve destek › Bize yazın bölümünden bize başvurabilirsiniz.',
    places: ['app'],
  },
];

/** Bir yerdeki sorular; yer tutucular doldurulur */
export function faqFor(place: FaqPlace, opts: { trialDays?: number; region?: string; manager?: boolean } = {}): { q: string; a: string }[] {
  return FAQ_ITEMS.filter((f) => f.places.includes(place) && (place === 'site' || !f.managers || opts.manager)).map((f) => ({
    q: f.q,
    a: f.a.replace('{trialDays}', String(opts.trialDays ?? 30)).replace('{region}', opts.region ?? ''),
  }));
}
