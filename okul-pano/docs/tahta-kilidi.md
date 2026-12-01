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
   Açılan tahta o dersin bitiş ziline kadar açık kalır.
3. **Teneffüs, öğle arası, ilk dersten önce, tatil:** tahta kilitlidir. Yalnızca idare acil durum için açabilir
   (açık kalma süresi en çok 10 dakika). Nöbetçi teneffüste yalnızca kilitler.
   **Son dersten sonra** (etüt, kurs, toplantı) öğretmenler ve idare karekodla açar; tahta okulun belirlediği süre
   (Ayarlar › Dersler bitince, varsayılan 30 dakika) sonra kilitlenir. Okul açık bıraktıysa, son dersten bu süre sonra
   kilitli ve en az 5 dakikadır kullanılmayan tahta kendini kapatır (önce 1 dakika geri sayım; açılırsa vazgeçilir).
   Kilitlenmeye 2 dakika kala tahtanın üstünde geri sayım, "+2 dk" (dersin bitişinden en çok 10 dakika sonrasına kadar,
   kayda düşer) ve "Şimdi kilitle" çıkar. Tahta açıkken sağ altta "Kilitle" düğmesi durur; uygulama menüsündeki
   "Tahtayı kilitle" görev çubuğuna sabitlenebilir.
4. Ders programı yüklenmemiş sınıfta yalnızca nöbetçi ve idare açar.
5. Ortak derslik (laboratuvar, atölye, kütüphane) tahtası: o saatte o derslikte dersi olan öğretmen ders programında
   derslik bilgisi olmadığı için bilinmez; ortak derslikte ders saatinde **bütün öğretmenler** açabilir.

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
  gizli anahtarından TOTP ile üretilir (30 sn); ders kodu ile idare kodu ayrı anahtarlarla üretilir. Tahta teneffüste
  yalnızca idare kodunu kabul eder. Art arda 5 yanlış kodda kod girişi 5 dakika kapanır ve "kurcalama" kaydı düşer.
- Tahta ile sunucu arasındaki anahtar eşleştirmede bir kez verilir; panelden yenilenebilir.
- Kayıtlar: hangi tahtayı kim, ne zaman açtı ya da kilitledi. Yalnızca idare görür; 30 gün sonra silinir. Kullanım
  raporu derslik bazındadır, kişi adı içermez.

## 5. Kilit ekranı (tasarım A)

Okul adı, derslik ve kat; saat; teneffüs geri sayım halkası; sıradaki ders ve öğretmeni; kat nöbetçisi; sınıfın o
günkü sınavı; karekod ve yenilenme çubuğu; altta okulun duyuruları. Zilden 2 dakika önce açık tahtada uyarı bandı
çıkar; öğretmen telefondan 5 dakika uzatabilir (dersin bitişinden en çok 10 dakika sonrasına kadar). Açık dosyalar
kapanmaz: kilit pencere üstüne gelir, açılınca kaldığı yerden devam edilir.

## 6. Güncelleme

- Paket `.deb` olarak GitHub Actions'ta derlenir ve GPG ile imzalanır; imza anahtarı sunucuda değil, derleme hattının
  gizli değişkenindedir. Tahtada genel anahtar paketle gelir; imzası tutmayan paket kurulmaz (`gpgv`).
- Kanal: kararlı ve deneme. Panelden bir tahta deneme kanalına alınır; yeni sürüm önce orada çalışır.
- Kurulum ders saatinde yapılmaz (gece 03.00 ya da ders dışı); yeni sürüm açılmazsa eski sürüme dönülür.

## 6b. Ses sınırı, kullanım raporu, kat planı, kurcalama

- **Ses üst sınırı:** okul geneli (Ayarlar) ve tahtaya özel (tahtanın ayarı). Kilit ekranı programı üç saniyede bir
  Pardus sesini (pactl) denetler, sınırı aşan sesi sınıra indirir. Tahtanın Android'i ve kasadaki ses tuşları dışarıda kalır.
