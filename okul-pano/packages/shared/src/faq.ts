/**
 * Sık sorulan sorular: tek kaynak. Tanıtım sitesi (`site`), mobil uygulamanın Yardım ekranı (`app`) ve yönetim
 * panelinin Yardım sayfası (`panel`) buradan okur. Panelde yol tarifi farklıysa `web` cevabı kullanılır.
 * `{trialDays}` ve `{region}` sunucunun ayarından doldurulur. Okula özel bilgi yazılmaz.
 */
export type FaqPlace = 'site' | 'app' | 'panel';

/** Yardım sayfasındaki konular; sıra ekrandaki sıradır */
export const FAQ_TOPICS = {
  start: 'Başlangıç ve hesap',
  panel: 'Dijital pano',
  boards: 'Akıllı tahtalar',
  planning: 'Eğitim planlaması',
  staff: 'Nöbet, izin ve boş ders',
  students: 'Öğrenci işlemleri',
  vocational: 'Mesleki eğitim',
  phone: 'Telefon ve bildirimler',
  data: 'Paket, veri ve KVKK',
} as const;
export type FaqTopic = keyof typeof FAQ_TOPICS;

export interface FaqItem {
  topic: FaqTopic;
  q: string;
  a: string;
  places: FaqPlace[];
  /** Panelde gösterilecek cevap (yol tarifi telefondan farklıysa); yoksa `a` */
  web?: string;
  /** Yalnızca okul yönetiminde (müdür, müdür yardımcısı) gösterilir */
  managers?: boolean;
}

