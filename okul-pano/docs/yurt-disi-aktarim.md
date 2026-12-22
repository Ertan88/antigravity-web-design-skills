# Yurt dışına veri aktarımı (KVKK m. 9): yapılacaklar

Gizlilik Politikası ve Veri İşleme Sözleşmesi, yurt dışındaki sağlayıcılara aktarımın **Kurul'un ilan ettiği standart
sözleşmelerle** yapıldığını söyler. Bu belge, bu cümlenin doğru olması için yapılması gerekenleri adım adım listeler.
Sözleşmeler imzalanıp Kurul'a bildirilmeden yayına alınan metin gerçeği yansıtmaz.

> Bu belge hukuki görüş değildir. Sözleşme modülünü seçmeden ve imzalamadan önce bir KVKK avukatına danışın.
> Mevzuat ve Kurum'un bildirim yöntemi değişebilir; işe başlamadan önce Kurum'un sitesindeki güncel hâli kontrol edin.

## Neden açık rıza değil

- KVKK m. 9'un 2024 değişikliğinden sonra açık rıza yalnızca **arızi** (ara sıra, düzenli olmayan) aktarımlarda dayanak
  olabilir. Okul Yayın'da aktarım her gün ve sürekli yapılır; açık rıza bu yüzden dayanak olamaz.
- Öğretmen ve öğrenci verisini sisteme okul girer. Bu kişilerin rızasını kayıt sırasında müdürden almak mümkün değildir.
- Rıza geri çekilince hizmet çalışmaz hâle gelir.

## Taraflar ve modül seçimi

Kurul'un standart sözleşmesinde dört modül vardır. Okul Yayın için iki durum söz konusudur:

| Veri | Okul Yayın'ın rolü | Sağlayıcının rolü | Modül |
|---|---|---|---|
| Okulun girdiği veriler (öğretmen, öğrenci, nöbet, duyuru) | Veri işleyen (okul adına) | Alt veri işleyen | Veri işleyenden veri işleyene |
| Kayıt ve iletişim verileri (kayıt formu, Platforma Yaz, iletişim formu) | Veri sorumlusu | Veri işleyen | Veri sorumlusundan veri işleyene |

Bir sağlayıcı iki tür veriyi de işliyorsa (ör. veritabanı) iki modül de imzalanır.

## Sağlayıcı listesi

Liste `apps/api/src/site/pages.ts` içindeki `processors()` tablosuyla aynıdır. Sağlayıcı eklenir ya da çıkarılırsa
bu tablo, VİS sürümü (`packages/shared/src/dpa.ts`) ve bu belge birlikte güncellenir.

| Sağlayıcı | Ülke | İş | Aktarılan veri | Modül |
|---|---|---|---|---|
| Render Services, Inc. | ABD | Uygulama sunucusu | Bütün istekler (okul verisi ve hesap verisi) | İkisi |
| Supabase, Inc. | ABD (veri konumu `DATA_REGION`) | Veritabanı ve dosya saklama | Bütün kayıtlar ve yüklenen dosyalar | İkisi |
| Sendinblue SAS (Brevo) | Fransa | E-posta gönderimi | Alıcının e-postası, e-posta içeriği | İkisi |
| 650 Industries, Inc. (Expo) | ABD | Telefon bildirimlerinin iletilmesi | Bildirim anahtarı, bildirim başlığı ve kısa metni | Veri işleyenden veri işleyene |
| Google LLC (Firebase Cloud Messaging) | ABD | Android bildirimleri | Bildirim anahtarı, bildirim başlığı ve kısa metni | Veri işleyenden veri işleyene |

Bildirim metinlerinde kişi adı yer almaz (CLAUDE.md, KVKK kuralı); bu, Expo ve Google'a giden veriyi en aza indirir.

## Her sağlayıcı için adımlar

1. **Metni indirin.** Kurum'un sitesinden ilgili modülün güncel standart sözleşme metnini indirin. Metin **değiştirilmeden**
   kullanılır; yalnızca boş bırakılan yerler ve ekler doldurulur.
