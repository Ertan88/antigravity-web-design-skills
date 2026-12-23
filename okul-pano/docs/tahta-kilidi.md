# Akıllı Tahta Kilidi (Okul Yayın · Tahta)

Etkileşimli tahtaların (Pardus ETAP) teneffüste ve ders dışında kilitli kalmasını, ders saatinde yalnızca yetkili
kişinin telefonla açmasını sağlayan modül. Okul Yayın'ın zil, ders programı, ders görevlendirme, nöbet, sınav ve acil
durum bilgisini kullanır. Bu belge mimarinin ve kuralların tek kaynağıdır.

## 1. Hedef cihaz

- FATİH Faz-2 etkileşimli tahtalar (Vestel; Intel i3, 8 GB RAM, SSD), Pardus ETAP 23 (Debian 12). ETAP 19 (Debian 10)
  ve ETAP 25 (Debian 13) aynı paketle desteklenmeye çalışılır; her sürüm gerçek tahtada denenmeden "destekleniyor"
  denmez.
- Tahtalar MEB'in merkezi yönetimine (Liderahenk, ETA Kayıt) kayıtlıdır. Bizim program Ahenk'e dokunmaz, onun
  dosyalarını ve hizmetlerini değiştirmez; yalnızca kendi klasörlerini kullanır.
- Program Pardus'un kendi uygulamaları gibi Python 3 ve GTK 3 ile yazılır: ETAP'ta bunlar zaten kuruludur, ek
  bağımlılık gerekmez. Kod Python 3.7 ile uyumlu tutulur (ETAP 19).

## 2. Parçalar

| Parça | Yer | Görev |
|---|---|---|
| `okulyayin-tahta` (hizmet, root) | `/opt/okulyayin-tahta`, systemd | Eşleştirme, sunucuyla canlı bağlantı (SSE), günün planı, kilit durumu, güncelleme, sağlık bildirimi |
| Kilit ekranı (oturum) | XDG autostart | Tam ekran, her şeyin üstünde kilit penceresi; klavye ve dokunma yakalanır. Hizmetle yerel soket üzerinden konuşur |
| Sunucu | `apps/api` | Tahta kaydı, kim açar kuralı, okutma, aç / kilitle / uzat, kayıtlar, güncelleme bildirimi |
| Telefon | `mobile` | Okut ve aç, açık kalma süresi, +5 dk, şimdi kilitle; nöbetçi ve idare için Tahtalar ekranı |
| Panel | `apps/admin` | Akıllı tahtalar: eşleştirme, derslik ve kat, kurallar, kayıtlar, sürümler |

## 3. Kim açar (kural)

Kural `packages/shared/src/boardAccess.ts` içindedir ve test edilir. Sırası:

1. Tahta okulun kurallarına göre "teneffüste açık" istisnasıysa (ör. kütüphane) teneffüste de ders kuralı uygulanır.
2. **Ders saatinde** (tahtanın sınıfının o günkü zilinde bir ders sürüyorsa):
   - o saatte o sınıfta dersi olan öğretmen (ders programı),
   - o ders için görevlendirilen öğretmen (ders görevlendirme),
   - o günün nöbetçi öğretmeni (nöbet yeri tahtanın katıysa ya da okul kat seçmediyse),
   - idare (müdür, müdür yardımcısı) açar ya da kilitler.
   Okul ayarı **"Bütün öğretmenler (karekodla)"** (varsayılan) seçiliyse sınıftaki karekodu okutan her öğretmen de
   açar; uzaktan açmada (karekodsuz) bu geçerli değildir, çünkü karekod sınıfta bulunmayı gösterir. "Yalnızca dersin
   öğretmeni" seçilirse yukarıdaki liste geçerlidir.
   Açılan tahta o dersin bitiş ziline kadar açık kalır. **Blok derste** (zil düzenleyicisinde iki ders arası "Blok":
   arada teneffüs yok) dersin öğretmeni ya da görevlendirilen öğretmen bloğun sonraki dersini de veriyorsa tahta bloğun
   sonuna kadar açık kalır; öğretmen değişiyorsa ya da tahtayı idare veya nöbetçi açtıysa o dersin sonunda kilitlenir.
   Tahta internetsizken (internetsiz kodla açılış) blok bilinmez; tahta dersin sonunda kilitlenir.
3. **Teneffüs, öğle arası, ilk dersten önce:** öğretmenler ve idare karekodla açar; tahta sıradaki ders bitince
   kendiliğinden kilitlenir. **Tatil ve ders olmayan gün:** öğretmenler ve idare açar; okulun belirlediği süre sonra
   kilitlenir. Açanın adı kayıtlara yazılır.
   **Son dersten sonra** (etüt, kurs, toplantı) öğretmenler ve idare karekodla açar; tahta okulun belirlediği süre
   (Ayarlar › Dersler bitince, varsayılan 30 dakika) sonra kilitlenir. Okul açık bıraktıysa, son dersten bu süre sonra
   kilitli ve en az 5 dakikadır kullanılmayan tahta kendini kapatır (önce 1 dakika geri sayım; açılırsa vazgeçilir).
   Kilitlenmeye 2 dakika kala tahtanın üstünde geri sayım, "+2 dk" (dersin bitişinden en çok 10 dakika sonrasına kadar,
   kayda düşer) ve "Şimdi kilitle" çıkar. Tahta açıkken sağ altta "Tahtayı kilitle" düğmesi durur; uygulama menüsündeki
   "Tahtayı kilitle" görev çubuğuna sabitlenebilir.
4. Ders programı yüklenmemiş sınıfta yalnızca nöbetçi ve idare açar.
5. Ortak derslik (laboratuvar, atölye, kütüphane) tahtası: o saatte o derslikte dersi olan öğretmen ders programında
   derslik bilgisi olmadığı için bilinmez; ortak derslikte ders saatinde **bütün öğretmenler** açabilir.
6. **Atölye çakışması:** Atölyeyi kullanan sınıflardan ikisinin aynı saatte seçili atölye dersi varsa hangisinin
   atölyede olduğu programdan bilinemez. Sunucu haftalık programdan bu saatleri bulur; panelde tahta kartında
   "N çakışma" rozeti ve atölye ayarında "Çakışan saatler" düğmesi çıkar (telefonda tahta ekranında ve atölye
   adımında). Seçilen sınıf `boards.room_slots` alanında ("gün-ders" → sınıf) tutulur; seçilen sınıf artık
   çakışmada değilse seçim sayılmaz. Seçilmemiş saatte: tahta açıksa açan öğretmenin dersi, kilitliyse bütün adaylar
   ("9-B veya 11-B") yazılır ve adayların öğretmenleri ders kuralıyla açabilir. "Tahtam" önerisinde çakışması
   seçilmemiş atölye, başka tahta bulunmazsa önerilir. Art arda saatler yalnızca sınıflar, dersler ve öğretmenler
   aynıysa (blok ders) tek satırdır. Zil, atölyede o gün dersi olan ilk sınıfın zilidir.

### Sınav sayacı

Tahtayı açabilen öğretmen (ya da açık tahtayı açan öğretmen) ve idare telefondan sayaç başlatır: süre dakika olarak ya
da "zile kadar", isteğe bağlı sınav adı (o günkü sınav takviminden önerilir) ve kısa not. Tahta sayacı tam ekran
gösterir ve dokunmaya kapanır; sınav teneffüse taşsa da böyle kalır. Süreyi başlatan öğretmen, o günün nöbetçisi ve
idare değiştirir (±5 dk, en çok 4 saat) ya da sınavı bitirir. Süre dolunca tahtada "Süre doldu" yazar; bitirilmezse
15 dakika sonra tahta olağan kurala döner (derste açıksa açık, teneffüsteyse kilitli). Sayaç tahtada diske yazılır:
internet kesilse ya da tahta yeniden başlasa da sürer. Kayıtlarda başlatma ve bitirme görünür.

## 4. Okutma ve güvenlik

- Tahta karekodu kendisi üretir: `okulyayin://tahta?b=<tahta>&n=<rastgele>&e=<bitiş>&s=<imza>`; imza tahtanın
  gizli anahtarıyla (HMAC-SHA256) atılır, karekod 30 saniyede bir yenilenir. Sunucu imzayı ve süreyi denetler, aynı
  karekod ikinci kez kabul edilmez. Karekodun fotoğrafı işe yaramaz.
- Okutan kişinin yetkisini sunucu denetler (madde 3); tahta yalnızca sunucudan gelen komutla açılır.
- **İnternet yoksa:** telefon (internete bağlıyken) yetkiyi sunucuda denetletir ve 6 haneli bir kod alır. Kod tahtanın
  gizli anahtarından TOTP ile üretilir (30 sn); ders kodu ile idare kodu ayrı anahtarlarla üretilir. Teneffüste ve öğle
  arasında iki kod da tahtayı sıradaki dersin sonuna kadar açar. Art arda 5 yanlış kodda kod girişi 5 dakika kapanır ve "kurcalama" kaydı düşer.
- Tahta ile sunucu arasındaki anahtar eşleştirmede bir kez verilir; panelden yenilenebilir.
- Geçmiş (eski adı Kayıtlar): hangi tahtayı kim, ne zaman açtı ya da kilitledi. Yalnızca idare görür; 30 gün sonra silinir. Kullanım
  raporu derslik bazındadır, kişi adı içermez.

## 5. Kilit ekranı (tasarım A)