export const FAQ_ITEMS: FaqItem[] = [
  {
    topic: 'panel',
    q: 'Hangi TV gerekir?',
    a: 'İnternete bağlanan her TV ya da bilgisayar yeterlidir. Android TV kutularında kendi uygulamamız açılışta kendiliğinden başlar.',
    places: ['site'],
  },
  {
    topic: 'panel',
    q: 'İnternet kesilirse ne olur?',
    a: 'Pano son aldığı bilgiyle çalışmaya devam eder; zil ve saat aksamaz. Bağlantı gelince kendini günceller. Akıllı tahta internetsizken tahtadaki karekodu okutunca telefonda çıkan 6 haneli kodla açılır.',
    places: ['site', 'app', 'panel'],
  },
  {
    topic: 'start',
    q: 'Kurulum ne kadar sürer?',
    a: 'Kayıt ve TV eşleştirme yaklaşık 10 dakika sürer. Öğretmen ve nöbet listeleri Excel ile birkaç dakikada yüklenir.',
    places: ['site'],
  },
  {
    topic: 'data',
    q: 'Ücretsiz deneme ne kadar sürer?',
    a: 'Deneme {trialDays} gün sürer. Denemede okul yedeği dışındaki bütün özellikler açıktır.',
    places: ['site', 'panel'],
    managers: true,
  },
  {
    topic: 'data',
    q: 'Temel ve Profesyonel paket arasındaki fark nedir?',
    a: 'Temel pakette pano, duyurular, kayan yazı, ders programı, nöbet, izinler, sınav ve çalışma takvimi, okul sorunları ve mobil uygulama bulunur. Profesyonel pakette bunlara ek olarak akıllı tahta kilidi, işletmelerde mesleki eğitim, öğrenci işlemleri (gözlem, ayın öğrencisi, dönem göstergesi, rehberlik uyarıları) ve okul yedeği vardır. Fiyat için bizimle iletişime geçin.',
    places: ['site', 'panel'],
    managers: true,
    web: 'Temel pakette pano, duyurular, kayan yazı, ders programı, nöbet, izinler, sınav ve çalışma takvimi, okul sorunları ve mobil uygulama bulunur. Profesyonel pakette bunlara ek olarak akıllı tahta kilidi, işletmelerde mesleki eğitim, öğrenci işlemleri (gözlem, ayın öğrencisi, dönem göstergesi, rehberlik uyarıları) ve okul yedeği vardır. Fiyat için Platforma Yaz sayfasından bize yazın.',
  },
  {
    topic: 'data',
    q: 'Deneme ya da paket bitince ne olur?',
    a: 'Panel salt okunur olur ve panolarda "abonelik sona erdi" ekranı çıkar. Veriler hemen silinmez: denemede 30 gün, süresi dolan ücretli pakette 31 Ekim tarihine kadar saklanır, sonra kalıcı olarak silinir. Bu süre içinde paketi başlatabilir ya da verilerinizi dışa aktarabilirsiniz.',
    places: ['site', 'panel'],
    managers: true,
  },
  {
    topic: 'data',
    q: 'Verilerimiz güvende mi?',
    a: 'Okulun verisi yalnızca okulun yetkililerine görünür. Veriler {region} konumundaki sunucularda saklanır. Okul Yayın ekibi, okul müdürü süreli destek erişimi vermedikçe okulun verilerini göremez. Ayrıntılar KVKK aydınlatma metnindedir.',
    places: ['site', 'panel'],
  },
  {
    topic: 'data',
    q: 'Okul ile Okul Yayın arasındaki veri sözleşmesi nedir?',
    a: 'Okulun sisteme girdiği verilerde veri sorumlusu okuldur; Okul Yayın bu verileri okul adına işler. Bu ilişki Veri İşleme Sözleşmesi ile kurulur. Okul müdürü sözleşmeyi kayıtta, sonradan değişirse panelde ya da telefonda okul adına onaylar.',
    places: ['site', 'app', 'panel'],
    web: 'Okulun sisteme girdiği verilerde veri sorumlusu okuldur; Okul Yayın bu verileri okul adına işler. Bu ilişki Veri İşleme Sözleşmesi ile kurulur. Okul müdürü sözleşmeyi kayıtta onaylar; sözleşme değişirse panelin üstünde onay şeridi çıkar.',
    managers: true,
  },
  {
    topic: 'panel',
    q: 'Panoyu TV’ye nasıl bağlarım?',
    a: 'TV’de ya da bilgisayarda pano adresini açın; ekranda eşleştirme kodu çıkar. Panelde Panolar sayfasındaki Pano ekle penceresinde Kodla eşleştir’i seçip bu kodu yazın.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'start',
    q: 'Öğretmen listesini nasıl yüklerim?',
    a: 'Öğretmen Kadrosu sayfasında e-Okul’dan indirdiğiniz personel listesi PDF’ini ya da Excel dosyasını yükleyebilirsiniz. Excel’den yükle düğmesi örnek şablonu da verir; dosyayı sayfaya sürükleyip bırakabilirsiniz.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'phone',
    q: 'Nöbet hatırlatmaları neden gelmiyor?',
    a: 'Menü › Bildirimler bölümünden telefon bildirimlerinin açık olduğunu kontrol edin. Telefonun pil tasarrufu ya da "Rahatsız etmeyin" ayarı bildirimleri geciktirebilir; Okul Yayın için pil kısıtlamasını kapatmanız önerilir.',
    places: ['app'],
  },
  {
    topic: 'phone',
    q: 'Hatırlatma saatlerini nasıl değiştiririm?',
    a: 'Menü › Bildirimler bölümünde "Akşamdan haber ver", "Nöbet sabahı" ve "Gün sonu: nöbet defteri" için hazır saatlerden birini ya da "Özel saat" seçeneğiyle kendi saatinizi seçebilirsiniz.',
    places: ['app'],
  },
  {
    topic: 'staff',
    q: 'İzin bildirimimi nasıl yaparım?',
    a: 'Menü › İzinlerim sayfasının altındaki "İzin bildir" düğmesine dokunun. Bildiriminiz okul yönetiminin onayına gider; onaylanınca panoda izinli olarak görünür.',
    places: ['app'],
  },
  {
    topic: 'phone',
    q: 'Alarmlarım okulun tatillerinde de çalar mı?',
    a: 'Alarmı kurarken "Tatillerde çalmasın" seçeneğini açarsanız alarm okulun çalışma takvimindeki tatil ve ara tatil günlerinde çalmaz. Alarmlar yalnızca bu telefonda saklanır.',
    places: ['app'],
  },
  {
    topic: 'boards',
    q: 'Akıllı tahtayı telefonumla nasıl açarım?',
    a: 'Alt menünün ortasındaki "Okut" düğmesine dokunup tahtadaki karekodu okutun. Tahtayı kimlerin açabileceğini okul yönetimi belirler.',
    places: ['app'],
  },
  {
    topic: 'data',
    q: 'Bazı menüler neden kilitli görünüyor?',
    a: 'Kilitli görünen bölümler okulunuzun paketinde yoktur. Daha önce girilen kayıtlar silinmez; paket değişince yerinde olur. Paket hakkında bilgiyi okul müdürü "Bize yazın" bölümünden alabilir.',
    places: ['app', 'panel'],
    web: 'Kilitli görünen menüler okulunuzun paketinde yoktur. Daha önce girilen kayıtlar silinmez; paket değişince yerinde olur. Paket hakkında bilgiyi okul müdürü Platforma Yaz sayfasından alabilir.',
  },
  {
    topic: 'start',
    q: 'Şifremi nasıl değiştiririm?',
    a: "Menü'nün en üstündeki profil kartına dokunun; açılan Hesabım sayfasının Güvenlik bölümünden şifrenizi değiştirebilir, iki adımlı doğrulamayı açabilir ve diğer cihazlardaki oturumları kapatabilirsiniz.",
    places: ['app', 'panel'],
    web: 'Sol menünün en altındaki adınıza tıklayın; Hesabım sayfasının Güvenlik sekmesinden şifrenizi değiştirebilir, iki adımlı doğrulamayı açabilir ve açık oturumları görebilirsiniz.',
  },
  {
    topic: 'start',
    q: 'Okuldaki bir arızayı nasıl bildiririm?',
    a: 'Menü › Okula bildir bölümünden arıza, temizlik, ısınma gibi sorunları fotoğrafla birlikte okul yönetimine iletebilirsiniz.',
    places: ['app'],
  },
  {
    topic: 'data',
    q: 'Kişisel verilerim kimlerle paylaşılıyor?',
    a: 'Okulunuzun verilerini yalnızca okulunuzdaki yetkili kişiler görür. Okul Yayın ekibi, okul müdürü süreli destek erişimi vermedikçe okulun verilerini göremez. Ayrıntılar Gizlilik politikası sayfasındadır.',
    places: ['app', 'panel'],
  },
  {
    topic: 'data',
    q: 'Hesabım nasıl silinir?',
    a: 'Menü’nün üstündeki profil kartına dokunun; Hesabım sayfasının Güvenlik bölümünde Hesabı sil satırı vardır. Şifrenizle onaylarsınız. Giriş hesabınız silinir; ders programı ve nöbet gibi okul kayıtları okulda kalır. Okul müdürü önce müdürlüğü devreder.',
    places: ['app', 'panel'],
    web: 'Sol menünün en altındaki adınıza tıklayın; Hesabım sayfasının Güvenlik sekmesinde Hesabı sil kartı vardır. Şifrenizle ve düğmeyi basılı tutarak onaylarsınız. Giriş hesabınız silinir; ders programı ve nöbet gibi okul kayıtları okulda kalır. Okul müdürü önce müdürlüğü Kişiler ve Yetkiler sayfasında devreder.',
  },
  {
    topic: 'start',
    q: 'İlk kurulumda hangi sırayla ilerlemeliyim?',
    a: 'Önce Genel Ayarlar › Okul sayfasında okul adını, logoyu ve konumu girin. Sonra Öğretmen Kadrosu’na personel listesini, Ders Programı ve Sınıflar’a e-Okul ders programını yükleyin. Son olarak Panolar sayfasında TV’yi eşleştirin.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'start',
    q: 'Öğretmenlere nasıl hesap açarım?',
    a: 'Kişiler ve Yetkiler sayfasında kadrodaki öğretmenlere tek tek ya da topluca hesap açabilirsiniz. Toplantıda karekod yansıtırsanız öğretmenler kadrodan adını seçip kendi şifresini belirler; hesaplar siz onaylayınca açılır.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'start',
    q: 'Rol ile görev arasındaki fark nedir?',
    a: 'Rol, kişinin hesabının genel yetkisidir (ör. müdür yardımcısı, öğretmen). Görev ise tek bir işin yetkisidir (ör. duyuru onayı, nöbet çizelgesi). İkisi de Kişiler ve Yetkiler sayfasında verilir.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'start',
    q: 'Müdürlük başka birine nasıl devredilir?',
    a: 'Okul müdürü, Kişiler ve Yetkiler sayfasında kendi kartını açıp “Müdürlüğü devret”i seçer. Okulda tek müdür olur; eski müdür isterse müdür yardımcısı olarak kalır.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'start',
    q: 'İki adımlı doğrulama nedir?',
    a: 'Şifreye ek olarak telefonunuzdaki doğrulama uygulamasının kodunu isteyen güvenlik adımıdır. Şifreniz başkasının eline geçse bile hesabınıza girilemez. Hesabım sayfasının Güvenlik sekmesinden açılır; okul yöneticilerine önerilir.',
    places: ['panel'],
  },
  {
    topic: 'start',
    q: 'Aradığım sayfayı nasıl bulurum?',
    a: 'Sol menünün altındaki “Sayfa ara” kutusuna sayfanın ya da ayarın adını yazın. Örneğin “logo” yazınca Okul ayarları, “zil” yazınca Zil Saatleri çıkar.',
    places: ['panel'],
  },
  {
    topic: 'panel',
    q: 'Duyurum panoda neden görünmüyor?',
    a: 'Duyurunun yayında olduğunu, yayın tarihini, saatini ve seçili günlerini kontrol edin. Okulunuzda duyuru onayı açıksa duyuru, yetkili kişi onaylayınca yayına girer. Duyuru yalnızca seçilen panolarda görünür.',
    places: ['panel'],
  },
  {
    topic: 'panel',
    q: 'Panodaki kartların yerini nasıl değiştiririm?',
    a: 'Panolar sayfasındaki Pano Düzeni sekmesinde kartların hangi sütunda ve sırada duracağını seçin. Düzeni bütün okul için ya da tek bir pano için ayrı belirleyebilirsiniz.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'panel',
    q: 'Panonun temasını ve renklerini nasıl değiştiririm?',
    a: 'Panolar sayfasındaki Görünüm ve Akış sekmesinden tema ve kart biçimini seçin. Millî bayramlarda ve anma günlerinde özel görünüm kendiliğinden uygulanır, gün bitince pano kendi renklerine döner.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'panel',
    q: 'Kart başlıklarını değiştirebilir miyim?',
    a: 'Evet. Tanımlamalar › Kart Başlıkları sayfasında panodaki başlıklara okulunuzda kullanılan adları yazın. Boş bıraktığınız başlık varsayılan adıyla görünür.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'panel',
    q: 'Pano okul saatleri dışında kapanır mı?',
    a: 'Panolar sayfasındaki Görünüm ve Akış sekmesinden ders dışı saatlerde ekranın kararmasını ya da ekran koruyucuya geçmesini seçebilirsiniz. TV’nin tamamen kapanması TV modeline bağlıdır.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'panel',
    q: 'Panoda video gösterebilir miyim?',
    a: 'Evet. Yeni duyuru eklerken video türünü seçip YouTube bağlantısını yapıştırın. Video bitince sıradaki duyuruya geçilir.',
    places: ['panel'],
  },
  {
    topic: 'panel',
    q: 'Hava durumu neden yanlış yeri gösteriyor?',
    a: 'Hava durumu, Genel Ayarlar › Okul sayfasında seçilen konuma göre gelir. Konumu düzeltip kaydedin; bilgi 15 dakikada bir yenilenir.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'boards',
    q: 'Akıllı tahta nasıl bağlanır?',
    a: 'Tahtaya Okul Yayın tahta programını kurun. Kilit ekranında çıkan karekodu telefonda ortadaki Okut düğmesiyle okutun, sınıfı ve katı seçin. Kurulum komutu Akıllı Tahtalar › Ayarlar › Kurulum sayfasındadır.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'boards',
    q: 'Tahtayı kimler açabilir?',
    a: 'Teneffüste, öğle arasında ve ilk dersten önce bütün öğretmenler ve idare açar. Ders saatinde kimin açacağını okul belirler: bütün öğretmenler ya da yalnızca dersin öğretmeni. Ayar, Akıllı Tahtalar › Ayarlar › Açma ve Kilit sayfasındadır.',
    places: ['app', 'panel'],
  },
  {
    topic: 'boards',
    q: 'İnternet yokken tahta nasıl açılır?',
    a: 'Tahtadaki karekodu telefonunuzla okutun; telefonda çıkan 6 haneli kodu tahtaya yazın. Bunun için telefonun internete bağlı olması gerekir.',
    places: ['app', 'panel'],
  },
  {
    topic: 'boards',
    q: 'Tahta “çevrimdışı” görünüyorsa ne yapmalıyım?',
    a: 'Tahtanın açık ve internete bağlı olduğunu kontrol edin. Tahta internete bağlanınca durumu kendiliğinden düzelir. Kapalı tahtaya gönderilen iş, tahta açılınca yapılır.',
    places: ['app', 'panel'],
  },
  {
    topic: 'boards',
    q: 'Tahta ne zaman kendiliğinden kilitlenir?',
    a: 'Tahta ders bitince ve gün sonunda kendiliğinden kilitlenir. Ders dışında açılan tahtanın ne kadar açık kalacağı Akıllı Tahtalar › Ayarlar › Açma ve Kilit sayfasında seçilir.',
    places: ['panel'],
  },
  {
    topic: 'boards',
    q: 'Tahtaya telefondan dosya gönderebilir miyim?',
    a: 'Evet. Tahta açıkken telefonda tahtanın sayfasını açıp Gönder’i seçin. Dosya ya da site bağlantısı gönderebilirsiniz; dosya tahtanın sağ altında görünür.',
    places: ['app', 'panel'],
  },
  {
    topic: 'boards',
    q: 'Tahta arızasını kime bildiririm?',
    a: 'Telefonda tahtanın sayfasındaki “Arıza bildir” düğmesini kullanın. Bildirim, okulun seçtiği tahta sorumlularına; sorumlu seçilmemişse müdür ve müdür yardımcılarına gider.',
    places: ['app', 'panel'],
  },
  {
    topic: 'boards',
    q: 'Tahta kilidi USB belleği engelliyor mu?',
    a: 'Okul isterse Akıllı Tahtalar › Ayarlar › Güvenlik sayfasından USB belleği kapatabilir. Yalnızca bellek engellenir; dokunmatik ekran, klavye ve fare çalışmaya devam eder.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'boards',
    q: 'Tahta programı nasıl güncellenir?',
    a: 'Tahtalar yeni sürümü kilitliyken kendileri alır. Açık tahta, sınav ve acil durum beklenir. Kapalı tahta, açılınca güncellenir.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'planning',
    q: 'Ders programını nasıl yüklerim?',
    a: 'Ders Programı ve Sınıflar sayfasında e-Okul’dan indirdiğiniz ders programı PDF’ini yükleyin. Sınıflar, dersler ve zil saatleri birlikte gelir; öğretmenler kadrodaki adlarla eşleşir.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'planning',
    q: 'Bir sınıfa özel zil tanımlayabilir miyim?',
    a: 'Evet. Tanımlamalar › Zil Saatleri sayfasında zil düzeni eklerken sınıfları seçin. Örneğin 12. sınıfların 11 dersli gününde farklı öğle arası tanımlayabilirsiniz.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'planning',
    q: 'Yalnızca bugünün zilini nasıl değiştiririm?',
    a: 'Zil Saatleri sayfasında güne tıklayıp “Bu günü düzenle”yi seçin. Değişiklik yalnızca o gün geçerlidir; ertesi gün normal düzene dönülür.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'planning',
    q: 'Blok ders nasıl girilir?',
    a: 'Zil Saatleri sayfasında iki dersin arasındaki satırda “Blok yap”ı seçin. Arada teneffüs olmaz ve öğretmen tahtayı yeniden açmak zorunda kalmaz.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'planning',
    q: 'Sabahçı ve öğlenci eğitimde zil nasıl çalışır?',
    a: 'Zil Saatleri sayfasında eğitim düzeni olarak Yarım gün’ü seçin. Pano sabah sabahçı zilini, sabahçı dersleri bitince öğlenci zilini gösterir.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'planning',
    q: 'Tatiller kendiliğinden gelir mi?',
    a: 'Evet. Ara tatiller, yarıyıl ve yaz tatili MEB çalışma takviminden, resmî ve dinî bayramlar kendiliğinden gelir. İdarenin ilan ettiği tatili Çalışma Takvimi sayfasından ekleyebilirsiniz.',
    places: ['panel'],
  },
  {
    topic: 'planning',
    q: 'Yazılı sınavın saatini neden giremiyorum?',
    a: 'Sınavda saat yerine ders saati seçilir (ör. 3. ders). Saat, o sınıfın o günkü zilinden hesaplanır; zil değişirse sınavın saati de doğru kalır.',
    places: ['app', 'panel'],
  },
  {
    topic: 'staff',
    q: 'Boş derse kimler önerilir?',
    a: 'O gün nöbetçi olanlar ile ilk ve son dersi arasında o saati boş olan öğretmenler önerilir. İzinli olan, o saatte dersi olan ya da başka bir boş derse görevli olan önerilmez. O gün görev almamış öğretmenler üstte yer alır; atamayı idare yapar.',
    places: ['app', 'panel'],
    managers: true,
  },
  {
    topic: 'staff',
    q: 'İzinli öğretmeni nasıl girerim?',
    a: 'İzinli Öğretmenler sayfasında öğretmeni ve tarih aralığını seçin. Dersleri ve nöbet yeri Boş Ders Görevleri sayfasına düşer. Hastalık ya da tanı gibi sağlık bilgisi yazmayın.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'staff',
    q: 'Öğretmenin izin bildirimini nasıl onaylarım?',
    a: 'İzin bildirimi, İzinli Öğretmenler sayfasında ve bildirim kutunuzda onay bekler. Onaylayınca öğretmen panoda izinli görünür, o günkü nöbet yeri boşalır.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'staff',
    q: 'Nöbet çizelgesini nasıl oluştururum?',
    a: 'Nöbet Çizelgesi sayfasında Excel’den yükleyebilir, başka bir aydan kopyalayabilir ya da nöbetleri tek tek ekleyebilirsiniz. Yeni ayın çizelgesi girilene kadar panoda son ayın listesi görünür.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'staff',
    q: 'Kat ve nöbet yeri adını nasıl değiştiririm?',
    a: 'Nöbet Çizelgesi sayfasındaki Nöbet yerleri penceresinden değiştirin. Yeni ad bu ay ve sonraki aylarda geçerli olur.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'staff',
    q: 'Derse görevlendirildiğimi nasıl öğrenirim?',
    a: 'Telefonunuza ve bildirim kutunuza haber gelir. Görevlendirildiğiniz ders, o günkü derslerinizle birlikte görünür.',
    places: ['app', 'panel'],
  },
  {
    topic: 'students',
    q: 'Öğrenci listesini nasıl yüklerim?',
    a: 'Öğrenciler sayfasında e-Okul’dan indirdiğiniz sınıf listesi PDF’ini yükleyin. Excel’den ya da tek tek de ekleyebilirsiniz. Yeni dönemde aynı listeyi yükleyince sınıf atlayan öğrenciler okul numarasından tanınır.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'students',
    q: 'Gözlem kayıtlarını kimler görür?',
    a: 'Öğretmenler ve idare görür; veliler ve pano görmez. Kaydı kimin girdiğini, rehberlik uyarılarını ve görüşme notlarını yalnızca idare ve rehber öğretmen görür.',
    places: ['app', 'panel'],
  },
  {
    topic: 'students',
    q: 'Ayın öğrencisi nasıl seçilir?',
    a: 'Sistem, birden çok öğretmenden artı alan öğrencileri önerir; seçimi idare yapar. Seçilen öğrenci bir ay boyunca panodaki Başarılar kartında görünür.',
    places: ['panel'],
  },
  {
    topic: 'students',
    q: 'Dönem göstergesi not verir mi?',
    a: 'Hayır. Öğrencinin dönem boyunca aldığı gözlemleri üç banda ayırır ve performans notunu verirken yardımcı olur. Not önermez.',
    places: ['app', 'panel'],
  },
  {
    topic: 'students',
    q: 'Rehberlik uyarısı ne zaman çıkar?',
    a: 'Bir öğrenci kısa sürede okulun belirlediği sayıda eksi alınca çıkar. Uyarıyı yalnızca rehber öğretmen ve idare görür.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'students',
    q: 'Doğum günleri panoda nasıl görünür?',
    a: 'Öğrenci listesindeki gün ve ay bilgisiyle kendiliğinden görünür; doğum yılı saklanmaz. Öğrenci adlarının nasıl yazılacağını Panolar sayfasından seçebilirsiniz.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'vocational',
    q: 'Mesleki eğitim bölümü nasıl açılır?',
    a: 'Genel Ayarlar › Modüller sayfasında İşletmelerde mesleki eğitimi açın. Koordinatör müdür yardımcısını ve alanları Genel Ayarlar › Mesleki Eğitim sayfasında seçin.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'vocational',
    q: 'Koordinatör öğretmen nasıl atanır?',
    a: 'İşletmeler sayfasının Koordinatörler sekmesinde koordinatör olabilecek meslek öğretmenlerini işaretleyin. Sonra işletmenin bilgilerinde koordinatörü seçin.',
    places: ['panel'],
  },
  {
    topic: 'vocational',
    q: 'Öğrencinin işletmesi nasıl değiştirilir?',
    a: 'İşletmeler sayfasının Öğrenciler sekmesinde “İşletme değiştir”i seçin. Öğrenci verdiğiniz tarihten itibaren yeni işletmede sayılır; eski çizelge bir gün önce kapanır.',
    places: ['panel'],
  },
  {
    topic: 'vocational',
    q: 'İşletmedeki devamsızlığı nasıl işlerim?',
    a: 'İşletmede Devam sayfasında günleri işaretleyin. Okul günleri ve tatiller kendiliğinden dolar. Devamsızlıklar siz gönderince koordinatör müdür yardımcısına gider.',
    places: ['panel'],
  },
  {
    topic: 'vocational',
    q: 'Rehberlik formlarını nereden yazdırırım?',
    a: 'Mesleki Eğitim › Formlar sayfasında günlük rehberlik formunu, aylık devam çizelgesini ve aylık rehberlik raporunu yazdırabilirsiniz. Yazdırırken ölçeği “Gerçek boyut” (%100) seçin.',
    places: ['panel'],
  },
  {
    topic: 'phone',
    q: 'Mobil uygulamayı nasıl indiririm?',
    a: 'Paneli telefonunuzun tarayıcısında açın; menünün üstündeki İndir düğmesi Android uygulamasını indirir. Diğer telefonlarda uygulamanın tarayıcı sürümünü kullanabilirsiniz: panel adresindeki /admin yerine /app yazın. Panelde kullandığınız e-posta ve şifreyle giriş yapın.',
    places: ['panel'],
  },
  {
    topic: 'phone',
    q: 'Telefonuma bildirim neden gelmiyor?',
    a: 'Uygulamadaki Menü › Bildirimler bölümünde bildirimlerin açık olduğunu kontrol edin. Telefonun pil tasarrufu bildirimleri geciktirebilir; Okul Yayın için pil kısıtlamasını kapatmanız önerilir.',
    places: ['panel'],
  },
  {
    topic: 'phone',
    q: 'Hangi bildirimleri alacağımı seçebilir miyim?',
    a: 'Evet. Uygulamadaki Menü › Bildirimler bölümünde nöbet, ders ve gün sonu hatırlatmalarını açıp kapatabilir, saatlerini değiştirebilirsiniz.',
    places: ['panel'],
  },
  {
    topic: 'phone',
    q: 'Bildirimlerde kişi adı neden yazmıyor?',
    a: 'Telefonun kilit ekranında başkaları görebileceği için bildirimlerde ad yazılmaz. Ayrıntı, uygulamayı açınca görünür.',
    places: ['app', 'panel'],
  },
  {
    topic: 'data',
    q: 'Okulun verilerini nasıl indiririm?',
    a: 'Genel Ayarlar › Okul sayfasındaki KVKK bölümünde “Verileri indir” düğmesini kullanın. Profesyonel pakette okul müdürü, geri yüklenebilen okul yedeği de alabilir.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'data',
    q: 'Destek erişimi nedir?',
    a: 'Okul müdürü, sorun çözülürken Okul Yayın ekibine süreli erişim verebilir. Süre bitince erişim kendiliğinden kapanır. Genel Ayarlar › Destek sayfasından verilir ve geri alınır.',
    places: ['panel'],
    managers: true,
  },
  {
    topic: 'data',
    q: 'Gözlem kayıtları ne kadar saklanır?',
    a: 'Okul seçerse yeni öğretim yılı başlayınca (1 Eylül) önceki yılın gözlem kayıtları kendiliğinden silinir. Ayar, Genel Ayarlar › Öğrenci İşlemleri sayfasındadır.',
    places: ['panel'],
    managers: true,
  },
];

/** Bir yerdeki sorular; yer tutucular doldurulur */
export function faqFor(place: FaqPlace, opts: { trialDays?: number; region?: string; manager?: boolean } = {}): { topic: FaqTopic; q: string; a: string }[] {
  return FAQ_ITEMS.filter((f) => f.places.includes(place) && (place === 'site' || !f.managers || opts.manager)).map((f) => ({
    topic: f.topic,
    q: f.q,
    a: (place === 'panel' && f.web ? f.web : f.a).replace('{trialDays}', String(opts.trialDays ?? 30)).replace('{region}', opts.region ?? ''),
  }));
}

/** Soruları konularına ayırır; sorusu olmayan konu listede yer almaz */
export function faqByTopic<T extends { topic: FaqTopic }>(items: T[]): { topic: FaqTopic; title: string; items: T[] }[] {
  return (Object.keys(FAQ_TOPICS) as FaqTopic[]).map((topic) => ({ topic, title: FAQ_TOPICS[topic], items: items.filter((f) => f.topic === topic) })).filter((g) => g.items.length);
}
