# Akıllı tahta: gerçek tahtada deneme listesi

Bu işlevler yalnızca bilgisayarda ve testlerle denendi; gerçek bir Pardus ETAP tahtasında denenmedi. Her madde
denenince sonucu (çalıştı / çalışmadı / not) yanına yazılır.

## Kurulum

- [ ] Paket kuruluyor (`okulyayin-tahta.deb`); ek paketler (gstreamer, pulseaudio-utils) okul ağından iniyor.
- [ ] Tahta karekodla ya da kurulum anahtarıyla bağlanıyor; panelde çevrimiçi görünüyor.

## Gürültü uyarısı

- [ ] Tahtada mikrofon var mı? (`parec` ya da `arecord` ile ses alınabiliyor mu)
- [ ] Panelde açınca kilitli tahtada teneffüste ölçüm başlıyor; tahta açılınca mikrofon kapanıyor.
- [ ] Sınıfta yüksek sesle konuşulunca 6 saniye içinde "Ses çok yüksek" kartı ve uyarı sesi çıkıyor.
- [ ] Tek bir kapı çarpması ya da kısa gülme uyarı vermiyor.
- [ ] Az / orta / çok hassasiyetin sınıfta hangisinin doğru olduğu not edilir.
- [ ] Uyarı sesi kendi kendini tetiklemiyor; 90 saniye içinde ikinci uyarı gelmiyor.
- [ ] Tahtanın ayarından "Gürültü uyarısı" kapatılınca o tahtada çalışmıyor.

## USB bellek

- [ ] "Kilitliyken engelle": kilitliyken takılan bellek görünmüyor, tahta açılınca görünüyor.
- [ ] "Her zaman engelle" ve "Engelleme" seçenekleri doğru çalışıyor.
- [ ] Dokunmatik ekran, klavye ve fare hiçbir seçenekte etkilenmiyor.

## Ses

- [ ] Ses üst sınırı: tahtada ses sınırın üstüne çıkarılınca birkaç saniye içinde sınıra iniyor.
- [ ] Telefondan ses kaydıyla anons tahtada bir kez çalıyor (kilitliyken ve açıkken).

## Arıza bildirimi

- [ ] Öğretmen telefonda tahtanın sayfasından "Arıza bildir" ile bildiriyor; sorumluya bildirim geliyor.
- [ ] Panelde "Arızalar" sekmesinde ve tahta kartında görünüyor; "Giderildi" ile kapanıyor.

## Tarayıcı hesapları

- [ ] Öğretmen A tahtayı açıp tarayıcıda EBA / e-posta hesabına giriyor; ders bitip tahta kilitleniyor.
- [ ] Sonraki derste aynı öğretmen açınca hesabı açık duruyor.
- [ ] Başka bir öğretmen açınca tarayıcı kapanıyor ve hesap çıkmış oluyor; yer imleri duruyor.
- [ ] Tahtada hangi tarayıcının kullanıldığı not edilir (Firefox / Chromium / Chrome).
- [ ] Ayar kapatılınca hiçbir şey silinmiyor.

## Tahtadan telefona dosya

- [ ] "Telefona gönder" yalnızca tahtayı açan öğretmen telefondan tahtaya dosya gönderdiyse görünüyor; internetsiz kodla açılınca görünmüyor.
- [ ] Derste Masaüstüne kaydedilen dosya listede çıkıyor; eski dosyalar çıkmıyor.
- [ ] "Telefonuma gönder" sonrası telefona bildirim geliyor; "Tahtadan gelen dosyalar"dan kaydediliyor.
- [ ] Kilitlenmeye 2 dk kala tahta kendisi soruyor (bir kez).
- [ ] OpenBoard ile hazırlanan dersin dosyası nereye kaydediliyor, not edilir.

## Gün akışı

- [ ] Ders saatinde karekodla açma, teneffüste kendiliğinden kilitlenme, üstteki "+2 dk" ve "Şimdi kilitle".
- [ ] Sağ alttaki "Tahtayı kilitle" ve "Telefona gönder" düğmeleri çalışıyor; köşeleri yuvarlak görünüyor.
- [ ] Dersler bittikten sonra öğretmen açabiliyor; ayarlanan dakika sonra kilitleniyor.
- [ ] Son dersten sonra kullanılmayan tahta geri sayımla kendiliğinden kapanıyor.
- [ ] Kilit ekranında "BUGÜNKÜ DERSLER" listesi ve karekod kartının altındaki derslik / atölye adı tam görünüyor.
- [ ] İnternet kesilince kartta kırmızı "İnternet bağlantısı yok" yazısı ve "Kod ile giriniz" düğmesi çıkıyor.
- [ ] Tahta açıkken kapatılıp yeniden açılınca kilitli açılıyor; panelde "Kilitlenmedi" görünmüyor.
- [ ] Panelde tahta durumları (kapalı, bağlantı yok, kilit ekranı çalışmıyor, kilitlenmedi) doğru görünüyor.