Okul adı; saat ve altında tarih (ör. "2 Aralık 2026 Çarşamba"); teneffüs geri sayım halkası; sıradaki ders ve öğretmeni; kat nöbetçisi; sınıfın o günkü sınavı;
"BUGÜNKÜ DERSLER" listesi (sınıf ve atölye tahtasında; uzun ders adı iki satıra iner); karekod ve yenilenme çubuğu;
altta okulun duyuruları. Derslik ya da atölye adı ve kat karekod kartının altında yazar: başka bilgi yokken alanı
dolduracak kadar büyük, internet yokken ya da dosya bekliyorken küçülür ama kesilmez. İnternet yokken kartta kırmızı,
yanıp sönen "İnternet bağlantısı yok" yazısı ve "Kod ile giriniz" düğmesi; telefondan dosya gelince "n dosya geldi"
kartı çıkar. Zilden 2 dakika önce açık tahtada uyarı bandı
çıkar; öğretmen telefondan 5 dakika uzatabilir (dersin bitişinden en çok 10 dakika sonrasına kadar). Açık dosyalar
kapanmaz: kilit pencere üstüne gelir, açılınca kaldığı yerden devam edilir.

## 6. Güncelleme

- Paket proje simgesini kurar (Pardus menüsündeki "Tahtayı kilitle" kısayolu ve paket bilgisi). Paylaşım için sürüm
  sayfasında `Etkilesimli-tahta-okulyayin-<sürüm>.deb` adlı kopya da bulunur; kurulum komutu ve tahtaların kendini
  güncellemesi sabit adlı dosyayı kullanır.

- Paket `.deb` olarak GitHub Actions'ta derlenir ve GPG ile imzalanır; imza anahtarı sunucuda değil, derleme hattının
  gizli değişkenindedir. Tahtada genel anahtar paketle gelir; imzası tutmayan paket kurulmaz (`gpgv`).
- Kanal: kararlı ve deneme. Kanal okul ayarıdır (Akıllı tahtalar › Ayarlar › Güncelleme); okulun bütün tahtaları
  aynı kanalı izler, yeni bağlanan tahta da okulun kanalını alır. Ayrıntı: 6l.
- Kurulum zamanı (0.20.0): sınavda, acil durumda, bilgisayar açıldıktan sonraki ilk 10 dakikada, dersin ilk 5
  dakikasında ve teneffüsün son 5 dakikasında yapılmaz. Kilitli tahtada bunun dışında her an kurulur. Açık tahtada
  yalnızca tahta açılalı 10 dakika olmuşsa, ses ya da video çalmıyorsa ve dosya inmiyor ya da telefona gönderilmiyorsa
  kurulur. Yeni sürüm açılmazsa eski sürüme dönülür.
