# Günlük veritabanı yedeği

Sunucu her gece 03.00'ten sonra bütün veritabanını (hesaplar, okullar, yüklenen dosyalar) tek dosyada sıkıştırır,
kendi içinde AES-256 ile şifreler ve S3 uyumlu bir depoya gönderir. Depo sağlayıcısı içeriği okuyamaz.

- Ayarlar girilene kadar **yedek alınmaz.** Bir ayar eksik ya da geçersizse sunucu günlüğünde hangisi olduğu yazar.
- 31 dosya döner (`okulyayin-gun-01.oyb` … `okulyayin-gun-31.oyb`); her ay aynı günün dosyası yenisiyle değişir.
- Yedeğe girmeyenler: açık oturumlar (geri yükleyince herkes yeniden giriş yapar) ve tahtadan telefona gönderilen
  24 saatlik dosyalar.
- Depoya ulaşılamazsa bir sonraki saatte yeniden denenir. Sunucu uyuyorsa uyandığında alınır.

## Depo seçimi

Yedek kişisel veri içerir. **Türkiye'deki bir depo seçilirse yurt dışına aktarım doğmaz.** Yurt dışındaki bir depo
için önce standart sözleşme gerekir (`yurt-disi-aktarim.md`). Depo seçilince `DPA_VERSION` de artırılır. Bu depo
(GitHub) herkese açıktır; yedek için kullanılmaz.

Depo herkese kapalı olmalı ve anahtar yalnızca bu depoya yazabilmelidir.

## Kurulum

Render'da servisin **Environment** bölümüne eklenir (değerler sohbete ya da depoya yazılmaz):

| Ayar | Değer |
|---|---|
| `BACKUP_KEY` | En az 32 karakterlik rastgele metin (`openssl rand -base64 32`) |
| `BACKUP_S3_ENDPOINT` | Sağlayıcının verdiği `https://` adresi |
| `BACKUP_S3_BUCKET` | Depo (bucket) adı |
| `BACKUP_S3_REGION` | Sağlayıcının bölge adı; yoksa boş bırakılır |
| `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY` | Erişim anahtarı |
| `BACKUP_PROVIDER` | Sağlayıcının adı ve ülkesi; Gizlilik sayfasındaki listede görünür |

**`BACKUP_KEY` ve `JWT_SECRET` değerlerini (varsa `DATA_KEY`) sunucudan ayrı, güvenli bir yerde de saklayın.** `BACKUP_KEY`
kaybolursa yedekler açılamaz. `JWT_SECRET` kaybolursa yedek açılır ama şifreli alanlar (telefonlar, doğrulayıcı) okunamaz.

## Geri yükleme

1. Boş bir PostgreSQL veritabanı oluşturun. Dolu veritabanına yükleme yapılmaz.
2. Yedeğin alındığı günkü sürümü derleyin (`npm ci && npm run build`); sürüm farklıysa program bunu söyler ve durur.
3. Yükleyin:

   ```
   cd apps/api
   DATABASE_URL=<boş veritabanı> BACKUP_KEY=<anahtar> node dist/restore.js okulyayin-gun-21.oyb
   ```

4. Sunucunun `DATABASE_URL` değerini yeni veritabanıyla değiştirin; `JWT_SECRET` aynı kalmalıdır.

Yükleme ya tamamen olur ya hiç olmaz: dosya bozuksa ya da anahtar yanlışsa veritabanı değişmez. Yılda en az bir kez
denenmesi önerilir; geri yüklenmemiş yedek, sınanmamış yedektir.
