# Okul Pano'yu ücretsiz yayına alma (Render + Supabase)

Kredi kartı gerekmez; hesapları GitHub ile açarsınız. Sonunda şu adresler çalışır
(`okul-pano` kısmı Render'ın verdiği ada göre değişebilir):

| Ne | Adres |
|---|---|
| Yönetim paneli | `https://okul-pano.onrender.com/admin/` |
| Pano (TV'ler) | `https://okul-pano.onrender.com/display/` |
| Mobil uygulamanın web sürümü | `https://okul-pano.onrender.com/app/` |
| Android uygulamada "Sunucu adresi" | `https://okul-pano.onrender.com` |

## 1. Veritabanı: Supabase (ücretsiz PostgreSQL)

Üretim sunucusunun verisi Supabase'dedir (KVKK belgeleri de buna göre yazılıdır: `yurt-disi-aktarim.md`). Uygulama Supabase'in yalnızca PostgreSQL veritabanını kullanır; Supabase'in
giriş (Auth), depolama (Storage) ve hazır REST adresi (Data API) kullanılmaz.

1. [supabase.com](https://supabase.com) › **Start your project** › GitHub ile giriş.
2. **New project**: ad `okul-yayin`, güçlü bir veritabanı şifresi (bir yere not edin), bölge **Central EU (Frankfurt)**.
3. Proje açılınca üstteki **Connect** düğmesi › **Connection string** › **Session pooler** satırını kopyalayın
   (`postgresql://postgres.xxxx:[YOUR-PASSWORD]@aws-0-eu-central-1.pooler.supabase.com:5432/postgres`).
   `[YOUR-PASSWORD]` yerine 2. adımdaki şifreyi yazın. Render'da `DATABASE_URL` olarak bu adres girilir.
   - **Transaction pooler** (6543 portu) seçilmez: uygulama sürekli açık bağlantı ve göç (migration) kullanır.
   - **Direct connection** IPv6 ister; Render'da çalışmayabilir.
4. **Herkese açık REST adresini kapatın (zorunlu):** **Project Settings › Data API** › Data API'yi kapatın
   (seçenek yoksa **Exposed schemas** listesinden `public`'i çıkarın). Kapatılmazsa Supabase "Table publicly
   accessible" ve "Sensitive data publicly accessible" uyarısı gönderir: tablolar, herkese açık `anon` anahtarıyla
   okunabilir hâle gelir.
   - Uygulama da her açılışta bu rollerin (`anon`, `authenticated`) yetkilerini kaldırır ve tablolarda satır
     güvenliğini (RLS) açar; panel ayarı ikinci kattır, ikisi birlikte kullanılır.
   - Data API kapatıldıktan sonra **Logs** sayfasında `schema "pg_pgrst_no_exposed_schemas" does not exist` (3F000)
     satırları görünür. Bu bir hata değildir: Supabase'in REST hizmeti açık şema kalmadığını bildirir.
     Uygulamayı etkilemez.
5. **Advisors › Security Advisor** sayfasında "RLS disabled" uyarısı kalmamalıdır (sunucu yeni sürümle
   açıldıktan sonra **Rerun linter**).

### 1b. Kendi denemeniz için: Neon

Yalnızca ayrı bir deneme kurulumu içindir. Gerçek okul verisi burada tutulacaksa KVKK belgeleri de değiştirilmelidir.

1. [neon.tech](https://neon.tech) › **Sign up** › GitHub ile giriş.
2. **Create project**: ad `okul-pano`, Postgres sürümü varsayılan, bölge **AWS Europe Central (Frankfurt)**.
3. Proje açılınca **Connect** düğmesi › bağlantı adresini kopyalayın. `postgresql://...neon.tech/neondb?sslmode=require...`
   ile başlayan satırın tamamı. Bu adresi kimseyle paylaşmayın.

## 2. Uygulama: Render (ücretsiz web sunucusu)

1. [render.com](https://render.com) › **Get Started** › GitHub ile giriş; GitHub'da Render'a
   `antigravity-web-design-skills` deposuna erişim izni verin.
2. Panelde **New** › **Blueprint** › depoyu seçin. Dal (branch) olarak `claude/okul-dijital-pano-4oao0y`
   seçin (kod ana dala alınmışsa `main`).
3. Render depodaki `render.yaml` dosyasını okur ve üç bilgi sorar:
   - `DATABASE_URL`: 1. adımda kopyaladığınız Supabase adresi
   - `SEED_SUPERADMIN_EMAIL`: kendi e-postanız (platform yöneticisi olacaksınız)
   - `SEED_SUPERADMIN_PASSWORD`: güçlü bir şifre (en az 12 karakter)
4. **Apply**. İlk derleme 10-15 dakika sürer (Logs sekmesinden izlenir). Logda
   `İlk açılış: platform yöneticisi oluşturuldu` yazısını görünce hazırdır.
5. Üstteki `https://...onrender.com` adresine `/admin/` ekleyip girin.

### Giriş hesapları

| Hesap | E-posta | Şifre |
|---|---|---|
| Platform yöneticisi (siz) | 3. adımda yazdığınız e-posta | 3. adımdaki şifre |
| Örnek okul müdürü | `mudur@okulpano.local` | `SEED_DEMO_PASSWORD` |
| Örnek öğretmen (mobil) | `ogretmen@okulpano.local` | `SEED_DEMO_PASSWORD` |
| Örnek editör | `editor@okulpano.local` | `SEED_DEMO_PASSWORD` |

Örnek okul kendiliğinden kurulmaz. Tanıtım için isterseniz ilk açılıştan önce Render'da `SEED_DEMO` değerini `true`,
`SEED_DEMO_PASSWORD` değerini de yöneticininkinden farklı bir şifre yapın (yalnızca veritabanı boşken etkilidir).
Gerçek okulların bulunduğu sunucuda örnek okul bulundurmayın.

## 3. TV'ler ve telefonlar

- **TV:** tarayıcıda `https://...onrender.com/display/` adresini açın; ekranda çıkan 6 haneli kodu panelde
  **Panolar** › **Pano ekle** ile girin.
  Android TV / Google TV'de önerilen yol **Okul Yayın Pano** uygulamasıdır (TV açılınca panoyu kendiliğinden açar,
  kumandayla çıkılamaz): Downloader uygulamasına `...onrender.com/tv` yazın. Ayrıntı: [tv-uygulamasi.md](tv-uygulamasi.md).
- **Android uygulama:** girişte sunucu adresine `https://...onrender.com` yazın.
- **Uygulama kurmadan:** `https://...onrender.com/app/` telefonda tarayıcıdan açılır; "Ana ekrana ekle" ile
  uygulama gibi kullanılır.

## Ücretsiz planın sınırları

- **Uyku:** Render'ın ücretsiz sunucusu 15 dakika hiç istek gelmezse uyur; ilk açılış yaklaşık 1 dakika sürer.
  Açık bir pano (TV) sunucuyla sürekli bağlantıda kaldığı için gün içinde uyumaz. Gece panolar kapalıyken
  uyuyabilir; sabah ilk açılan pano onu uyandırır (bu sırada pano son kayıtlı veriyle açılır). Uykuyu kaldırmak için
  aşağıdaki dış izlemeyi kurun.

### Sunucuyu uyanık tutma (dış izleme, ücretsiz)

Depodaki GitHub iş akışı (`okul-pano-uyanik.yml`) yalnızca yedektir: GitHub zamanlanmış işleri saatlerce
geciktirebildiği için sunucuyu uyanık tutmaya yetmez. Asıl iş için ücretsiz bir izleme hizmeti kullanın:

1. [UptimeRobot](https://uptimerobot.com) hesabı açın (ücretsiz plan; kredi kartı istemez).
2. **Add New Monitor** › tür **HTTP(s)**, adres `https://<sunucunuz>.onrender.com/api/health`,
   aralık **5 dakika**.
3. Uyarı kişisi olarak kendi e-postanızı seçin; isterseniz telefon uygulamasını kurup anlık bildirimi açın.

Böylece sunucu hiç uyumaz; çökerse ya da açılamazsa size haber gelir. (Sunucu kapalıyken kendisi bildirim
gönderemez; bu yüzden dış izleme gereklidir.) Alternatif: [cron-job.org](https://cron-job.org) ile aynı adrese
dakikada bir istek. Render'da ücretli plana geçince dış izleme yine çökme uyarısı için kalabilir.

### Pano bağlantısı koptu bildirimi

Eşleştirilmiş bir pano **okul günü, ilk dersten 15 dakika önceden son ders bitimine kadar** 10 dakika bağlanmazsa
okul müdürüne, müdür yardımcılarına ve "Panolar" görevi verilenlere telefon bildirimi ve uygulama içi bildirim gider
(kesinti başına bir kez); pano geri gelince "yeniden bağlandı" bildirimi gelir. Akşam, hafta sonu ve tatilde
bildirim gitmez. Sabah açılmayan pano için "bugün henüz bağlanmadı" yazar.
- **Aylık süre:** ücretsiz planda ayda 750 saat çalışma hakkı vardır; tek sunucu için bütün ay yeter.
- **Veritabanı:** Supabase ücretsiz planı 0,5 GB. Supabase ücretsiz projeyi bir hafta hiç kullanılmazsa
  duraklatır (panoların sürekli bağlantısı varken olmaz; uzun tatilde panelden **Restore** ile açılır). Görseller de veritabanında durduğu için duyuru görsellerini
  makul boyutta tutun (panel 10 MB'a kadar kabul eder; 1-2 MB yeterlidir).
- **Telefon bildirimleri:** Expo hesabı bağlanana kadar uzaktan bildirim gitmez (bkz. `mobile/README.md`).

## Kod güncellenince

`render.yaml` içinde `autoDeploy: true` olduğu için GitHub'a gönderilen her değişiklik birkaç dakika içinde
kendiliğinden yayına girer. Veritabanı değişiklikleri (migration) açılışta otomatik uygulanır; veriler korunur.

## Sunucu güncellemesinin durumu (platform yöneticisi)

Render her gönderimde yeni sürümü kendisi derleyip yayınlar. Bir yükleme başarısız olursa (derleme hatası, yeni
sürümün açılmaması) eski sürüm çalışmaya devam eder; bunu görmek için:

1. Render'da sağ üstten **Account Settings › API Keys › Create API Key** ile bir anahtar oluşturun.
2. Servisin **Environment** bölümüne `RENDER_API_KEY` adıyla yapıştırın ve kaydedin.

Platform yöneticisinin **Genel Bakış › Durum** kartında "Sunucu" satırı çıkar (Güncel / Güncelleniyor /
Güncellenemedi). Son yükleme başarısızsa **Yapılacaklar**'a düşer; "Güncelle" yeni bir yükleme başlatır ve aynı yerde
"Güncelleme devam ediyor" yazar. Anahtar Render hesabının tamamına erişir: yalnızca Render'ın kendi ayarına yazılır,
kimseyle paylaşılmaz.

## Okullara satmaya başlayınca

- Render'da **Starter** plana geçmek (aylık ~7 $) uykuyu kaldırır; Supabase'de veri büyüdükçe ücretli plana geçilir.
- Ya da kendi sunucunuz (VPS): depo kökündeki `docker-compose.yml` ile PostgreSQL + uygulama + otomatik
  HTTPS tek komutla kurulur (README › Sunucuya kurulum). Oracle Cloud'un "Always Free" sanal sunucusu da
  ücretsiz ve her zaman açıktır, ancak kayıtta kredi kartı doğrulaması ister.
- Kendi alan adınız (ör. `pano.sirketiniz.com`) Render'da **Settings › Custom Domains** ile eklenir.