- Kurulum sırasında kilit ekranı kapanmaz (hizmet `KillMode=process`): yalnızca hizmet yeniden başlar. Hizmete
  ulaşılamazken kilit ekranı son durumu korur (açık tahtada 1 dakika, kilitlide 4 saniye; sonra kilitli). Hizmetin yeni
  sürümünü görünce kilit ekranı kendini 1 saniyede yeni sürümle yeniden açar. Bu davranış 0.20.0'dan sonraki
  güncellemelerde geçerlidir (0.20.0'a geçişte eski paketin betiği kilit ekranını bir kez kapatıp açar).
- Sunucu, çevrimiçi, kilitli ve eski sürümdeki tahtaya 3 dakikada bir "güncelle" der. 0.12.8'den eski sürümler
  güncellemeye 10 dakikada bir bakar ve yalnızca teneffüsün ilk dakikalarında kurar; zil düzeni 10 dakikanın katıysa
  bakış her gün aynı dakikaya düşer ve tahta kendiliğinden hiç güncellenemez. Kurulum olmadıysa yarım saat beklenir.
- Boş plan yolu (yalnızca 0.12.8'den eski tahta): eski sürüm ders saatinde hiç kurmaz. Kilitli tahtada dersin ilk
  5 dakikası geçtiyse sunucu tahtaya 90 saniyelik zilsiz (ders yok) plan verir, 10 saniye sonra "güncelle" der; tahta
  "ders yok" sanıp kurar. Süre dolunca gerçek plan yeniden gönderilir; yeni sürüme geçen tahtaya zilsiz plan verilmez.
  Bu sürede kilit ekranında ders bilgisi görünmez. Boş planda oturum temizliği kapalıdır (açık hesaplar kapatılmaz);
  kilit, sınav ve acil durum gerçek plandaki gibidir. Açık tahtada, sınavda, acil durumda, dersin ilk 5 dakikasında
  ve teneffüsün son 5 dakikasında yapılmaz.
- Panel: çevrimiçi ve eski sürümdeki tahtada turuncu "Güncelleme bekliyor", kapalı olanda kırmızı "Açılınca
  güncellenecek". Son sürüm bilinmiyorsa (yayım bildirimi okunamadı) "Güncel" yazılmaz.

## 6b. Ses sınırı, kullanım raporu, kat planı, kurcalama

- **Ses üst sınırı:** okul geneli (Ayarlar) ve tahtaya özel (tahtanın ayarı). Kilit ekranı programı üç saniyede bir
  Pardus sesini (pactl) denetler, sınırı aşan sesi sınıra indirir. Tahtanın Android'i ve kasadaki ses tuşları dışarıda kalır.
- **Kullanım raporu** (Akıllı tahtalar › Kullanım): dakikada bir ders saatindeki tahtalar için ders dakikası ve açık dakika
  sayılır, açılışta açılma sayısı artar. Kişi bilgisi içermeyen bu günlük özet öğretim yılı boyunca saklanır (1 Eylül'de
  silinir); kimin açtığını gösteren kayıtlar yine 30 günde silinir. Tahta tahta oran, gün × ders saati ısı haritası, Excel.
- **Kat planı (krokiden):** Tahtalar sekmesinde "Kat planı". Okul alanları (bina katı, atölye, laboratuvar) kendisi
  tanımlar: ad, bina, renk (yeşil ve kırmızı yok; durum noktalarıyla karışmasın), girişler ve isteğe bağlı kroki resmi
  (arkada soluk). Tahtalar alanın içinde sürüklenir, dik ya da yatay çevrilir; konum alanın yüzdesi olarak saklanır
  (`board_plan_areas`, `boards.plan`). Alan tanımlanmamış okulda tahtalar katlarına göre kendiliğinden koridorun iki
  yanına dizilir (eski `planPos` sırası korunur); atölyeler ayrı alanda. Kutuda büyük yazı **tahta adı**
  (krokideki kod, tahta ayarında, okulda tek; ör. "A-Kat1-02"), altında sınıf ya da atölye adı ve durum; durum köşedeki noktadır (sorunlu, sınav,
  açık, çevrimdışı, kilitli). Web: solda alanlar binaya göre (geniş ekranda), sağda seçilen alan; kutuya tıklayınca
  tahtanın kartı (Kilitle, Uzaktan aç, menü) açılır. "Yazdır": koyu başlık şeridi (okul adı türüyle), sayfada iki alan,
  yalnızca yer adları. Telefon: alan çipleri ve tek alan; kutuya dokununca tahtanın alt sayfası. Düzenleme yalnızca
  webde, tahta yönetimi yetkisiyle. "Kat" ayarı (nöbetçi kuralı) plan alanından ayrıdır.
  Telefonda tam ekran (tasarım A): plan kartındaki düğmeyle ya da telefon yan çevrilince (otomatik döndürme açıksa)
  plan yatay ekranı kaplar; sol üstte alan adı ve ‹ › oklarıyla alan değiştirme, sağ üstte kapatma. Kutuya dokununca
  sağda panel: durum, sorunun nedeni, Uzaktan aç ya da Kilitle, "Ayrıntılar" (dikey alt sayfayı açar). Tam ekranda
  ekran kararmaz. Uygulama dikeye kilitlidir; yalnızca Kat planı görünümündeyken telefonla döner. Kapat'a basılınca
  yan çevirme o görünümde bir daha tam ekranı açmaz (telefon hâlâ yan tutuluyorsa ekran yeniden açılmasın diye).
  Web sürümünde (/app) yan çevirme algılanmaz; düğme planı tam pencereye büyütür.
- **Kurcalama bildirimi:** art arda yanlış kod, kaldırma koduyla silme ve kilit ekranının kapatılması idareye bildirilir
  (tahta başına saatte bir). Kilit ekranı çalışmıyor ve kilitlenmedi durumları da bildirilir.

## 6c. USB, sesli duyuru, gürültü uyarısı, arıza bildirimi, tarayıcı hesapları

- **USB bellek** (Ayarlar): "Kilitliyken kapalı" (varsayılan), "Her zaman açık", "Her zaman kapalı". Yalnızca depolama
  sürücüleri (usb-storage, uas) kapatılır; fare, klavye ve dokunmatik etkilenmez.
- **Sesli duyuru:** idare telefondan en çok 30 saniyelik ses kaydı gönderir (sunucuda 10 dakika tutulur, sonra silinir).
  Her duyuru tahtada bir kez çalınır.
- **Gürültü uyarısı** (Ayarlar, varsayılan kapalı): tahta kilitliyken teneffüste, öğle arasında ve boş derste
  mikrofondan anlık ses düzeyi ölçülür. Son 6 saniyenin çoğunda ses eşiğin üstündeyse ortada "Ses çok yüksek" kartı
  6 saniye görünür ve kısa bir uyarı sesi çalar; iki uyarı arasında en az 90 saniye geçer. Hassasiyet: az, orta, çok.
  Tahtanın ayarından tek tek kapatılabilir (atölye, kütüphane). Ses kaydedilmez, hiçbir yere gönderilmez; mikrofon
  yalnızca ölçüm gereken saatlerde açılır. Tahtada mikrofon yoksa çalışmaz. Ses üst sınırı uyarı sesine de uygulanır.
- **Arıza bildirimi:** öğretmen telefonda tahtanın sayfasındaki "Arıza bildir" ile sorunu seçer (kalem / dokunmatik,
  görüntü, ses, açılmıyor, internet, diğer) ve isterse açıklama yazar. Bildirim okulun seçtiği tahta sorumlularına
  (Ayarlar; yalnızca "Ekranlar" yetkisi olanlar), seçilmediyse idareye gider. Aynı tahtada aynı türden açık arıza ikinci
  kez açılmaz. Panelde "Arızalar" sekmesi (açık arıza sayısıyla) ve tahta kartında kırmızı etiket; "Giderildi" ile
  kapanır. Giderilen arızalar bir yıl sonra silinir.
- **Tarayıcı hesaplarının kapatılması** (Ayarlar, varsayılan açık): tahtayı önceki kişiden başka biri açınca (internetsiz
  kodla açılınca da, çünkü kimin açtığı bilinmez), gün sonunda ve tahta yeni açıldığında tarayıcılar kapatılır;
  çerezler, kayıtlı şifreler, oturumlar, site verileri ve geçmiş silinir. Aynı öğretmen sonraki derste yeniden açarsa
  hiçbir şey silinmez. Yer imleri ve tarayıcı ayarları kalır. Sunucu tahtaya kişinin adını değil, tahtaya özel bir iz
  gönderir. Firefox, Chromium, Chrome, Brave, Yandex, Opera ve Vivaldi desteklenir.
- **Tahtadan telefona dosya:** tahta açıkken sağ altta "Tahtayı kilitle"nin yanında "Telefona gönder" düğmesi çıkar; düğme yalnızca tahtayı açan öğretmen o gün telefondan bu tahtaya dosya gönderdiyse görünür (varsayılan olarak gizlidir). Bu derste
  (tahta açıldığından beri) Masaüstü, Belgeler, İndirilenler ve Resimler klasörlerine kaydedilen dosyalar listelenir.
  Seçilenler yalnızca tahtayı açan öğretmenin telefonuna gider; telefonda "Tahtadan gelen dosyalar"da durur ve 24 saat
  sonra sunucudan silinir. Kilitlenmeye 2 dakika kala bu derste kaydedilen dosya varsa tahta kendisi sorar (bir kez).
  İnternetsiz kodla açılan tahtada kimin açtığı bilinmediği için gönderilemez. Hizmet yalnızca kullanıcı klasöründeki,
  gizli klasörde olmayan, izinli türdeki ve en çok 50 MB olan dosyaları gönderir.

## 6d. Bağlantı gönderme, açanı görme, kilit ekranı arka planı, parmak iziyle açma

- **Bağlantı gönderme (tasarım 1B):** Tahta kontrolündeki "Gönder" kutucuğu Dosya ve Bağlantı bölümlerine ayrılır.
  Bağlantı yalnızca açık tahtaya gider ve tahtanın varsayılan tarayıcısında bir kez açılır. Dosya göndermeyle aynı
  yetki geçerlidir (tahtayı açan, dersin öğretmeni, nöbetçi, idare). Yalnızca `http` ve `https` adresleri kabul edilir;
  şemasız yazılana `https://` eklenir, kullanıcı adı ve şifre içeren adres reddedilir. Tahta adresi ikinci kez denetler
  ve bir dakika içinde açılmayan bağlantıyı düşürür. Kayıtlara yalnızca sitenin adı yazılır (ör. eba.gov.tr). Son
  gönderilen 6 adres telefonda hesaba özel saklanır.
- **Açanı görme (tasarım 2A):** Panel kartında açık tahtada "Ayşe YILMAZ açtı" ve altında saat ile yöntem
  (karekodla, uzaktan, parmak iziyle, internetsiz kodla) yazar. Kilitli tahtada bugünkü son açan ya da "Bugün
  açılmadı" yazar. Bu bilgi yalnızca tahtaları yönetenlere (idare, tahta sorumlusu) gider.
- **Kilit ekranı arka planı (tasarım 3B):** Panelde Ayarlar › Kilit ekranı. 5 hazır renk (Gece varsayılandır) ya da
  okulun yüklediği yatay görsel ve 4 seviyeli koyulaştırma. Görsel yalnızca okulun kendi yüklemesiyse kullanılır;
  tahta bir kez indirir, değişince yeniler, inene kadar varsayılan renk görünür. Sınav, acil durum ve kurulum ekranları
  değişmez. Görselde öğrenci yüzü ve adı olmaması panelde uyarılır (KVKK).
- **Parmak iziyle açma (tasarım 4B):** Telefonda Tahtam ekranında, şu an dersi olan (ya da derse görevlendirilen)
  öğretmene kendi sınıfının tahtası kilitliyse "Parmak iziyle aç" çıkar. Telefon parmak izi ya da yüz tanımayla
  doğrular (cihaz şifresine düşülmez), sunucu yetkiyi yeniden denetler: yalnızca o saatte o sınıfta dersi olan
  öğretmen. Nöbetçi, idare ve başka öğretmen bu yolla açamaz; teneffüste karekod gerekir. Kayıtlarda "parmak izi"
  yazar. Okul Ayarlar › Açma ve kilit'ten kapatabilir. Not: parmak izi telefonun sahibini doğrular, öğretmenin sınıfta
  olduğunu doğrulamaz; karekod bunu sağlar. Bu yüzden yalnızca kendi dersiyle sınırlıdır.

## 6e. "Tahta açık" kartı (tasarım A)

- Tahta açıkken sağ altta koyu bir kart durur (eski "Telefona gönder" ve "Tahtayı kilitle" hapları yerine). Başlıkta
  "Tahta açık", açan öğretmenin adı ve kilitlenmeye kalan dakika yazar; yer yetmezse ad kısalır, süre hep görünür.
  İnternetsiz kodla açılınca ad bilinmez, "32 dk kaldı" yazar.
- Kutucuklar: "+2 dk" (uzatılabiliyorsa; değilse soluk ve basılamaz), "Telefona" (yalnızca bu derste kaydedilen
  dosya varken) ve "Kilitle".
- Kart başlığından tutulup sürüklenir; ekranın dışına çıkmaz. Yeri tahtada saklanır, ekran çözünürlüğü değişirse
  sağ alta döner. "Telefona gönder" kutusu ve gelen dosya kutusu kartın üstünde açılır.
- Açanın adı sunucudan açma komutuyla gelir (yalnızca o anki açılış; uzatmada değişmez).

## 6f. Kilit ekranındaki sayı ("Sayıyı yaz")

- Kilit ekranında karekodun altında "Karekod okunmuyor mu?" yazar; dokununca "Sayı: 482 913" görünür (tasarım 1A,
  0.21.1). Sayı karekodla aynı sırdan ayrı anahtarla türer (TOTP, 6 hane, 30 sn); tahtaya yazılan internetsiz
  kodlarla karışmaz.
- 0.27.1: Sayının ayrı süresi (30 saniyelik halka) kalktı. Karekod ve sayı aynı 30 saniyelik adımdan birlikte üretilir,
  adım başında ikisi aynı anda değişir; alttaki çubuk ikisinin yenilenmesini gösterir. Sayı açıldıktan sonra tahta
  açılana kadar ekranda kalır. Karekodun bitişi adımın sonundan 10 saniye sonradır (okutma payı).
- 0.27.2: Karekodun altındaki çubuk doğrudan saatin 30 saniyelik adımına bağlıdır; sona gelince beklemeden baştan
  başlar. Adım değişince kilit ekranı yeni karekodu ve sayıyı saniyelik yoklamayı beklemeden hemen alır.
- Telefonda karekod ekranındaki "Sayıyı yaz" ile yazılır (`POST /boards/scan-code`). Sunucu sayının okuldaki hangi
  tahtaya uyduğunu bulur (bir önceki adım da kabul edilir); birden çok tahtaya uyarsa yeni sayı istenir. Sayı bir kez
  kullanılır, dakikada en çok 10 deneme yapılır. Açma kuralı karekodla aynıdır, kayıtlarda karekodla açma görünür.
- Güvenlik karekodla aynı düzeydedir: sayıyı da karekodu da sınıfta tahtayı gören biri okuyabilir.

## 6g. Kendini test eden arıza, toplu kurulum, sınıfa çağrı, dersi önceden hazırlama

- **Arıza testi (tasarım 1B):** Öğretmen arıza bildirince tahta açık ve bağlıysa kendini test eder: dokunmatik aygıt
  (`/proc/bus/input/devices`), bağlı ekran (`/sys/class/drm`), ses kartı ve sesin kapalı olup olmadığı, sunucuya
  gecikme, disk, saat farkı. Sonuç arızanın yanına yazılır; panel ve telefon önce "Olası neden"i, sonra servis bilgisini
  (model, seri no, sistem, sürüm) gösterir, ayrıntılar katlanır. Okunamayan değer arıza sayılmaz. Kişisel veri alınmaz.
  "Yeniden başlat" yalnızca tahta kilitli ve bağlıyken; tahta da komutu alınca kendisi kilitli mi diye yeniden bakar.
- **Toplu kurulum (tasarım 2A):** Panelde Akıllı tahtalar › Toplu işler. Kurulabilecekler sabit listedir (GeoGebra,
  Stellarium, GCompris, VLC; Wi-Fi ağı, tarayıcı ana sayfası, masaüstü kısayolu). Sunucu yalnızca listeden seçim
  gönderir; paket adları tahta programının içindedir (`jobs.py`), komutlar kabuksuz çalışır. Tahta kurulumu
  güncellemeyle aynı koşulda yapar (kilitli, sınav ve acil durum yok, ders dışında). Wi-Fi şifresi sunucuda şifreli
  durur ve bütün tahtalar bitirince silinir.
- **Biten kurulumlar Geçmiş'te (tasarım B):** Toplu işler satırlarında yalnızca süren iş görünür: bekleyen ve hata
  veren tahtalar, bir de denemesi bitmişse "Bütün tahtalara gönder" (14 gün). Biten tahtalar beklemeden Geçmiş
  sekmesine geçer. Geçmiş dört bölümdür: Tahta kayıtları (30 gün), Pardus güncellemeleri, .deb kurulumları, Program
  ve ayarlar (1 yıl). Her gönderim bir satırdır, dokununca tahtalar açılır. "Kaldır" yalnızca bekleyen ve hata veren
  tahtaları siler. Hata veren tahta varken okulun .deb dosyası sunucuda kalır (en çok 14 gün), "Yeniden dene" çalışır.
- **Paket adıyla kurma ve kaldırma (0.17.0):** Toplu işler › "Başka program". Okul müdürü, müdür yardımcıları ve
  tahta sorumluları kullanır ("Ekranlar" yetkisi tek başına yetmez). Paket adı Debian kuralına uymalıdır; tahta programının kendisi
  seçilemez. Önce "Dene": internete bağlı, 0.17.0 ya da daha yeni sürümlü bir tahtada `apt-get -s` çalışır, hiçbir şey
  kurulmaz; panelde paketin varlığı, kaç paket ve kaç MB olduğu, kaldırılacak paketler görünür. Gönderim basılı
  tutularak yapılır. Her tahta işi yapmadan önce kendisi de dener: kurulum başka bir paketi kaldıracaksa kurmaz;
  kaldırma tahta programını, ağ yöneticisini, masaüstü oturumunu ya da sistemin gerekli (required, important,
  essential) paketlerini götürecekse kaldırmaz. Yalnızca tahtanın tanımlı (imzalı) depolarından kurulur; dışarıdan
  `.deb` dosyası kurulmaz. Her iş kimin yaptığıyla birlikte kayda geçer.
- **.deb dosyasından kurma (0.18.0):** Toplu işler › ".deb dosyasından kur". Aynı kişiler kullanır. Dosya (en çok
  250 MB) sunucuda veritabanında 1 MB'lık parçalar hâlinde durur (kalıcı diski olmayan kurulumlar da çalışır).
  Seçilen tahtada denenir: tahta dosyayı indirir, SHA-256'sını denetler, `dpkg-deb` ile ad, sürüm, hazırlayan,
  mimari ve kurulum betiklerini okur, kendi paket deposunu ekleyip eklemediğine bakar, `apt-get -s` ile kurulumu
  dener. Panelde bunlar gösterilir; betik ya da depo varsa sarı uyarı çıkar. Sonra dosya önce yalnızca o tahtaya
  kurulur (basılı tutarak). Orada kurulduktan sonra listeden "Bütün tahtalara gönder" (paket adı yazılır, basılı
  tutulur). Tahta programı ve sistem paketleri, işlemciye uymayan dosya ve başka paket kaldıracak kurulum reddedilir.
  Okulun dosyası bütün tahtalar bitirince ya da 14 gün kullanılmazsa sunucudan silinir.
- **Pardus güncellemeleri (0.25.0):** Toplu işler › "Pardus güncellemeleri" (aynı kişiler). Her tahta günde bir,
  kilitli ve ders dışındayken paket listesini yeniler ve bekleyen güncellemeleri sayar (`apt-get -s upgrade
  --with-new-pkgs`); sayı tahta kartında "143 güncelleme" hapı, Toplu işler satırında "12 tahtada güncelleme bekliyor"
  olarak görünür. Güncelleme önce seçilen tek tahtada yapılır; orada sorunsuz biterse (son 14 gün) satırdan "Bütün
  tahtalara gönder" (basılı tutarak). Tahta kilitli, sınav ve acil durum yokken ve ders dışındayken başlar; bütün
  tahtalara gönderilince okulun interneti tıkanmasın diye her tahta 0-20 dakika arası rastgele bekler. Önce yarım
  kalmış kurulum tamamlanır (`dpkg --configure -a`), sonra `apt-get upgrade --with-new-pkgs` çalışır: hiçbir paket
  kaldırılmaz, okulun değiştirdiği yapılandırma dosyaları korunur. Kurulum ayrı bir systemd biriminde çalışır; tahta
  programı kendini güncellerse yarıda kesilmez. Çekirdek, masaüstü ya da sistemin temel paketleri güncellendiyse tahta
  kilitli ve ders dışındayken (teneffüste en az 4 dakika kalmışsa) kendini yeniden başlatır; açıksa kilitlenmesi
  beklenir. Sonuç Geçmiş sekmesinde tahta tahta görünür ("143 paket güncellendi · 12 dk"). Tahta programı
  0.25.0'dan eski tahtalara gönderilmez.
  - **0.30.1:** Uygun an kurulum listesinden ayrı olarak dakikada bir aranır (sunucuya ulaşılamasa da). Bilgisayar
    bu arada kapatılıp açıldıysa güncelleme uygulanmış sayılır ve "yeniden başlatma bekliyor" kalkar (açılış kimliği
    karşılaştırılır; eski kayıtta güncellemenin bittiği an). Kilidi olmayan tahta yalnızca okul saatleri dışında,
    teneffüste değil, yeniden başlar.
  - **Kurulum sürüyor mu (0.30.1):** `dpkg`, `apt-get`, `apt` ya da gerçek `unattended-upgrade` çalışıyorsa.
    unattended-upgrades paketinin sürekli çalışan kapanış yardımcısı (`unattended-upgrade-shutdown`) sayılmaz;
    sayılınca o tahtalar uzaktan kapatmayı hep "güncelleme kuruluyor" diye reddediyordu.
- **"Şimdi güncelle" sonucu:** Sunucu her tahtanın sürümünü kanalın son sürümüyle karşılaştırır. Güncel tahtaya istek
  gönderilmez ve "güncel" denir; bağlı olmayan tahta ayrı sayılır ("açılınca kendisi güncellenir"). Son sürüm
  öğrenilemezse güncel denmez, istek gönderilir. Tek tahtada mesajda tahtanın adı yazılır.
- **Ön panel tuşları, uyku düğmesi, klavye (0.26.0, 0.26.1):** Akıllı tahtalar › Ayarlar › Güvenlik › "Kilitliyken
  tuşları ve klavyeyi kapat" (varsayılan açık). Ses, parlaklık, kaynak, menü tuşları, uyku düğmesi ve klavye Linux'ta
  giriş aygıtlarından gelir; hizmet tahta kilitliyken bu aygıtları `EVIOCGRAB` ile kendine ayırır, basışlar başka
  programa (çekirdeğin Ctrl+Alt+Del'i dahil) ulaşmaz. Uyku tuşu ayrıca `systemd-inhibit` ile engellenir. Açılınca
  bırakılır; hizmet durursa ayırma kendiliğinden kalkar. Dokunulmayanlar: güç düğmesi (güç tuşunu da taşıyan aygıt
  dahil; kısa basış düzgün kapatır, engellenseydi 4 saniye basılı tutup elektriği kesmeye alışılırdı), dokunmatik
  (internetsiz kod ve çağrıdaki "Gördüm" dokunmayla), fare. Sınav sayacı açıkken kapatılmaz (dinleme sınavı),
  bağlanmamış tahtada da kapatılmaz. Bazı tahtalarda panel tuşları ekranın kendi devresinde işlenir ve bilgisayara
  hiç gelmez; bunlar yazılımla kapatılamaz. Arıza testinde "Ön panel tuşları" satırı bunu gösterir (aygıt adları
  satırın üzerine gelince) ve kilitliyken bugün kaç kez basıldığını sayar.
- **Doğrulanmış programlar:** Platform yöneticisi Platform › Tahta programları'nda denetlediği `.deb` dosyalarını
  listeye koyar (ad, açıklama, paket adı, sürüm). Okullar bunları Toplu işler'de kendi adıyla görür ve deneme
  kurulumu yapmadan kurar. Platform okulların kurulumlarını görmez.
- **Sınıfa çağrı (tasarım 3A):** İdare telefondan sınıf seçip okul numarasıyla öğrenci çağırır ya da öğretmene not
  yazar. Tahtada sağ altta kart çıkar; öğrenci adı yazmaz, ad yalnızca tahtayı açan öğretmenin bildirim kutusuna gider
  (telefon bildirimi adsız). Tahta kilitliyse ya da 2 dakikada "Gördüm"e dokunulmazsa "Görülmedi" olur.
- **Dersi önceden hazırlama (tasarım 4A):** Öğretmen "Derslerimi hazırla" ekranında bir hafta içindeki derslerine
  dosya ya da bağlantı ekler, paralel sınıfa tek dokunuşla kopyalar. O derste tahtayı dersin öğretmeni olarak kendisi
  açınca "Bu ders için hazırladıklarınız" kartı çıkar (Sonra / Hepsini aç). Görevlendirilen öğretmene ve internetsiz
  kodla açılışa çıkmaz; bir derste bir kez gider. İçerik ders gününün sonunda silinir.

## 6h. Kapalı mı, kilit hizmeti mi durduruldu (bekçi ve kapanış nedeni)

Bağlantısı kopan tahta panelde eskiden yalnızca "Çevrimdışı" görünürdü: kapatılmış mı, interneti mi yok, yoksa kilit
hizmeti mi durdurulmuş, ayrılmazdı. Artık tahta bunları ayırır:

- **Kapanış nedeni:** Hizmet kapanırken nedenini diske yazar ve internet varsa hemen bildirir: sistem kapanıyor,
  yeniden başlıyor, paket kuruluyor (güncelleme, alarm değil) ya da yalnızca hizmet durduruldu (kurcalama).
- **"Yaşıyorum" izi:** Hizmet dakikada bir açılış kimliğiyle iz bırakır. Temiz kapanış kaydı yoksa açılışta bu izden
  "beklenmedik kapandı" (yeni açılış: elektrik kesintisi, düğmeye basılı tutma) ya da "hizmet çöktü, kendiliğinden
  yeniden açıldı" (aynı açılış) anlaşılır.
- **Bekçi:** `okulyayin-tahta-bekci.timer` dakikada bir hizmete bakar. Durdurulmuş, devre dışı bırakılmış ya da
  engellenmiş (mask) hizmeti yeniden açar ve günlüğüne yazar. Hizmet de bekçiyi denetler; bekçi durdurulursa yeniden
  açar. Paket kurulurken ve kaldırılırken bekçi karışmaz.
- **Bağlantı yokken:** Olaylar diskte bekler (en çok 300), tahta bağlanınca gönderilir. Bu yüzden bilgi geriye dönük
  gelir; bağlantısı olmayan tahtada canlı tespit yapılamaz.
- **Panel ve telefon (tasarım C):** Kartta hap: "Kapatıldı · saat" (gri), "Bağlantı yok · saat" (ders saatinde
  turuncu, ders dışında gri), "Hizmet durduruldu · saat" (kırmızı). Tahtaya dokununca son 24 saatin olayları zaman
  sırasıyla görünür. "Hizmet durduruldu" ve bekçinin müdahalesi idareye kurcalama bildirimi olarak gider.
- "Bağlantı yok", "kilit yok" demek değildir: kilit internetsiz de çalışır.

## 6i. İlk kurulum kontrol listesi (tasarım B, 0.21.0)

Tahta bağlanınca (karekod ya da kurulum anahtarı) telefonda altı bölümlük liste açılır; bölümler istenen sırada
doldurulur. Yalnızca idare ve tahta sorumluları açar.

1. **Tür ve yer** (zorunlu): sınıf ya da atölye, sınıf/kullanan sınıflar ve dersler, kat.
2. **Kurallar**: teneffüste açık kalma, ses üst sınırı, gürültü uyarısı; okulun ayarıyla dolu gelir.
3. **Güvenlik**: konsola geçiş kapalı (`vtLock`) ve açılış menüsü şifresi (`grubPassword`, isteğe bağlı; bkz.
   "Açılış menüsü şifresi okuldan") tahtanın kendisi denetler ve sağlık bildiriminde gönderir (0.21.0 öncesi "bilinmiyor"). BIOS şifresi, kaynak kilidi ve yönetici
   şifresi tahtadan doğrulanamaz: kurulumu yapan "Tamam" ya da "Sonra" işaretler.
4. **Bağlantı ve saat** (zorunlu): tahta bağlı, saat farkı 1 dakikadan az.
5. **Deneme** (zorunlu): telefondan aç, kilitle; ses denemesinde tahta üç kez uyarı sesi çalar ("Duydum"). Ses, sesli
   anons gibi kayıt (WAV) olarak gönderilir; böylece kararlı kanaldaki eski sürümler de çalar (uyarı sesi 0.20'de
   eklenmişti, öncekiler sessiz kalıyordu). Bant 20 saniye görünür. 0.24.1 ve sonrası ses kapalıysa açar, çok kısıksa
   okulun ses sınırını aşmadan %50'ye çıkarır; çalıcı olarak sırayla `paplay`, `pw-play`, `aplay`, GStreamer denenir.
   0.24.2: kilit ekranını kilit hizmeti açtığında (kurulumdan hemen sonra ya da kapatıldıktan sonra) ses sunucusunun
   adresi (`XDG_RUNTIME_DIR`, oturum DBUS'u) verilmiyordu; anons ve ses denemesi bant görünse de sessiz kalıyordu.
   Artık hizmet bu değişkenleri verir, kilit ekranı da eksikse `/run/user/<uid>` klasöründen tamamlar.
6. **Sürüm**: tahta programı güncel mi.

Zorunlular bitmeden "Kurulumu bitir" açılmaz. Sonraya bırakılan ya da tahtanın bulduğu güvenlik eksikleri panelde
kartta "Kurulum eksik" rozetiyle kalır; telefonda listeden işaretlenince kalkar. Bu özellikten önce kurulmuş tahtalar
eksik sayılmaz (`setup.legacy`), listeleri yine açılabilir. Öğretmen kurulumu bitmemiş tahtada yalnızca bilgi görür;
tahtayı kullanması engellenmez.

## 6j. Eşleşirken sunucuya ulaşılamazsa (0.21.1)

- Bağlama ekranında "Sunucuya bağlanılıyor…" yerine nedeni yazar: saat yanlış, sertifika, DNS, yanıt yok, okul ağı
  engelliyor, internet yok. Altında sunucu adresi görünür.
- Güvenli bağlantı saat yüzünden kurulamazsa (sertifika "henüz geçerli değil" ya da "süresi dolmuş") tahta doğru saati
  sunucunun şifresiz (http) yanıtının Date başlığından alır ve 5 dakikadan fazla kaymışsa sistem ve donanım saatini
  ayarlar (10 dakikada bir denenir). Okul ağı saat eşitlemeyi (NTP) engellediğinde de tahta böylece bağlanır.

## 6k. Bağlama ekranı (tasarım A) ve "Masaüstüne dön" (0.22.0)

- Bağlama ekranının üstünde ince bir bar vardır: solda okulyayın logosu ve adı, sağda "Akıllı tahta kurulumu".
  Altında solda karekod, sağda başlık ve üç adım; telefon yoksa paneldeki kod ya da bağlanamama nedeni yazar.
- Sol altta "Masaüstüne dön": **yalnızca tahta okula bağlı değilken** görünür. Tahtanın yönetici yetkili bir
  hesabının (sudo, admin ya da wheel grubu; Pardus ETAP'ta etapadmin) şifresi ekran klavyesiyle (Türkçe Q, "?123"
  sembol katmanı) ya da takılı klavyeyle yazılır. Şifre saklanmaz; hizmet /etc/shadow'daki özetle sistemin crypt
  işleviyle karşılaştırır. Kilitli ve şifresiz hesaplar kabul edilmez.
- Doğruysa kilit ekranı **bir sonraki açılışa kadar** kapanır (işaret /run altında durur). Tahta bu arada okula
  bağlanırsa işaret silinir ve kilit ekranı hemen döner.
- 5 yanlış denemeden sonra 5 dakika beklenir (saat yanlış olabileceği için süre tahtanın saatinden bağımsız sayılır).
- Amacı ilk kurulumda takılan tahtaya GRUB'a girmeden ulaşmaktır (saat, ağ, yeni sürüm kurma).

## 6l. Kanal okul ayarı, kararlıya kendiliğinden geçiş, güncelleme ilerlemesi (0.23.0)

- **Kanal okul ayarıdır.** Tahta düzenleme penceresinde kanal seçimi yoktur; Akıllı tahtalar › Ayarlar ›
  "Güncelleme" bölümündeki "Güncelleme kanalı" kartından okulun bütün tahtaları için seçilir. Değişince tahtalar hemen yeni planı alır.
  Geçişte deneme kanalında tahtası olan okul deneme kanalına alınmıştır.
- **Kararlıya kendiliğinden geçiş.** Deneme kanalındaki sürüm platform ayarındaki gün kadar (varsayılan 3; Platform ›
  Genel Bakış › Durum › Tahta programı: 1, 2, 3, 5 ya da 7 gün) yayında kaldıysa, en az bir tahtada çalışıyorsa ve
  hiçbir tahtada kurulamadıysa kararlı kanaldaki tahtalar da onu alır. Karar sunucudadır: kararlı kanaldaki tahtaya
  deneme bildirimi verilir, GitHub'daki kararlı sürüm sayfası değişmez. Bir tahtada kurulamazsa (ya da kurulum 30
  dakikada bitmeyip eski sürümde kalınırsa) geçiş durur; o sırada henüz güncellenmemiş tahtalar eski sürümde kalır.
  Süre, sunucunun deneme sürümünü ilk gördüğü andan sayılır. Elle kararlıya yükleme (`[tahta-kararli]`) aynen çalışır.
- **İlerleme.** Tahta indirirken yüzdeyi en çok 3 saniyede bir, kurulum başlarken "installing" bildirir. Panelde
  kartın sürüm hapı mavi olur ve yüzde kadar dolar ("Güncelleniyor · %45"), kurulumda çizgili "Kuruluyor…" görünür,
  bitince "Güncel · sürüm" olur. Güncelleme süren tahta varken liste 3 saniyede bir yenilenir. Telefonda Tahtalar
  listesinde aynı hap yalnızca güncelleme sürerken görünür. 10 dakikadan eski ilerleme bildirimi sürmüyor sayılır.

## 6m. Kapanışta kilit ekranı, yazı boyutu (0.23.1)

- Bilgisayar kapanırken ya da yeniden başlarken kilit ekranı kendini gizler (logind "PrepareForShutdown"; hizmet
  yanıt vermiyorsa `systemctl is-system-running` "stopping"). Başlatıcı betik kapanışta kilit ekranını yeniden açmaz.
  Böylece kapanma görüntüsünün arkasında kilit ekranı görünmez.
- Yazı boyutları piksel olarak verilir (96 dpi karşılığı). Sistemin yazı ölçeği ya da dpi ayarı değişse de (ilk
  kurulumda Pardus bunu açılıştan sonra ayarlayabiliyor) yazılar büyüyüp küçülmez, düzen kaymaz.

## 6n. Atölye alanı ve adım adım kurulum (telefon 1.54.12)

- **Alan:** Atölye ve laboratuvar tahtasına "Hangi alanda?" sorulur (ör. "Atölye binası"). Daha önce girilen alanlar
  listeden seçilir, yoksa "Yeni alan" ile yazılır. Aynı ad farklı yazılsa da (büyük/küçük harf, boşluk) tek alan
  sayılır ve ilk yazım kullanılır. Sınıf tahtasında alan yoktur, kat sorulur. Alan isteğe bağlıdır.
- **Kat planı:** Okulun planı yoksa (kendiliğinden düzen) her alan ayrı bölüm olur; alanı olmayan atölyeler
  "Atölye / laboratuvar" bölümünde kalır. Plan elle kurulmuşsa yeni alan için bölüm açılır, tahta boş bir yere
  konur. Sınıf tahtası katının adıyla aynı bölüme kendiliğinden yerleşir. Tür, alan ya da kat değişmediyse elle
  verilen yer korunur.
- **Listeler:** Panelde ve telefonda tahtalar alan başlıkları altında listelenir; her alan ayrı süzgeçtir. "Hepsini
  kilitle" seçili alanın tahtalarını kilitler.
- **Telefonda kurulum (tasarım A):** Her ekranda bir soru. Sınıf: Tahta nerede → Sınıf → Kat → Ad ve yer → Kullanım →
  Son kontrol. Atölye: Tahta nerede → Ad ve yer → Kullanan sınıflar → Dersler → Hangi alanda → Kullanım → Son kontrol.
  Kurulmuş tahtanın düzenlemesi "Son kontrol"den açılır; satıra dokunulunca o adıma gidilir. Panelin "Tahta ekle /
  düzenle" penceresinde de alan seçimi vardır.

## 6o. Uzatma son dakikada, karekod sayfası, açılış menüsü şifresi (0.23.2, telefon 1.54.13)

- **+2 dk:** Kilitlenmeye 1 dakika kala açılır; tahtadaki uyarı da o an çıkar (önceden 2 dk). Öncesinde tahtada ve
  telefonda soluk görünür. Sunucu da aynı kuralı uygular (saat farkı için 10 sn pay). Bu derste kaydedilen dosyayı
  "Telefona gönder" sorusu 2 dk kala gelmeye devam eder.
- **Karekod sayfası:** Karekod telefonun kendi kamerasıyla okutulunca `/tahta` (ve `/tahta-bagla`) sayfası açılır:
  "Uygulamada aç" uygulamanın `/tahta/ac` ekranını, "Tarayıcıda aç" web sürümünde aynı ekranı açar. İçerik adresin
  `#` sonrasında olduğu için sunucuya gitmez; sayfadaki betik biçimini denetleyip bağlantıya koyar.
- **Masaüstüne dön + Kilitle:** Bağlanmamış tahtada "Tahtayı kilitle" masaüstünü kapatıp bağlama ekranına döner.
- **Açılış menüsü şifresi:** `sudo okulyayin-tahta-grub-sifre`. Pardus'un açılış satırları `--unrestricted` alır
  (tahta şifresiz açılır, düzenleme ve kurtarma kipi şifreli). GRUB güncellemesi bu ayarı silerse apt her işten sonra
  `--onar` ile yeniden uygular. Oluşan menüde ilk açılış satırı şifresiz değilse şifre geri alınır.
- **Kurulum listesi:** "Kurulumu bitir" kapalıyken altında eksik kalan yazar; güvenlik rozetinde "Sonra" seçilenler
  ayrı sayılır ("1 eksik · 3 sonraya").
- Kilit ekranında "Karekod okunmuyor mu?"ya dokununca çıkan çapraz çizgi giderildi (çizim yolu sıfırlanmıyordu).

## 6p. Kat planında çizim öğeleri, sekme adları (telefon 1.54.14)

- **Sekme adları:** Akıllı tahtalar sayfasında "Kutular" görünümü "Liste", "Kurulumlar" sekmesi "Toplu işler",
  "Kayıtlar" "Geçmiş", "Rapor" "Kullanım" oldu.
- **Çizim öğeleri:** Planı düzenle'de soldaki listeden Oda (adlı), Koridor, Merdiven, Asansör, WC, Acil çıkış, Yazı ve
  Giriş eklenir. Öğe sürüklenir, sağ alt köşesinden büyütülür. Sağdaki bölümde adı yazılır, "Döndür" ile 90° çevrilir,
  "Kaldır" ile kaldırılır ("Geri al" bildirimiyle). Alanın bütün öğeleri basılı tutarak kaldırılır. Bir alanda en çok
  80 öğe olur. Geniş ekranda düzen soldan sağa liste, kroki, ayarlar (tasarım A); dar ekranda liste krokinin üstüne,
  ayarlar altına iner.
- Öğeler yalnızca çizimdir: odalar tahtalara bağlanmaz, tahta kutuları öğelerin üstünde durur. Kendiliğinden kurulan
  plandan "Planı düzenle"ye geçince öğe eklenmez, alan boş başlar.
- Öğeler panelde, yazdırılan planda ve telefondaki Kat planında (yalnızca görüntü) görünür. Sunucu: `board_plan_areas.items`
  (jsonb, göç 0085).

## 6q. Kilit ekranında pano bilgileri (tasarım C, 0.24.0)

Teneffüste, öğle arasında ve ders dışında kilit ekranı panodaki bilgileri gösterir; **derste kilit ekranı değişmez**.

- Düzen: üstte durum şeridi (küçük halka, "TAHTA KİLİTLİ", sıradaki ders ve öğretmeni), ortada duyuru (görseli varsa
  sağda), altta **Nöbetçiler** ve **Yaklaşan sınavlar** kartları, en altta kayan yazı. Üst satır (okul adı, saat) ve
  karekod kartı aynı boyda kalır.
- Duyurular: "Akıllı tahtalarda göster" seçilenler; görsel yalnızca okulun kendi yüklediği görselse gider, tahta indirip
  saklar (internet yokken son inen gösterilir). Duyuru yoksa günün dersleri görünür.
- Kayan yazı: panodaki kayan yazı metni; sığarsa durur, sığmazsa akar (yalnızca şerit yeniden çizilir).
- Nöbetçiler: okulun bugünkü nöbet yerleri, tahtanın katı başta ve mavi. Atölye ve laboratuvarda gösterilmez.
- Yaklaşan sınavlar: yalnızca tahtanın sınıfının sınav takvimindeki sınavları (bugünden 7 gün); bugün biten sınav
  yazılmaz. Sınav yoksa kart "Yaklaşan sınav yok" yazar. İzinli öğretmenler ve doğum günleri gösterilmez (KVKK).
- İnternet yokken kayan yazının sağında "Son kayıtlı bilgi" yazar.
- Sınav sayacı, acil durum, idareden anons ve gürültü uyarısı önce gelir (değişmedi).
- Panel: Akıllı tahtalar › Ayarlar › Kilit ekranı › **Pano bilgileri** (ana anahtar ve dört parça). Kapalıyken kilit
  ekranı eskisi gibidir. Tek tahtada kapatmak: tahtayı düzenle › "Kilit ekranında pano bilgileri".
- Tahta, pano ekranı sayılmaz (paketteki ekran sınırına girmez). Eski sürümdeki tahtalar yeni alanları yok sayar.

## 7. Bilinen sınırlar (kurulum rehberinde yazılır)

- Tahtanın kendi Android'i, HDMI girişi ve donanım ses tuşları Pardus kilidinin dışındadır: tahta menüsünden kaynak
  kilidi ya da tahta şifresi gerekir.
- BIOS ve açılış menüsü (GRUB) şifresi konmalı, USB'den açılış kapatılmalıdır.
- Kilit kapatılırsa hizmet onu yeniden başlatır; konsol geçişi (Ctrl+Alt+F1…F6) kilitliyken kapatılır.
- Root (yönetici) yetkisi olan biri bekçiyi ve hizmeti birlikte kaldırabilir, günlükleri silebilir. Bekçi ve kapanış
  kaydı bunu engellemez, yalnızca iz bırakır; root şifresi yalnızca idarede olmalıdır.

## 8. Fazlar

1. Çekirdek: kilit, okutma, internetsiz kod, kural, nöbetçi ekranı, panel, güncelleme.
2. Okul entegrasyonu: duyuru (kilit ekranı, ders üstünde bant, tam ekran anons), dosya gönderme, acil durum, sınav
   modu, ses üst sınırı, kurcalama bildirimi, kat planı, kullanım raporu.
3. Ek: sağlık durumu, USB'yi kapatma, sesli duyuru (ses kaydı), gürültü uyarısı, arıza bildirimi, tarayıcı hesaplarının
   kapatılması, tahtadan telefona dosya (yapıldı). Kilit ekranındaki hava uyarısı bandı kaldırıldı. Öğretmen araçları (sayaç, kronometre) dikkat dağıttığı için yapılmadı. Metni
   sentetik sesle okuma kaldırıldı. Telefon ekranını yansıtma ve telefonu
   kumanda yapma denendi, kaldırıldı. Sabah kendiliğinden açma yapılmayacak (okul kararı: tahtayı nöbetçi ya da
   öğretmen açar); ders bitince kendiliğinden kapanma vardır.

## Derste kilitli tahta (0.24.3, tasarım C)

Ders sırasında kilitli tahtada duyuru gösterilmez. Sayaç halkası ve ders bilgisi (sınıf, ders, öğretmen) büyür; altta
"Sıradaki" şeridinde bu tahtanın bir sonraki dersi yazar (sınıf tahtasında sınıf adı yazılmaz, atölyede yazılır).
Günün son dersinde "Günün son dersi · Bitiş 15:40" gibi dersin bitiş saati yazar. Teneffüs, öğle arası ve ders dışı düzeni değişmez; idareden anons
derste de görünür.

## Pano düzeltmeleri (0.24.4)

- Duyuru görseli kırpılmaz: kartın sağına oranı korunarak sığdırılır, yazı kalan alana yerleşir.
- Kayan yazı her ekran karesinde (frame clock) yalnızca kendi şeridi yeniden çizilerek akar; yazı bir kez resme
  dönüştürülüp kaydırılır. Sayaç halkası ve çubuk saniyede dört kez yenilenir.
- Üst şeritteki "Sıradaki" satırı ve ders/öğretmen yazısı sığmazsa yazı boyutu küçülür (en küçük sınıra kadar).
- Parmak iziyle açmada aday tahtalar şu sırayla denenir: ders seçili atölye/laboratuvar, sınıfın dersliği, ders
  seçilmemiş atölye. Böylece laboratuvarda işlenen ders için laboratuvarın tahtası bulunur.

## Saklanan kilit ekranı (0.24.6)

Kilit ekranı bir kez resme çizilip saklanır. Her saniye ve her karede yalnızca değişen parçalar (saat, sayaç halkası,
karekod çubuğu, kayan yazı) bu resmin üstüne çizilir. Ekranın tamamı yalnızca içerik değişince (ders, duyuru sırası,
nöbetçi vb.) yeniden çizilir. Tuş takımı, anons, gürültü kartı, internet uyarısı ve karekod sayısı gösterilirken eski
yöntemle her seferinde baştan çizilir. Görselli duyuruda başlık kesilmez; kartın boş yüksekliğine sığana kadar küçülür.

## Paket: kilit yok (0.27.0)

Akıllı tahta kilidi Profesyonel pakettedir. Okulun paketi düşünce (ya da platform yöneticisi özelliği kapatınca)
sunucu plana `lockOff: true` yazar. Tahta programı bu durumda kilit ekranını göstermez, masaüstü açık kalır;
güncellemeler ders dışında kurulur. Acil durum ekranı yine her şeyin üstündedir. Eski sürümlü tahtalar da açık kalsın
diye sunucu ayrıca 6 saatlik açık kalma süresi gönderir. Yeni tahta eşleştirilemez. Paket dönünce plan yeniden gelir
ve kilit kendiliğinden başlar. Okul müdürüne "Paketiniz" bildirimi gider.

## Açılış menüsü şifresi okuldan (0.28.0, telefon 1.54.38)

- Şifre isteğe bağlıdır. Okul panelde **Akıllı tahtalar › Ayarlar › Kurulum › Açılış menüsü şifresi**'nde "Kullanma"
  ya da "Şifre koy" seçer. Sunucu şifrenin kendisini tutmaz; yalnızca GRUB özetini (`grub.pbkdf2.sha512.10000`, 64
  bayt tuz) `schools.board_grub_hash` sütununda saklar. Şifre geri okunamaz, yalnızca değiştirilir.
- Telefondaki kurulum listesinde (Güvenlik) okul şifre koymadıysa bu tahtaya şifre konabilir ("Tahtaya kur") ya da adım
  atlanır ("Bu adımı atla"). Tahtaya özel özet `boards.grub_hash` sütunundadır; okulun şifresi varsa okulunki geçerlidir.
- Plan `grub` alanında özeti gönderir (yoksa `null`). Tahta (0.28.0) özet değişince kurar ya da kaldırır
  (`okulyayin_tahta/grub.py`); kurduğu özeti `/var/lib/okulyayin-tahta/grub.json`'a yazar. Okul "Kullanma"ya geçince
  yalnızca kendi kurduğu şifreyi kaldırır; tahtada `sudo okulyayin-tahta-grub-sifre` ile elle konan şifreye dokunmaz.
  Aynı istek bir kez denenir (update-grub ağır iştir); hata olursa hizmet yeniden başlayınca tekrar denenir.
- Durumlar: "Kuruldu" (tahta şifreyi bildirdi), "Kullanılmıyor (okul seçimi)", "Kullanılmıyor (atlandı)" (ikisi de
  eksik sayılmaz), "Kuruluyor" (tahta henüz bildirmedi) ve "Kurulmadı" (istendi ama tahtada yok; eski sürümde de böyle).
- GRUB ekranında klavye İngilizce (US) düzendedir: Türkçe harfler yazılamaz, Türkçe klavyedeki "i" tuşu başka harf
  verir. Bu yüzden şifrede yalnızca İngilizce harfler (i ve I hariç) ve rakamlar kabul edilir (8–32 karakter).
  Kullanıcı adı `okul`.

## Pardus güncellemesi göstergesi (0.28.1)

- Kilit ekranının sol altında, kartların altındaki boşlukta tek hap: kurulum sürerken "Pardus güncelleniyor · %40",
  yeniden başlatma gerekiyorsa "Yeniden başlatma bekliyor · ilk uygun teneffüste". Hiçbir kartı kaplamaz.
- Yüzde apt çıktısından sayılır: her paket indirilir (Get:), açılır (Unpacking) ve kurulur (Setting up). Yüzde
  yalnızca bellekte tutulur; hizmet yeniden başlarsa hap kalkar.
- Yeniden başlatma bekleyen tahta açılınca sağ altta bir kez "Pardus güncellemesi kuruldu" kartı çıkar. "Sonra" ya da
  30 saniye kartı kapatır (bir daha çıkmaz). "Şimdi yeniden başlat" yanlışlıkla basılmasın diye 2 saniye basılı
  tutulur (düğme dolar, erken bırakılırsa bir şey olmaz). Hizmet yalnızca tahta açıkken, yeniden başlatma bekliyorsa
  ve sınav ya da acil durum yokken kabul eder.

## Web sürümünde Face ID ile açma (telefon 1.54.39)

Uygulamada parmak iziyle açma telefonun kendi kilidiyle çalışır; telefonun web sürümünde (`/app`) bunun karşılığı
tarayıcının geçiş anahtarıdır (WebAuthn).

- Öğretmen Hesabım › Güvenlik › Bu cihaz'dan "Bu cihazı tanıt"a basar. Telefon Face ID ya da parmak izi ister ve bir
  anahtar çifti oluşturur. Gizli anahtar telefonda kalır; sunucuya yalnızca açık anahtar gider (`passkeys` tablosu).
  Yüz ya da parmak izi verisi telefondan hiç çıkmaz.
- Tahta kartındaki "Face ID ile aç" (Android'de "Parmak iziyle aç"): sunucu tek kullanımlık bir istek üretir
  (`POST …/boards/:id/unlock/passkey-options`, 5 dakika geçerli), telefon imzalar, sunucu imzayı açık anahtarla doğrular
  (`POST …/boards/:id/unlock` gövdesinde `passkey`). Doğrulama geçince uygulamadaki parmak iziyle açmayla aynı kural
  uygulanır: yalnızca kendi dersi, okul ayarında kapalıysa hiç.
- Kullanıcı doğrulaması zorunludur (`userVerification: required`): ekran kilidi şifresi olmayan cihaz tanıtılamaz.
- Anahtar yalnızca sunucunun alan adında geçerlidir (`PUBLIC_URL`). Alan adı değişirse cihazlar yeniden tanıtılır.
- Şifre değişince (geçici şifreden kalıcı şifreye geçiş dahil) bütün geçiş anahtarları silinir.
- Bekleyen istekler sunucu belleğinde tutulur; sunucu tam o sırada yeniden başlarsa bir kez daha basmak yeterlidir.

## Yanlış "kilitlenmedi" bildirimi (0.28.2)

Tahta internet yokken kodla ya da tahtadaki "+2 dk" ile açılınca sunucu bu süreyi bilmez. İnternet gelince tahta
"açığım" deyince sunucu "süresi bittiği hâlde kilitlenmedi" sanıyor ve idareye bildirim gidiyordu; tahta ise kendi
süresi bitince doğru şekilde kilitleniyordu.

- 0.28.2'den itibaren tahta durum bildiriminde kendi açık kalma süresini (`until`) gönderir. Bu süre bitmeden sorun
  sayılmaz; bittiği hâlde açıksa yine bildirilir.
- Eski sürümlerde: tahtanın son açılışı son 12 saat içinde internetsiz kodla olduysa (kayıtlarda `offline-unlock`)
  bildirim gönderilmez.


## Ders hazırlığı: ders başına tek içerik, ders sırasında ekleme, ders klasörü (0.28.3)

- Aynı gün aynı sınıfta aynı dersin bütün saatleri (blok ya da gün içine dağılmış) tek içeriktir. Telefonda tek satır
  ("3–4. ders") görünür; içerik grubun ilk saatiyle kaydedilir. Tahtayı o derslerin herhangi birinde açınca henüz
  gitmemiş içerik bir kez gider.
- Öğretmen tahtayı kendisi açmışken (tahta hâlâ açık) o derse içerik eklerse içerik hemen tahtaya gider. Tahtada kart
  açıksa yeni içerik karta eklenir.
- `prep` iletisinde `folder` (dersin adı) gelir. Tahta dosyaları masaüstündeki "Gelen dosyalar" içinde bu adla açılan
  klasöre kaydeder (yol ayırıcı ve denetim karakterleri temizlenir). Gün sonunda klasörün içi silinir, boş klasör kalkar.
- Telefonda "Eklediklerim" listesi bugün ve sonraki günlerin bütün içeriğini gösterir; tahtaya gitmiş içerik de oradan
  kaldırılabilir (tahtaya inmiş dosya gün sonunda tahtadan silinir).

## Kaçan içerik, kaymayan saat ve güç düğmesi (0.29.0)

- **Kaçan içerik:** Telefon "Tahtaya gönderildi" dediği hâlde tahtada ne hazırlık kartı ne dosya çıkıyordu. Sunucu
  içeriği canlı bağlantıdan (SSE) gönderiyor ama bağlantı sessizce koptuysa ya da sunucu yeniden başladıysa ileti
  kayboluyordu. Artık tahta dakikada bir yaptığı durum bildiriminin yanıtında bekleyen dosya sayısını (`files`) ve
  bu açılışta gönderilen hazırlığı (`prep`) da alır. İnmemiş dosyayı indirir; hazırlıktan henüz gösterilmeyeni karta
  ekler. Öğretmenin kapattığı kart yeniden açılmaz. Hazırlığın gittiği tahta `lesson_preps.board_id` alanında tutulur.
- **Kaymayan saat:** Tahta sunucu saatini planla alıp sistem saatine eklerdi. Pardus saatini internetten düzeltince
  tahta saati birkaç dakika kayıyor, tahta ders bitiminden sonra kilitleniyor ve idareye "kilitlenmedi" bildirimi
  gidiyordu. Artık tahta saati monoton sayaçla sunucu saatine bağlıdır; sistem saati atlasa da kaymaz.
- **Bildirim kuralı:** Sunucu "süresi bittiği hâlde kilitlenmedi" sorununu art arda iki durum bildiriminde (en az bir
  dakika) sürerse bildirir. Paketinde tahta kilidi olmayan okulda bu bildirim gitmez.
- **Güç düğmesi:** Tahta kilitliyken ve ders günü içinde (ilk dersten son dersin bitişine kadar) güç düğmesinin kısa
  basışı `systemd-inhibit --what=handle-power-key` ile engellenir. Gün sonunda düğme yine çalışır. 4 saniye basılı
  tutmak donanımdan elektriği keser; bu engellenemez.
- **Ekranın kendi tuşları:** Bazı tahtalarda ön paneldeki ses, parlaklık, kaynak ve güç tuşları bilgisayara hiç gelmez,
  ekranın kendi devresi (Android tarafı) işler. Arıza testinde "Ön panel tuşları: Yazılımla kapatılamıyor" görünür. Bu
  tahtalarda tuşlar ancak tahtanın kendi menüsündeki tuş kilidiyle kapatılır (bkz. `tahta-kurulum.md`, kaynak kilidi).

## Tahtanın adı ve kartı

- **Form sırası (panel ve telefondaki kurulum):** önce "Tahta nerede?" (Sınıf / okul türüne göre atölye ya da
  laboratuvar), sonra **Tahta adı**, sonra **Sınıf** ya da **Atölye/laboratuvar adı**, en son **Kat** (sınıf) ya da
  **Alan** (atölye). Atölyenin kullanan sınıfları ve dersleri ayrı bölümdedir.
- **Tahta adı** (`boards.place_name`): krokideki kod (ör. "A-Kat1-03"). İsteğe bağlıdır, okulda tektir. Altındaki not
  okulun krokisi varsa krokideki kodun yazılmasını önerir.
- **Görünen ad** (`boards.name`): sınıf tahtasında sunucu sınıfın adını yazar (ana programın öneki yazılmaz; formdan
  gelen ad yok sayılır). Atölyede atölye/laboratuvar adıdır ve zorunludur. Bildirimler, kayıtlar ve onay pencereleri
  bu adı kullanır; böylece tahta adı boş olsa da hiçbir yerde ad boş kalmaz.
- **Kart (tasarım D + E şeridi, panel ve telefon):** türü yazan üst başlık yoktur. Büyük sınıf ya da atölye adı, altında
  "Tahta adı: A-Kat1-03" (yazılmadıysa yok), sonra durum ("Kilitli · bugün açılmadı"). Açık tahtada açan kişi ve saat
  yeşil kutuda yazar. Kartın üstünde (telefonda solunda) renkli şerit durumu gösterir: kilitli gri, açık yeşil, sınav ve
  kurulum sarı, sorun kırmızı; çevrimdışı kart kesik çizgilidir.
- **Bilgi satırları:** her kartta aynı sırada **Program** (tahta programı: "Güncel · 0.30.0", "Bekliyor · 0.29.2",
  "Açılınca güncellenir", güncellenirken yüzde), **Pardus** (işletim sistemi: "143 paket bekliyor", "Yeniden
  başlatılacak", "Güncel"; tahta bağlı değilse eski sayı gösterilmez, "Bilinmiyor" yazar), **Kurulum** ("Tamam", "3
  eksik", "Bekliyor"); gerekince **Çakışma** (tıklanınca seçim penceresi açılır) ve **Arıza**. Yeşil sorun yok, sarı
  bekleyen iş, kırmızı müdahale gerekir. Panelde satırın üzerine gelince tam açıklama çıkar; telefonda aynı bilgiler
  satırın altında simgeli kısa yazılardır ("Program güncel", "Pardus 143 paket", "Kurulum tamam").
- **İşlemler:** kartta yalnızca Kilitle / Uzaktan aç durur; "⋯" menüsü yoktur. Öteki işlemler tahtanın penceresindeki
  "İşlemler" bölümündedir: İşlemler (Kilitle ya da Uzaktan aç, Tahtayı kapat), Bakım (Şimdi güncelle, Anahtarı
  yenile), Programı kaldırma (Kaldırma kodu, Programı tahtadan kaldır; kırmızı). Onay kuralları değişmedi.
- **Sayfa düzeni (tasarım B1):** sağdaki "Hızlı işlemler" sütunu yoktur. Tahta ekle, Anons ve Dosya gönder sekmelerin
  altında, sola dayalı kendi satırındadır. Kilitle, kapat ve güncelle kat seçiminin altındaki çubuktadır; çubuk kapsamı
  yazar ("1. Kat · 5 tahta"). Kartlar sabit genişliktedir (15–17 rem), ekran genişledikçe satıra daha çok kart sığar.
- **Alanın adını değiştirme (tasarım A):** tahta penceresinde "Hangi alanda?" altındaki seçili alanda kalem vardır
  (idare ve tahta sorumluları). Ad değişince o alandaki bütün tahtalar ve kat planındaki aynı adlı alan birlikte yeni adı
  alır. Yazılan ad başka bir alanda varsa iki alan birleşir (uyarı gösterilir); çizimi olmayan eski plan alanı silinir.
  Kat adları burada değiştirilmez: kat listesi nöbet yerlerinden gelir ve o katın nöbetçisi tahtayı bu adla açar.
- **Kat (nöbet yeri) adını değiştirme:** yalnızca panelde, Nöbet Çizelgesi › "Nöbet yerleri" penceresinde ya da
  haftalık tablodaki yer adının yanındaki kalemle (nöbet yetkisi olan). Telefonda ad değiştirilmez. Ad geçerli ay ve sonraki aylarda değişir, geçmiş aylar kayıt
  olarak kalır. Aynı adlı kattaki sınıf tahtaları, kat planındaki alan ve "bina dışı" listesi de yeni adı alır; yazılan ad
  başka bir yerin adıysa iki yer birleşir (uyarı gösterilir). Tahtanın kat listesi de geçerli ay ve sonrasındaki
  nöbet yerlerinden gelir; eski aylarda kalan adlar listede görünmez.
- **Kat planında alan adı:** kendiliğinden dizilmiş plan ilk kez düzenlenip kaydedilirken alanın adı değiştiyse o
  alandaki tahtaların katı ya da atölye alanı da yeni adı alır ("Katı seçilmemiş" ve alansız atölyeler dahil). Böylece
  panel listesi, telefon ve kilit ekranı planla aynı adı gösterir.
- **Geçiş (0096):** sınıf tahtalarının görünen adı bir kez sınıfın adından yazıldı ("10-B tahtası" → "10-B"); tahta
  adı (eski "Yer adı") ve atölye adları olduğu gibi kaldı.

## Uzaktan kapatma (0.30.0)

- **Kim kapatır:** İdare ve tahta sorumluları her tahtayı; öğretmen yalnızca kendi açtığı tahtayı, ders sürerken
  (tahta açıkken). Telefonda tahta ekranındaki "Tahtayı kapat", panelde tahtanın penceresindeki "İşlemler" bölümünde "Tahtayı kapat".
  Onay penceresi: "X kapatılsın mı? Yeniden açmak için tahtadaki güç düğmesine basılır."
- **Toplu kapatma:** Yalnızca idare ve tahta sorumluları; seçili kat ya da alan (kilitlemeyle aynı kapsam). En ağır
  koruma (KURALLAR 3.5): önce kapanacak tahta sayısı yazılır, sonra basılı tutulur. Sayı önce sunucudan alınır;
  onaylanana kadar değiştiyse işlem yapılmaz.
- **Kapatılmayanlar:** Derste açık tahta (toplu kapatmada), sınavdaki tahta, bağlı olmayan tahta, programı 0.30.0'dan
  eski tahta. Acil durumda hiç kapatılmaz. Tahta da komutu aldığında yeniden denetler: program ya da Pardus güncellemesi
  kuruluyorsa, sınav ya da acil durum varsa kapanmaz ve nedeni bildirir.
- **Sonuç (KURALLAR 3.8):** Tahta kapanmadan önce "remote-off" (ya da "remote-off-refused" ve nedeni) olayını hemen
  bildirir; sunucu 10 saniye bekler. "Kapandı" yalnızca bu bildirim gelince yazılır; gelmezse "komut gitti ama tahta
  kapandığını bildirmedi". Toplu kapatmada kapananlar, yanıt vermeyenler, kapanmayanlar ve atlananlar ayrı sayılır.
- **Uzaktan açma yoktur:** Kapanan tahta yalnızca güç düğmesiyle açılır. Bağlı olmayan tahtaya komut sıraya alınmaz.
