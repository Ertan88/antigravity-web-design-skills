# Yapılacaklar (deneme listesinden gelen sorunlar, öncelik sırasıyla)

Kaynak: deneme kontrol listesi (Yapılacaklar bölümü), 10 Aralık 2026.

## 1. Kritik
- [x] **İletişim ve yasal sayfalara ulaşılamıyor.** /iletisim, /kvkk, /gizlilik sunucuda var ama tanıtım sayfası kapanınca
      hiçbir yerden bağlantı kalmadı. Giriş sayfasının altına KVKK, Gizlilik, İletişim bağlantıları eklenecek (KVKK ve
      Play Store için zorunlu).
- [x] **Giriş sayfası (C, 15 Aralık):** adres /giris (panel içinde /admin/giris; eski /admin/ adresi oraya yönlenir);
      başlık "Panele giriş"; sol taraf petrol rengi, gerçek pano ve telefon ekranları (örnek verilerle), sağ taraf beyaz
      (koyu temada koyu yüzey). Görseller `scripts/giris-gorselleri.mjs` ile yeniden üretilir.

## 2. Önemli
- [x] **Kat planı, Kaydet'te hizalama (karar: Kaydet, 10 Aralık):** Kaydet'e basınca birbirine yakın kenar ve ortalar
      hizalanır, sonra kaydedilir. (Kaydet düzenlemeyi kapattığı için "Geri al" yok; öğe yeniden sürüklenebilir.)
- [x] **Kilit ekranı arka planı:** yüklenen okul görseli listeden kaldırılabilmeli (Sil, onaylı).
- [x] **Kat planı çıktısı:** tahta kendi şekliyle çizilsin, içinde "Akıllı tahta" ve tahtanın adı; odalara kapı (bina
      girişinden farklı: duvarda boşluk), oda adı kapının yanında; oda şekli sağ paneldeki oda çizimiyle aynı olsun.
      Seçilen tasarım A: kapı duvarda boşluk, oda adı boşluğun yanında. Düzenleyicide oda seçilince "Kapı" (Yok, Üst,
      Sağ, Alt, Sol) ve "Kapının yeri" ayarı. Mobil kat planında kapı boşluğu henüz çizilmez.

## 3. Küçük
- [ ] **Merdiven yazısı:** "Merdiven" yazısı çizginin yalnızca sağında değil, solunda da olabilmeli (yer seçimi).
- [x] Yazdır menüsü alan adıyla uzayıp sağdaki Hızlı işlemler alanına taşıyordu: ad kaldırıldı, menü daraldı.

## Sorun olmayanlar
- Authenticator'da iki kod: eski sunucudan kalan kayıt. Authenticator uygulamasından eski "Okulyayın" kaydını silmek yeterli.
- Platform "Güncelle" düğmesi: henüz denenmedi.