2. **Ekleri doldurun.**
   - Taraflar: aktaran (Okul Yayın'ı sunan kişi ya da şirket, adres, iletişim) ve alıcı (sağlayıcının tüzel kişiliği, adresi).
   - Aktarılan veri kategorileri ve ilgili kişi grupları (öğretmen, öğrenci, idareci, veli yoksa yazılmaz).
   - Aktarımın amacı, sıklığı (sürekli) ve saklama süresi.
   - Özel nitelikli veri: sağlık raporu gibi bir alan varsa ayrıca belirtilir. Şu an izin nedeni serbest metindir; okulların
     buraya sağlık bilgisi yazabileceği unutulmamalı.
   - Teknik ve idari tedbirler: HTTPS, şifreli kolonlar, iki adımlı doğrulama, yetki ayrımı, işlem geçmişi, yedekleme.
3. **Sağlayıcıya iletin.** Sağlayıcının hukuk ya da gizlilik birimine (DPA talep sayfası, privacy e-postası) imza için
   gönderin. Büyük sağlayıcılar kendi sözleşmelerini (DPA, AB standart sözleşmesi) önerir; Kurul'un metni değiştirilemez.
   Sağlayıcı imzalamazsa aşağıdaki "Sağlayıcı imzalamazsa" bölümüne bakın.
4. **İmzalayın.** Taraflar ıslak ya da güvenli elektronik imzayla imzalar. İmza tarihini not edin.
5. **Kurum'a bildirin.** İmzadan sonra **5 iş günü içinde** sözleşme Kurum'a bildirilir. Bildirimi aktaran taraf (Okul
   Yayın) yapar. Bildirim yöntemini (KEP, elden ya da Kurum'un çevrim içi sistemi) Kurum'un sitesinden kontrol edin.
   Süresinde bildirim yapılmaması idari para cezası gerektirir.
6. **Saklayın.** İmzalı sözleşme, bildirim belgesi ve tarihleri depoya **değil**, ayrı ve güvenli bir yerde saklanır
   (gerçek belgeler depoya eklenmez).
7. **Kaydı güncelleyin.** VERBİS kaydı gerekiyorsa yurt dışına aktarım bilgisi orada da güncellenir.

## Sağlayıcı imzalamazsa

- **Bölge değiştirin:** Veriyi Türkiye'de tutan bir sağlayıcıya taşımak aktarımı ortadan kaldırır. Sunucu ve veritabanı
  için Türkiye'de barındırma (ör. `deploy/kurulum.sh` ile yerel bir sunucu) en sağlam çözümdür.
- **Hizmeti kaldırın:** Bildirim için Expo yerine doğrudan FCM kullanmak bir sağlayıcıyı azaltır; e-posta için Türkiye'de
  sunucusu olan bir sağlayıcı seçilebilir.
- **Metni düzeltin:** Sözleşme imzalanamayan sağlayıcı kullanılmaya devam edecekse Gizlilik Politikası ve VİS'teki
  "standart sözleşmeyle yapılır" cümlesi gerçeği yansıtmaz; bir avukatla birlikte yeniden yazılır.

## Yeni sağlayıcı eklerken

1. Bu belgedeki tabloya ekleyin ve modülü belirleyin.
2. Sözleşmeyi imzalayıp 5 iş günü içinde bildirin; **ondan önce** canlıda veri göndermeyin.
3. `processors()` tablosunu güncelleyin, `DPA_VERSION` değerini artırın ve `DPA_DATE` tarihini değiştirin. Okul müdürleri
   panelde ve telefonda onay şeridini görür.

Yedek deposu da bir sağlayıcıdır (`veritabani-yedegi.md`). Dosyalar şifreli olsa da kişisel veri içerir; Türkiye'deki bir depo
seçilirse yurt dışına aktarım doğmaz.

## Durum

| Sağlayıcı | Modül | İmza tarihi | Bildirim tarihi |
|---|---|---|---|
| Render | | | |
| Supabase | | | |
| Brevo | | | |
| Expo | | | |
| Google FCM | | | |