- **Kullanım raporu** (Akıllı tahtalar › Rapor): dakikada bir ders saatindeki tahtalar için ders dakikası ve açık dakika
  sayılır, açılışta açılma sayısı artar. Kişi bilgisi içermeyen bu günlük özet öğretim yılı boyunca saklanır (1 Eylül'de
  silinir); kimin açtığını gösteren kayıtlar yine 30 günde silinir. Tahta tahta oran, gün × ders saati ısı haritası, Excel.
- **Kat planı:** Tahtalar sekmesinde "Kat planı"; her katta koridorun üst ve alt sırası, sürükle bırakla yerleşir.
- **Kurcalama bildirimi:** art arda yanlış kod, kaldırma koduyla silme ve kilit ekranının kapatılması idareye bildirilir
  (tahta başına saatte bir). Kilit ekranı çalışmıyor ve kilitlenmedi durumları da bildirilir.

## 6c. Yansıtma, kumanda, USB, sesli duyuru, hava uyarısı

- **Ekranı yansıtma** (telefon › tahta › "Ekranı yansıt", yalnızca Android): telefon ekranı saniyede birkaç kare JPEG
  olarak sunucuya gönderilir, tahta bekleyerek (long-poll) çeker. Kareler yalnızca bellekte tutulur, kaydedilmez.
  Tahta açıkken ve açmaya yetkisi olan kişi başlatır; tahta kilitlenince, telefon durunca, 20 saniye kare gelmezse
  ya da 1 saat dolunca biter. Tahtada sağ üstte "Durdur" düğmesi vardır. Ses aktarılmaz.
- **Kumanda** (telefon › tahta › "Kumanda"): sunum düğmeleri (önceki, sonraki, karart, tam ekran), dokunmatik alan
  (fare), kaydırma ve klavye. Tahtada `xdotool` ile uygulanır; yalnızca tahta açıkken çalışır. Wayland oturumunda çalışmaz.
- **USB bellek** (Ayarlar): "Kilitliyken kapalı" (varsayılan), "Her zaman açık", "Her zaman kapalı". Yalnızca depolama
  sürücüleri (usb-storage, uas) kapatılır; fare, klavye ve dokunmatik etkilenmez.
- **Sesli duyuru:** idare duyuruyu yazılı gönderirken "Sesli de okunsun" seçebilir (tahtada espeak-ng ile Türkçe
  okunur) ya da telefondan en çok 30 saniyelik ses kaydı gönderir (sunucuda 10 dakika tutulur, sonra silinir).
  Her duyuru tahtada bir kez çalınır.
- **Hava uyarısı:** panodaki hava uyarısı ayarı açıksa ve okulun konumu girilmişse kilit ekranının üstünde turuncu
  bantta gösterilir.

## 7. Bilinen sınırlar (kurulum rehberinde yazılır)

- Tahtanın kendi Android'i, HDMI girişi ve donanım ses tuşları Pardus kilidinin dışındadır: tahta menüsünden kaynak
  kilidi ya da tahta şifresi gerekir.
- BIOS ve açılış menüsü (GRUB) şifresi konmalı, USB'den açılış kapatılmalıdır.
- Kilit kapatılırsa hizmet onu yeniden başlatır; konsol geçişi (Ctrl+Alt+F1…F6) kilitliyken kapatılır.

## 8. Fazlar

1. Çekirdek: kilit, okutma, internetsiz kod, kural, nöbetçi ekranı, panel, güncelleme.
2. Okul entegrasyonu: duyuru (kilit ekranı, ders üstünde bant, tam ekran anons), dosya gönderme, acil durum, sınav
   modu, ses üst sınırı, kurcalama bildirimi, kat planı, kullanım raporu.
3. Ek: telefon ekranını yansıtma, telefonu kumanda yapma, sağlık durumu, USB'yi kapatma, sesli duyuru, hava
   uyarısı (yapıldı). Zamanlı aç / kapat sonraya kaldı.
