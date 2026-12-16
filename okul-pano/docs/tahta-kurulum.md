# Akıllı tahta kilidi: kurulum rehberi

Pardus ETAP 23 yüklü etkileşimli tahtalar (FATİH Faz-2) için. Mimari ve kurallar: `tahta-kilidi.md`.

> **Önce izin:** Etkileşimli tahtalar MEB demirbaşıdır ve çoğu Liderahenk merkezi yönetimine (ETA Kayıt) kayıtlıdır.
> Kurulumdan önce okul idaresinin ve gerekirse ilçe MEM bilişim biriminin onayını alın. Program Liderahenk'e
> dokunmaz; kendi klasörlerini kullanır (`/opt/okulyayin-tahta`, `/etc/okulyayin-tahta`, `/var/lib/okulyayin-tahta`).

## 1. Paketi kurun (her tahtada bir kez)

Tahtada yönetici hesabıyla (ETAP'ta genellikle `etapadmin`) oturum açın. İki yoldan biri:

- **USB bellekle:** Paketi bilgisayara indirip USB belleğe kopyalayın
  (https://github.com/Ertan88/antigravity-web-design-skills/releases/download/okul-pano-tahta/okulyayin-tahta.deb).
  Tahtada dosyaya çift dokunun, **Kur**'a basın, yönetici şifresini girin.
- **Uçbirimle:**

  ```bash
  wget -O /tmp/okulyayin-tahta.deb https://github.com/Ertan88/antigravity-web-design-skills/releases/download/okul-pano-tahta/okulyayin-tahta.deb
  sudo apt install -y /tmp/okulyayin-tahta.deb
  ```

Yeniden başlatmak gerekmez: kilit ekranı birkaç saniye içinde açılır ve ekranda büyük bir **bağlama karekodu** çıkar.
(Konsola geçişi kapatan ayar tahta ilk kez yeniden başladığında devreye girer.)

**İnternetsiz tahta:** Paket internet olmadan da kurulur (USB bellekle). Ancak tahta okula bağlanmak için **bir kez**
internete çıkmalıdır. Bağlama karekodu sunucudan gelir; internet yokken ekranda "Sunucuya bağlanılıyor…" yazar ve
tahta kilitli kalır. Kurulumu yapan kişi telefonunda **İnternet paylaşımı (hotspot)** açar, tahtayı bu ağa bağlar,
karekodu okutup sınıfı seçer; sonra internet kapatılabilir.

Bağlandıktan sonra internetsiz çalışır:
- Öğretmen karekodu okutunca telefonda 6 haneli kod çıkar, tahtadaki **İnternet yoksa: kod gir** ile açılır
  (telefonun interneti olmalıdır).
- Ders bitince kilitlenme, **Tahtayı kilitle** düğmesi ve teneffüs kuralı tahtanın son aldığı zil saatleriyle çalışır.
- Ders programı, duyurular, zil değişikliği, tatil ve uzaktan aç/kilitle yalnızca internet varken güncellenir.
- Sesli anons için gereken ses paketleri (GStreamer) paketle birlikte zorunlu kurulmaz; tahta internete çıkınca
  Pardus deposundan kendiliğinden bir kez kurulur.

## 2. Tahtayı okula bağlayın

**Telefonla (önerilen):** Okul Yayın uygulamasında alt menünün ortasındaki karekod düğmesine dokunun, tahtadaki
karekodu okutun. Açılan ekranda:

- **Sınıf** tahtasıysa sınıfı seçin (ad kendiliğinden "10-A tahtası" olur).
- **Atölye / laboratuvar** ise adını yazın (ör. "Kimya Laboratuvarı"), bu atölyeyi kullanan sınıfları ve atölyede
  yapılan dersleri seçin. O saatte bu sınıflardan birinin bu derslerden biri varsa tahtada dersi ve öğretmeni yazar.
  Meslek alanı branşlı öğretmenler de atölyenin sınıflarını ve derslerini telefondan değiştirebilir.
- **Katı** nöbet yerleri listesinden seçin. Bina dışındaki yerler (Bahçe, Kantin önü…) panelde **Akıllı Tahtalar ›
  Bina dışındaki nöbet yerleri** kartında bir kez işaretlenince listede çıkmaz.

**Bilgisayarla:** Panelde **Akıllı tahtalar › Tahta ekle** ile tahtada küçük yazan 6 haneli kodu girin.

**Toplu kurulum:** Panelde **Toplu kurulum › Kurulum anahtarı oluştur** ile 7 gün geçerli bir anahtar alın. Her
tahtada kurulum komutunun sonuna `&& sudo okulyayin-tahta-baglan ANAHTAR` ekleyin (panel komutu hazır verir). Tahta
okula kendiliğinden bağlanır ve "Kurulum bekliyor" olarak görünür; sonra tahtadaki karekodu okutup sınıfını ve
katını seçin. Anahtar panelden iptal edilebilir.

## 3. Tahtayı sağlamlaştırın (önemli)

Kilit yalnızca Pardus'u kilitler. Aşağıdakiler yapılmazsa öğrenci kilidi atlatabilir:

| Ne | Neden | Nasıl |
|---|---|---|
| BIOS şifresi | USB bellekten başka sistem açılmasın | Açılışta BIOS'a girin (Vestel'de çoğunlukla F2 / Del), yönetici şifresi koyun, USB'den açılışı kapatın |
| Açılış menüsü (GRUB) şifresi | Açılışta "tek kullanıcı" moduna girilip kilit kapatılmasın | Tahtada terminali açıp `sudo okulyayin-tahta-grub-sifre` yazın; şifreyi iki kez sorar (kullanıcı adı `okul`). Tahta yine şifresiz açılır; şifre yalnızca menüyü düzenlemek ve kurtarma kipi için sorulur. Kaldırmak için `sudo okulyayin-tahta-grub-sifre --kaldir`. Elle `set superusers` eklemeyin: Pardus'un açılış satırları da şifreye bağlanır ve tahta her açılışta şifre ister. |
| Tahta kaynak kilidi | Öğrenci kumandayla ya da ön panelden tahtanın kendi Android'ine veya HDMI girişine geçip müzik açmasın | Tahta menüsünde (kumandadaki ayarlar) kaynak seçimini kilitleyin ya da tahta şifresi koyun; menü adı markaya göre değişir |
| Ses tuşları | Donanım ses tuşları Pardus'tan bağımsızdır | Varsa tahta menüsünden ses üst sınırı ya da tuş kilidi |
| Yönetici (etapadmin) şifresi | Bilinen varsayılan şifreyle oturum açılmasın | `etapadmin` şifresini değiştirin; öğrencilerle paylaşmayın |

Paket, konsola geçişi (Ctrl+Alt+F1…F6) ve Ctrl+Alt+Backspace'i kendisi kapatır
(`/etc/X11/xorg.conf.d/90-okulyayin-tahta.conf`).

## 4. Günlük kullanım

- Teneffüste, öğle arasında, ilk dersten önce ve son dersten sonra tahta kendiliğinden kilitlenir.
- Ders saatinde öğretmenler, katın nöbetçisi ve idare telefondaki Okul Yayın uygulamasıyla karekodu okutarak açar.
  Panelde **Akıllı Tahtalar › Ders saatinde kim açar?** ile "Yalnızca dersin öğretmeni" seçilirse yalnızca dersin ve
  derse görevlendirilen öğretmen, nöbetçi ve idare açar. Uzaktan açma (karekodsuz) her iki ayarda da yalnızca dersin
  öğretmeni, nöbetçi ve idarededir. Tahta dersin bitiş ziline kadar açık kalır; 2 dakika kala uyarı çıkar,
  telefondan 5 dakika uzatılabilir.
- İnternet yoksa: uygulamada okutma sonucunda 6 haneli kod çıkar; tahtada "İnternet yoksa: kod gir" ile girilir.
- **Sınav sayacı:** Tahtayı açtıktan sonra uygulamada "Sınav sayacı" ile süre (20, 40, 80 dakika, zile kadar ya da
  başka) seçilir. Tahta büyük bir sayaç gösterir ve dokunmaya kapanır; sınav teneffüse taşsa da öyle kalır.
  Alt bantta sınav sürerken "Sınav kâğıdınıza ad, soyad ve sınıf bilginizi yazmayı unutmayın. Başarılar.", süre
  dolunca "Sınav bitti. Kâğıdınızı teslim ediniz." yazar; öğretmen ikisini de değiştirebilir (telefonda kendi yazısı
  olarak kalır). Süreyi
  başlatan öğretmen, nöbetçi ve idare değiştirir ya da sınavı bitirir. Süre dolunca tahtada "Süre doldu" yazar; sınav
  bitirilmezse 15 dakika sonra tahta olağan kurala döner. Sayaç başladıktan sonra internet kesilse de sürer.

- **Duyurular:** Panodaki yayında ve onaylı, bütün panolara gönderilmiş duyurular (en çok 5) kilit ekranında sırayla
  döner; duyuru varken nöbetçi adı üst satıra taşınır.
- **Tahtalara anons:** İdare ve duyuru yetkisi olanlar telefonda Akıllı tahtalar ekranındaki hoparlör düğmesiyle
  bütün okula ya da bir kata anons gönderir: üstte bant (20 saniye, dersi bölmez) ya da yalnızca idare için tam ekran
  (60 saniye).
- **Dosya gönderme:** Tahtayı açan öğretmen açılma kartındaki "Dosya gönder" ile telefondan PDF, resim, sunu, Word,
  Excel, ses ya da video gönderir (bir dosya en çok 50 MB). Tahta açıkken sağ altta "Aç / Sonra" kutusu çıkar; dosya
  masaüstündeki "Gelen dosyalar" klasörüne iner ve gün sonunda silinir. Kilitli tahtada dosya bekler. İdare bir kata ya
  da bütün okula gönderebilir; kapalı tahtalar açılınca alır. Sunucudaki kopya tahtalar indirince, en geç 1 günde
  silinir.
- **Acil durum:** Panoda acil durum başlatılınca bütün tahtalarda kırmızı ekran ve talimatlar çıkar; tahta açık ya
  da sınavda olsa da üstte durur, kapatılamaz, acil durum bitince kalkar.

## Programı kaldırma

Terminal gerekmez:

1. **Uzaktan (internet varsa):** Panelde ya da telefonda tahta penceresinde **Programı tahtadan kaldır**. Tahtanın adı
   yazılıp düğme basılı tutulur. Tahta kapalıysa açılınca kaldırır; listede "Kaldırılmayı bekliyor" görünür.
2. **Kaldırma kodu (internet yoksa):** İdare tahta penceresinde **İnternet yoksa: kaldırma kodu** ile 6 haneli kod
   alır; tahtadaki **İnternet yoksa: kod gir** alanına yazılınca program kendini kaldırır. Kod 30 saniye geçerlidir.
3. **Son çare:** Pardus **Yazılım Merkezi**'nde "Okul Yayın Akıllı Tahta" aranıp **Kaldır**'a basılır (yönetici
   şifresi ister).

## 5. Güncelleme

Program kendini günceller: açılıştan 2 dakika sonra ve 10 dakikada bir yeni sürüme bakar. Tahta kilitliyken kurar;
ders saatinde de kurar (kurulum yarım dakika sürer, o sırada yalnızca kilit ekranı yeniden başlar). Açık tahtada, sınavda
ve acil durumda kurmaz; öğretmenin tahtayı açacağı anlarda da (dersin ilk 5 dakikası, teneffüsün son 5 dakikası) bekler.
Kapalı tahta açılınca yeni sürümü alır. Panelde "Şimdi güncelle" tek tahtayı ya da bütün tahtaları hemen denetletir;
tahta o sırada açıksa kilitlendikten sonraki 1 dakika içinde kurar. Paket imzalıdır; imzası tutmayan güncelleme kurulmaz.
Yeni sürüm üst üste açılamazsa önceki sürüme döner. Panelde her tahtanın sürümü görünür; bir tahtayı **deneme
kanalına** alarak yeni sürümü önce orada deneyebilirsiniz.

## 6. Sorun giderme

| Belirti | Bakılacak yer |
|---|---|
| Sesli anons duyulmuyor | Tahtanın sesi açık mı; ses paketleri: `sudo apt install gstreamer1.0-tools gstreamer1.0-plugins-good gstreamer1.0-libav` (internet gerekir) |
| Eşleştirme kodu çıkmıyor | İnternet bağlantısı; `systemctl status okulyayin-tahta`; sunucu adresi `/etc/okulyayin-tahta/config.json` |
| Kilit ekranı görünmüyor | `journalctl -u okulyayin-tahta -n 50`; oturumda `/usr/bin/okulyayin-tahta-kilit` çalışıyor mu |
| Tahta yeniden eşleşmek istiyor | Panelde anahtar yenilenmiş ya da tahta silinmiş olabilir; panelden yeniden ekleyin |
| Programı kaldırmak | `sudo apt remove okulyayin-tahta` (yönetici şifresi gerekir) |
