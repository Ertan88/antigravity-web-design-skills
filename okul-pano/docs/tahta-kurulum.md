# Akıllı tahta kilidi: kurulum rehberi

Pardus ETAP 23 yüklü etkileşimli tahtalar (FATİH Faz-2) için. Mimari ve kurallar: `tahta-kilidi.md`.

> **Önce izin:** Etkileşimli tahtalar MEB demirbaşıdır ve çoğu Liderahenk merkezi yönetimine (ETA Kayıt) kayıtlıdır.
> Kurulumdan önce okul idaresinin ve gerekirse ilçe MEM bilişim biriminin onayını alın. Program Liderahenk'e
> dokunmaz; kendi klasörlerini kullanır (`/opt/okulyayin-tahta`, `/etc/okulyayin-tahta`, `/var/lib/okulyayin-tahta`).

## 1. Paketi kurun (her tahtada bir kez)

Tahtada yönetici hesabıyla (ETAP'ta genellikle `etapadmin`) uçbirimi açın ve şu iki satırı yazın:

```bash
wget -O /tmp/okulyayin-tahta.deb https://github.com/Ertan88/antigravity-web-design-skills/releases/download/okul-pano-tahta/okulyayin-tahta.deb
sudo apt install -y /tmp/okulyayin-tahta.deb
```

Kurulumdan sonra tahtayı yeniden başlatın. Açılışta ekranda 6 haneli bir **eşleştirme kodu** görünür.

## 2. Tahtayı okula bağlayın

Panelde **Akıllı tahtalar › Tahta ekle**: tahtadaki kodu yazın, tahtaya bir ad verin (ör. "9-A tahtası"), bulunduğu
**sınıfı** seçin (laboratuvar, atölye, kütüphane gibi ortak dersliklerde sınıf seçmeyin) ve **katı** yazın. Kat, nöbet
çizelgesindeki nöbet yeriyle aynı yazılmalıdır (ör. "1. Kat"); o katın nöbetçisi o tahtaları açıp kilitleyebilir.

Eşleşince tahta kilit ekranına geçer.

## 3. Tahtayı sağlamlaştırın (önemli)

Kilit yalnızca Pardus'u kilitler. Aşağıdakiler yapılmazsa öğrenci kilidi atlatabilir:

| Ne | Neden | Nasıl |
|---|---|---|
| BIOS şifresi | USB bellekten başka sistem açılmasın | Açılışta BIOS'a girin (Vestel'de çoğunlukla F2 / Del), yönetici şifresi koyun, USB'den açılışı kapatın |
| Açılış menüsü (GRUB) şifresi | Açılışta "tek kullanıcı" moduna girilip kilit kapatılmasın | `sudo grub-mkpasswd-pbkdf2` ile şifre üretin, `/etc/grub.d/40_custom` dosyasına `set superusers` ve `password_pbkdf2` satırlarını ekleyin, `sudo update-grub` |
| Tahta kaynak kilidi | Öğrenci kumandayla ya da ön panelden tahtanın kendi Android'ine veya HDMI girişine geçip müzik açmasın | Tahta menüsünde (kumandadaki ayarlar) kaynak seçimini kilitleyin ya da tahta şifresi koyun; menü adı markaya göre değişir |
| Ses tuşları | Donanım ses tuşları Pardus'tan bağımsızdır | Varsa tahta menüsünden ses üst sınırı ya da tuş kilidi |
| Yönetici şifresi | Bilinen varsayılan şifreyle oturum açılmasın | `etapadmin` şifresini değiştirin; öğrencilerle paylaşmayın |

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

## 5. Güncelleme

Program kendini günceller: açılıştan 2 dakika sonra ve 10 dakikada bir yeni sürüme bakar; tahta kilitliyken ders
dışında, öğle arasında ya da 5 dakikadan uzun teneffüste kurar (ders, sınav ve acil durumda kurmaz). Kapalı tahta
açılınca yeni sürümü alır. Panelde "Şimdi güncelle" tek tahtayı ya da bütün tahtaları hemen denetletir. Paket imzalıdır; imzası tutmayan güncelleme kurulmaz.
Yeni sürüm üst üste açılamazsa önceki sürüme döner. Panelde her tahtanın sürümü görünür; bir tahtayı **deneme
kanalına** alarak yeni sürümü önce orada deneyebilirsiniz.

## 6. Sorun giderme

| Belirti | Bakılacak yer |
|---|---|
| Eşleştirme kodu çıkmıyor | İnternet bağlantısı; `systemctl status okulyayin-tahta`; sunucu adresi `/etc/okulyayin-tahta/config.json` |
| Kilit ekranı görünmüyor | `journalctl -u okulyayin-tahta -n 50`; oturumda `/usr/bin/okulyayin-tahta-kilit` çalışıyor mu |
| Tahta yeniden eşleşmek istiyor | Panelde anahtar yenilenmiş ya da tahta silinmiş olabilir; panelden yeniden ekleyin |
| Programı kaldırmak | `sudo apt remove okulyayin-tahta` (yönetici şifresi gerekir) |
