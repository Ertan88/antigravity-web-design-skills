# Okul Yayın: geliştirme kuralları

Bu belge projeye eklenen her özellikte ve her değişiklikte uyulacak kuralları toplar. Kaynaklar: OWASP ASVS ve
OWASP Top 10 (web ve API güvenliği), OWASP MASVS (mobil güvenlik), WCAG 2.2 AA (erişilebilirlik), Android ve Google Play
politikaları, KVKK (6698 sayılı Kanun) ve projenin şimdiye kadarki kararları (kök dizindeki `CLAUDE.md`). Belgenin
sonunda Kasım 2026 incelemesinde bulunan açıklar öncelik sırasıyla ve durumlarıyla listelenir.

Çalışma kuralları (fikri onaylamadan önce sorgulama, kodlamadan önce onay, A/B/C tasarım örnekleri) `CLAUDE.md`'de
kalır; burada tekrarlanmaz.

---

## 1. Güvenlik

### 1.1 Kimlik doğrulama ve oturum
- Şifreler yalnızca scrypt ile tuzlanarak saklanır (`apps/api/src/lib/crypto.ts`); düz metin, geri çevrilebilir
  şifreleme ya da hızlı özet (MD5, SHA) kullanılmaz.
- Yeni belirlenen her hesap şifresi en az 8 karakterdir, en az bir rakam taşır ve kolay tahmin edilmez; üst sınır 200
  karakterdir (uzun girdiyle hizmet dışı bırakma engellenir). Kural tek yerdedir (`packages/shared/src/password.ts`);
  panel, telefon ve sunucu aynısını kullanır. Sunucu kişinin adını, e-postasını ve okul adını da denetler
  (`checkPassword`, `checkUserPassword`). Büyük harf ya da işaret zorunlu tutulmaz. Şifre hiçbir dış hizmete
  gönderilmez. Kural girişte uygulanmaz: eski şifreler çalışır. Ekranlarda ortak `PasswordRules` bileşeni kullanılır.
- **Panel kilidi:** 30 dakika işlem yapılmazsa panel kilitlenir (`LockScreen`), sayfa kapanmaz ve yazılanlar korunur.
  Kilit sunucuda da işaretlenir (`sessions.locked_at`): şifre girilmeden erişim anahtarı, `/app` geçişi ve hesap geçişi
  verilmez (423). 45 dakikadır yenilenmeyen panel oturumu (kapatılan sekme, uyuyan bilgisayar) da kilitli sayılır.
  Telefon uygulaması ve `/app` kilitlenmez; `/app` kilitli panelin çerezini değiştirmez.
- Kullanıcı yoksa da şifre denetimi yapılmış gibi beklenir (`burnPasswordCheck`): yanıt süresinden e-postanın kayıtlı
  olup olmadığı anlaşılmaz. Hata mesajı "e-posta ya da şifre hatalı" biçiminde tektir.
- Erişim anahtarı (JWT) 15 dakika, yenileme anahtarı 30 gün geçerlidir. Yenileme anahtarı her kullanımda değişir
  (rotation) ve veritabanında yalnızca özeti (`sha256`) tutulur.
- Web'de yenileme anahtarı `HttpOnly`, `Secure`, `SameSite=Lax` çerezde, `/api/auth` yoluna sınırlı durur. Mobilde
  `expo-secure-store` (Android Keystore) içinde tutulur; `AsyncStorage` ya da düz dosya kullanılmaz.
- `JWT_SECRET` üretimde ortam değişkeninden gelir, en az 32 karakterdir; geliştirme değeriyle üretim açılmaz
  (`env.ts` denetler). Gizli anahtarlar depoya, koda ya da istemciye yazılmaz.
- Şifre değişince kullanıcının bütün cihazlardaki oturumları kapanır; çıkışta o cihazın yenileme anahtarı silinir.
  Yönetici bir hesabı kapatınca ya da şifresini sıfırlayınca o hesabın oturumları da silinir.
- **Hesap geçişi yalnızca platform yöneticisine açıktır** (rol ile, e-postaya bağlı değil). Webde platform hesabı
  kendi okul hesabını bir kez o hesabın e-posta ve şifresiyle bağlar (`account_links`); sonra kenar menüden tek
  dokunuşla geçer. Geçişle açılan okul oturumu geçişi yapan platform hesabını taşır (`sessions.via_user_id`),
  "Platform hesabına dön" yalnızca o oturumda görünür; okul hesabıyla doğrudan girişte görünmez. Doğrulama 12
  saatten eskiyse geçişte platform hesabının şifresi yeniden sorulur. Uç noktalar yalnızca panel çereziyle ve özel
  başlıkla (`x-okul-switch`) çalışır, hız sınırlıdır. Mobilde "Hesap değiştir" ve giriş ekranındaki kayıtlı hesaplar
  yalnızca açık hesap platform hesabıysa ya da telefonda platform hesabı kayıtlıysa görünür (`switchAllowed`).
  Okul hesabının şifresi değişince ya da sıfırlanınca bağlantı kalkar (`dropLinksTo`). Platform hesabı olmayan
  telefonda önceden kaydedilmiş diğer hesaplar açılışta silinir, sunucudaki oturumları kapatılır.
- **Bağlantı hatası oturum kapatmaz.** Mobilde oturum yalnızca sunucu yenileme anahtarını reddederse (401) kapanır;
  internet yoksa ya da sunucu geçici olarak yanıt vermiyorsa oturum ve kayıtlı hesapların anahtarları olduğu gibi kalır.
  Hesap geçişinde hedef oturum önce sorulur (`checkAccount`), sonra geçilir. Oturumu gerçekten kapanan hesapta giriş
  ekranı e-posta dolu açılır.
- **İki adımlı doğrulama** (doğrulayıcı uygulama, TOTP): platform yöneticisinde zorunlu (`PLATFORM_MFA=required`;
  açılana kadar yalnızca `/api/me` çalışır), diğer hesaplarda isteğe bağlı (Hesabım › Güvenlik). Şifre doğruysa giriş
  5 dakikalık kod anahtarı döner, oturum açılmaz. Anahtar `JWT_SECRET`'tan türetilen AES-GCM ile şifreli saklanır
  (`JWT_SECRET` değişirse doğrulayıcı kodları çalışmaz, yedek kodlar çalışır). Aynı kod iki kez kabul edilmez; kod
  denemeleri giriş kilidiyle kilitlenir. 10 yedek kod yalnızca özetiyle saklanır. "Bu cihazı 30 gün hatırla" kutusu boş
  gelir; web'de httpOnly çerez, mobilde şifreli depo. Şifre değişince, "diğer cihazlardan çık"ta ve doğrulama
  kapatılınca hatırlanan cihazlar unutulur. Kodlarını kaybeden okul kullanıcısının doğrulamasını platform yöneticisi
  kapatır (denetim kaydı ve kişiye e-posta). Hesap bağlarken okul hesabında doğrulama açıksa o hesabın kodu da istenir.
- **Oturumlarım:** açık oturumlar cihaz adıyla (tarayıcı bilgisinden) listelenir; konum ve IP tutulmaz. Tek tek ya da
  "diğer bütün cihazlardan çık" ile kapatılır.
- Hatalı giriş kilidi (5 hatada 5 dakika) veritabanında tutulur (`login_failures`, e-postanın özetiyle): sunucu yeniden
  başlayınca sıfırlanmaz.
- **Giriş kayıtları** (`login_events`, `lib/loginLog.ts`): başarılı ve başarısız şifre, doğrulama kodu ve hesap geçişi
  denemeleri tarih, sonuç ve cihaz türüyle 180 gün tutulur. IP adresi ve yazılan şifre tutulmaz; kayıtlı olmayan
  e-postanın yalnızca anahtarlı özeti yazılır. Hiçbir ekranda gösterilmez; platform yöneticisine de açılmaz.
- `users.last_seen_at` hesabın son kullanıldığı gündür (oturum yenilendikçe güncellenir). "Kullanılmayan hesap"
  kararı buna göre verilir; `last_login_at` yalnızca şifreyle girişte değişir, telefonda açık kalan oturumu göstermez.

### 1.2 Yetkilendirme ve okul ayrımı (çok kiracılı yapı)
- Her okul verisi `schoolId` ile süzülür. Okula ait her uç nokta `schoolGuard()` ile korunur ve sorgularda
  `eq(table.schoolId, req.ctx.schoolId)` koşulu bulunur. Kimliği (id) istemciden gelen kayıt, okul koşulu olmadan
  okunmaz ve değiştirilmez.
- Yetki rolden değil, verilen izinden (`can('...')`) okunur. Yeni bir işlem eklenince hangi iznin gerektiği yazılır ve
  testle denenir: yetkisiz kullanıcı 403 almalıdır.
- Arayüzde düğmeyi gizlemek güvenlik sayılmaz; aynı denetim sunucuda da yapılır.
- Destek erişimi (`isSupport`) kişisel verileri (öğrenci devamı, gözlem, rehberlik) göremez. Kişi ekleyemez, yetki
  değiştiremez, şifre sıfırlayamaz, yedek alamaz ve veri dışa aktaramaz; denetim `context.ts` içindeki `refuseSupport` ile
  eşleşen rotaya bakarak yapılır. Akıllı tahtaları yalnızca görür: açamaz, kilitleyemez, kapatamaz, ayarını değiştiremez. Dosya indiren yeni uç nokta `export` ile ya da `.xlsx`, `.pdf`, `.zip` ile biter.
- Yetki ve paket denetimleri adresin yazılışına değil, eşleşen rotaya (`req.routeOptions.url`) bakar.
- Bütün tahtaları kilitlemek idarenin ve o günün nöbetçi öğretmenlerinin işidir; tek tahtayı açmış olmak yetmez.
- Platform, var olan bir okul hesabının şifresini görmez ve değiştirmez; yalnızca kişinin e-postasına sıfırlama bağlantısı gönderir.
- İstemcinin adresi `x-forwarded-for` başlığından ancak güvenilen ara sunucu (`lib/clientIp.ts`) yazdıysa okunur.
- Sorun fotoğrafı `/uploads/` altından verilmez; yalnızca süreli, imzalı adresle açılır (`lib/issuePhoto.ts`).
- Yeni bir okul tablosu eklenince `lib/schoolTables.ts` içinde "yedekte ve dışa aktarımda var" ya da "nedeniyle yok" diye
  yazılır; yazılmazsa test kırmızı olur.
- Etkinlik geçmişini yalnızca okul müdürü temizler (basılı tutarak); temizleyen kişi ve zamanı kayıt olarak kalır.
- Sunucu tek kopya çalışacak biçimde yazılmıştır (canlı bağlantılar, istek sınırı ve zamanlanmış işler bellektedir).
  İkinci kopya açılmadan önce bunlar ortak bir yere (ör. Redis ya da PostgreSQL) taşınır.
- **Var olan hesap okula yalnızca kişinin kendi onayıyla eklenir** (`lib/joinRequest.ts`). Onay bağlantısı yalnızca kişinin
  e-postasına gider; isteyene, yanıta ya da ekrana yazılmaz. Üyelik açan her yeni yol bu denetimden geçer.
- Okul, yalnızca kendi açtığı (`users.opened_by_school_id`) ve başka okula bağlı olmayan hesabın şifresini belirler ya da
  davet bağlantısını görür (`schoolControls`). Diğer hesaplarda sıfırlama bağlantısı kişinin e-postasına gider.
- Platform yöneticisinin istediği müdür değişikliği 48 saat bekler (`lib/ownerChange.ts`): müdüre bildirim ve e-posta gider,
  müdür itiraz edebilir, eski müdürün hesabı silinmez. Davetini hiç açmamış müdür beklenmeden değişir.
- Toplu işlemlerde her öğenin okula ve kullanıcının kapsamına ait olduğu tek tek denetlenir.
- Roller: Okul müdürü, Müdür yardımcısı, Rehber öğretmen, Öğretmen, Editör (kadro dışı ya da içerik sorumlusu).
  Müdür yardımcısını yalnızca müdür atar. Diğer rolleri ve görevleri müdür, müdür yardımcısı ve "Rol ve görev verir"
  (`roles.assign`) yetkisi verilen kişi verir. Bu yetkiyle yalnızca kendisinde olan görevler verilir (rehber öğretmen
  rolü hariç); kendi yetkisi, müdür ve müdür yardımcıları değiştirilemez; bu yetki başkasına verilemez; hesap açılamaz,
  şifre sıfırlanamaz.
- Müdür ve müdür yardımcısı da öğretmendir: hesap, kadroda aynı adla tek kayıtlı öğretmenle kendiliğinden bağlanır
  (`lib/teacherLink.ts`); ders programı ve nöbetleri ayrıca işlem yapmadan görünür. Kişi kendi bağını kuramaz; ad
  eşleşmezse ya da aynı adda iki kayıt varsa yetkili bağlar. Yetkilinin kurduğu ya da kaldırdığı bağa dokunulmaz.

### 1.3 Girdi, çıktı ve dosyalar
- Bütün istek gövdeleri ve sorgu parametreleri `zod` şemasıyla doğrulanır (`parse(...)`). Şemalar
  `packages/shared` içindedir; istemci ve sunucu aynı şemayı kullanır.
- SQL yalnızca Drizzle sorgu kurucusuyla yazılır; ham SQL'de kullanıcı girdisi birleştirilmez.
- Yüklenen görseller uzantıya göre değil, dosyanın ilk baytlarına göre tanınır (`storage.ts`); yalnızca PNG, JPEG,
  GIF ve WebP kabul edilir, boyut sınırı 10 MB'dir. Yüklenen dosya adı sunucuda rastgele üretilir.
- Tahtaya giden, derse hazırlanan ve tahtadan gelen dosyaların içeriği uzantısıyla karşılaştırılır (`lib/fileContent.ts`):
  adı "odev.pdf" yapılmış bir program reddedilir. Belge içindeki makrolar ve virüsler denetlenmez.
- Kullanıcı metni HTML olarak basılmaz; React kaçışına güvenilir. `dangerouslySetInnerHTML` kullanılmaz.
- Excel ve PDF içe aktarmada satır ve dosya sınırı vardır; hatalı satır bütün aktarımı bozmaz, satır satır bildirilir.
- Hata yanıtları iç ayrıntı (yığın izi, SQL) içermez; kullanıcıya Türkçe, anlaşılır bir mesaj gider.

### 1.4 Kötüye kullanım ve hız sınırı
- Giriş, kayıt, davet, şifre ve eşleştirme uç noktalarında hız sınırı vardır (`config.rateLimit`). Yeni bir herkese
  açık uç nokta eklenince hız sınırı da eklenir.
- Okul ağlarında bütün öğretmenler aynı internet adresinden çıkar: sınırlar yalnızca IP'ye bağlanırsa sabah girişinde
  bütün okul engellenebilir (bkz. bulgular).
- Tek kullanımlık kodlar (eşleştirme, katılım, davet) kısa ömürlüdür ve kullanılınca silinir.

### 1.5 Pano (TV) cihazları
- Pano yalnızca eşleştirilmiş cihaz anahtarıyla veri alır; anahtarın özeti saklanır.
- Pano, eşleşmeyi yalnızca sunucunun açık `device_invalid` yanıtıyla askıya alır. Okul ağından ya da bir vekil
  sunucudan gelen 401 yanıtı bağlantı sorunu sayılır (eşleşme silinmez).
- Geçersiz kılınan anahtarın nedeni (yenilendi, silindi, 30 gün bağlanmadı) saklanır ve eşleştirme ekranında yazılır.
- Panoya kişisel veri (öğrenci adı, devamsızlık, telefon) gitmez.

### 1.6 Bağımlılıklar ve dağıtım
- Paket sürümleri tam sürümle sabitlenir; en az iki haftalık sürümler seçilir. Yeni paket eklemeden önce
  bakımının sürdüğü ve lisansının uygun olduğu kontrol edilir.
- **Açık bırakılmaz.** Her commit ve push öncesinde kök klasörde (`okul-pano/`) ve `okul-pano/mobile/` klasöründe
  `npm audit` çalıştırılır; ikisi de "found 0 vulnerabilities" demeden gönderim yapılmaz. Geliştirme araçlarındaki
  açıklar da bu kurala dahildir.
  - Doğrudan bağımlılık tam sürümle yükseltilir. Dolaylı bağımlılık kök `package.json`'daki `overrides` ile
    yükseltilir; ardından kilit dosyasında ilgili paketin kaydı silinip `npm install` ile yeniden çözülür ve
    `npm ls` ile eksik ya da geçersiz paket kalmadığı, temiz bir klasörde `npm ci` ile kurulumun çalıştığı doğrulanır.
  - Açığı kapatmak, "en az iki haftalık sürüm" kuralından önce gelir (kullanıcı kararı, 16 Kasım 2026). İki haftadan
    yeni bir sürüm kullanıldıysa bulgular tablosuna paket, sürüm ve tarih yazılır.
  - Açık yeni bir özellikle birlikte gelirse aynı işte kapatılır; ayrı bir işe bırakılmaz.
- **CI denetimi:** Docker iş akışı önce tip denetimini (sunucu, panel, pano, ortak paket, mobil), kod denetimini
  (`npm run lint`, ESLint; tek uyarı bile geçirmez) ve testleri çalıştırır; biri geçmezse imaj derlenmez ve
  yayımlanmaz. `npm audit` ayrı bir iş akışında (her gün ve paket değişikliğinde) çalışır; açık bulunca kırmızı olur
  ama imajı durdurmaz (kullanıcı kararı, 8 Aralık 2026). Bu, push öncesi yerel `npm audit` kuralının yerini tutmaz.
- **Kod denetimi:** TypeScript kullanılmayan değişkeni ve parametreyi hata sayar (`noUnusedLocals`,
  `noUnusedParameters`); bilerek kullanılmayan parametre `_` ile başlar. Push öncesi `npm run lint` temiz olmalıdır.
- Docker imajı yalnızca derlenmiş dosyaları içerir; geliştirme bağımlılıkları ve kaynak haritaları üretime girmez.
- Üretim veritabanına doğrudan erişilmez; veri değişikliği yalnızca uygulama ya da göç (migration) dosyasıyla yapılır.
  Göçler geri alınabilir ya da `IF NOT EXISTS` ile tekrar çalıştırılabilir yazılır.

---

## 2. KVKK ve kişisel veri

- **Üyeliği biten okulun verileri silinir** (deneme süresi dolunca ya da abonelik kapatılınca 30 gün sonra, ücretli
  paketin süresi dolunca 31 Ekim'de; `purgeDateFor`):
  `lib/schoolPurge.ts`. Süre müdüre e-posta gidince başlar, silmeden en az 7 gün önce hatırlatılır. Haber verilemeyen,
  onay bekleyen ya da üyeliği yeniden başlayan okul silinmez. Süre değişirse yasal sayfalar ve `DPA_VERSION` da değişir.
- **Ücretli paket**, çalışma takvimindeki son ders gününden sonraki ilk pazartesi biter (`lib/planEnd.ts`); son hafta
  idareye panel ve uygulama her açıldığında uyarı penceresi çıkar. Üyeliği biten okulda tahtalar kilitlenmez.
- Gerçek okul belgeleri, öğrenci ya da öğretmen adları, telefon numaraları depoya eklenmez. Testler, örnek veriler,
  ekran görüntüleri ve videolar yalnızca uydurma verilerle hazırlanır.
- En az veri ilkesi: bir özelliğin çalışması için gerekmeyen kişisel veri toplanmaz ve gösterilmez.
- Görme yetkisi daraltılır: öğretmen yalnızca kendi işletmesinin öğrencisini, kendi sınıfının gözlemini görür. Başka
  bir işletmedeki öğrencinin işletme adı gösterilmez ("başka işletmede" yazar).
- Saklama süreleri tanımlıdır (gözlem kayıtları, sorun fotoğrafları); süresi dolan veri her gün otomatik silinir.
  Yeni bir kişisel veri türü eklenince saklama süresi de belirlenir.
- Kişisel veri içeren her dışa aktarma (PDF, Excel) denetim kaydına (`audit`) yazılır.
- Kişisel veri günlüklere (log), hata bildirimlerine ve URL'lere yazılmaz. Bildirimde yalnızca gerekli en kısa bilgi
  bulunur.
- **En az veri:** öğrencinin doğum yılı saklanmaz; yalnızca gün ve ay (`toBirthDay`, sabit yıl `BIRTH_YEAR`). Excel'den
  ve e-Okul listesinden gelen tarih kaydedilmeden önce yılsız hâle getirilir.
- **Şifreli alanlar:** telefon numaraları (öğretmen, işletme, okul yetkilisi, başvuru, iletişim formu) veritabanında
  AES-256-GCM ile şifreli saklanır (`encryptedText`, anahtar `DATA_KEY` ya da `JWT_SECRET`). Yeni bir telefon ya da
  benzeri iletişim alanı eklenirse o da `encryptedText` olur. Şifreli kolonda SQL ile arama, sıralama ya da eşitlik
  yapılamaz; bu yüzden ad gibi aranan ve sıralanan alanlar şifrelenmez.
- **Telefon bildirimi adsızdır.** Telefona giden bildirim yurt dışındaki servislerden (Google FCM, Expo) geçer ve kilit
  ekranında görünür. Kişi adı (öğretmen, öğrenci, veli, başvuran), e-posta ve kullanıcının yazdığı serbest metin
  (açıklama, not, yanıt) telefona gitmez; yalnızca bildirim kutusunda (sunucumuzda) durur. `tell(..., { push: { body } })`
  ile adsız metin verilir (ör. kutuda "Ayşe Demir 23 Kasım için izin bildirdi", telefonda "Bir öğretmen 23 Kasım için
  izin bildirdi"). Yer, sınıf, ders, tarih ve pano/tahta adı yazılabilir.
- Aydınlatma metni ve gizlilik sayfası yeni veri türü eklenince güncellenir.
- Deneme kötüye kullanımı (`lib/trialGuard.ts`): kurum kodu, yetkili telefonu ve TV cihaz kimliği daha önce başka
  bir denemede kullanıldıysa kayıt engellenmez, platform onayına düşer (TV'de eşleştirme onaya kadar durur). Değerin
  kendisi değil, `JWT_SECRET` ile alınmış özeti (HMAC) saklanır; okul silinse de 2 yıl tutulur, sonra kendiliğinden
  silinir. `JWT_SECRET` değişirse eski özetler eşleşmez.
- **Platform ile okul tamamen ayrıdır.** Platform yöneticisi hesabı hiçbir okula üye olamaz (API her üyelik yolunda reddeder); okulda da çalışan kişi okul için ayrı e-postayla hesap kullanır, platform yöneticisi webde ve uygulamada iki hesabı arasında hızlı geçer (1.1, hesap geçişi). Kuraldan önce kalan üyelik "Platform hesabını ayır" ile ayrılır: mevcut hesap okul hesabı kalır, platform yetkisi yeni hesaba geçer; platform görünümünde
  yalnızca platformu kullananların platformla yazışması (destek talepleri, kayıt başvuruları, abonelikler) görünür.
  Hiçbir okulda (geliştiricinin kendi okulu dahil) yapılan işlem platform yöneticisine görünmez, bildirim olarak
  gitmez. Okul verisine yalnızca müdürün verdiği süreli destek erişimiyle, o süre içinde girilir.
- Kişi kendi talebini onaylamaz (ör. kendi izin bildirimi): onay başka bir yetkiliden gelir; onaylayacak başka kimse
  yoksa kayıt doğrudan geçerli olur. Okul müdürünün izni okulda onaylanmaz (üst makam il/ilçe MEM): yöneticilerin
  onayına düşmez, doğrudan geçerli olur; ders görevlendirmesi için o günün nöbetçi müdür yardımcısı bilgilendirilir.
- **Örnek veri, test ve açıklama satırlarındaki adlar uydurmadır.** Kullanıcının gönderdiği belgelerdeki (personel
  listesi, çizelge, ekran görüntüsü) öğretmen, idareci, öğrenci ve okul adları koda, teste, örnek veriye ve belgelere
  yazılmaz. Depoya eklenen Office dosyalarında yazan kişi ve kurum adı da (belge özellikleri) temizlenir.

---

## 3. Tasarım sistemi

### 3.1 Renk, tema ve katman
- Renkler yalnızca belirteçlerden gelir: web'de Tailwind belirteçleri (`apps/admin`), mobilde `colors` ve `tiles`
  (`mobile/src/theme.ts`). Bileşenin içine sabit renk yazılmaz. Acil durum kırmızısı gibi temadan bağımsız
  olması gereken renkler istisnadır ve adlandırılmış sabit olarak tanımlanır.
- Her ekran açık ve koyu temada kontrol edilir.
- Üst katmanlar (pencere, alt sayfa, onay penceresi, açılır menü, bildirim kutusu) arka plandan ve kartlardan belirgin
  ayrılır: mobilde `colors.elevated`, `colors.elevatedBorder`, `colors.scrim`; web'de `bg-elevated`, koyu temada ince
  açık çerçeve ve daha koyu karartma. Ayrıntı `CLAUDE.md` 4. maddede.
- Sil düğmeleri ortak bileşenle yapılır ve "yumuşak kırmızı"dır; dolu kırmızı yalnızca onay penceresindeki son adımdır.

### 3.2 Erişilebilirlik (WCAG 2.2 AA)
- Metin ile zemini arasındaki kontrast normal yazıda en az 4.5:1, 18 pt üstü ya da kalın büyük yazıda en az 3:1
  olur. Ölçüm: `colors.faint` açık temada 4.44 (sınırda), `colors.subtle` 2.3–2.5. Bu yüzden `colors.subtle` yalnızca
  süs, ayırıcı ve devre dışı öğe içindir; okunması gereken metinde kullanılmaz.
- Dokunulan her öğe en az 44×44 pt (Android'de 48×48 dp önerilir) alana sahiptir; küçük simgelerde `hitSlop` verilir.
- Her düğme ve simgede `accessibilityLabel` (web'de `aria-label`) bulunur; durum değiştiren öğelerde
  `accessibilityState` (seçili, açık, devre dışı) verilir.
- Bilgi yalnızca renkle verilmez: renkli rozetin yanında yazı ya da simge bulunur (ör. "2 D", "Kapalı").
- En küçük yazı boyutu: mobilde 11 pt, panoda 18 px (uzaktan okunur). Yazılar telefonun yazı büyütme ayarıyla
  büyüdüğünde taşmaz; sabit yükseklikli kutularda `numberOfLines` ya da `adjustsFontSizeToFit` kullanılır.
- Animasyonlar kısa ve amaca yöneliktir; telefonda "animasyonları azalt" açıksa ve panoda "Hafif" modda kapanır.

### 3.3 Düzen ve içerik
- Panonun genel düzeni (üst bar, yan sütunlar, kayan yazı) hiçbir özellikle bozulamaz (`CLAUDE.md` 4. madde).
- Pano ve mobil ana sayfada uzayan liste yerine sayfalama ya da sayı kullanılır; okul büyüdükçe kart boyu değişmez
  (ör. Panolar kartında yalnızca ilk kapalı pano ve "N pano daha kapalı").
- Boş, yükleniyor ve hata durumu her ekranda tasarlanır; boş durumda ne yapılacağı yazılır.
- Geri alınamayan işlemden önce ortak onay penceresi açılır; çok önemli işlemlerde basılı tutma istenir.
- Tek dokunuşla kayıt değiştiren düğmeler (uzat, görevlendir, sil) yanlışlıkla basılmaya karşı onay ya da geri alma
  sunar.
- Acil durum düğmesi yalnızca ana sayfanın başlığındadır; diğer sayfalarda yoktur.
- Boş listede ortaya "ekle" düğmesi konmaz; ekleme düğmesi sayfanın üstünde ya da listenin araç çubuğundadır.
- `admin` rolünün adı her yerde "Müdür yardımcısı"dır ("Yönetici" yazılmaz); dar yerde "Md. Yrd.".
- En küçük yazı panel ve mobilde 11, panoda 15 pikseldir; karşıtlık en az 4,5'tir.
- Mobilde ana sayfa dışındaki bütün sayfaların başlığı aynı açık petrol tonlu şeritte durur (sekme sayfası, alt
  sayfa ve Menü'den açılan sayfa aynı görünür). Şerit ortak `Screen` bileşenindedir; sayfalar kendi başlık rengini
  vermez. Ana sayfanın renkli karşılama alanı ve acil durum ekranı bunun dışındadır. Renkler `colors.band*`.
- **Web panelinin sol menüsü tek sütundur (tasarım A, açılır gruplar):** bölüme tıklayınca sayfaları altında açılır,
  aynı anda tek bölüm açık kalır. Bölüme tıklamak sayfayı değiştirmez; tek sayfalı bölüm (Akıllı Tahtalar) doğrudan
  açılır. Sayı rozeti kapalı bölümün satırında da görünür. Yeni sayfa var olan bir bölüme eklenir (`lib/nav.ts`); yeni ana bölüm açmadan önce sorulur. Platform
  yöneticisinin kendi menüsü kısa olduğu için tek listedir.
- Mobil Menü'de satırların altında açıklama yazılmaz; yalnızca sayı ya da durum gibi değişen bilgi (rozet) gösterilir.
  Hesabım ve Bildirimler menüde yer almaz: Bildirimler ana sayfadaki zil simgesinden, Hesabım menünün üstündeki ad
  kartından açılır.
  Güvenlik (şifre, iki adımlı doğrulama, açık oturumlar) Hesabım sayfasının içindedir. Bize yazın, sık sorulan sorular,
  yasal sayfalar ve Hakkında "Yardım ve destek" sayfasındadır; iletişim e-postası ve web adresi sunucunun ayarından gelir.
- Açma/kapama düğmeleri her yerde ortak bileşenle yapılır (mobil `Toggle`, web `Toggle`): açık yeşil, kapalı gri (kırmızı yalnızca hata ve silmede),
  top yumuşak kayar; dokununca hemen döner, kaydı beklemez.
- Şifre kutularında her zaman göster / gizle (göz) düğmesi bulunur (mobil `Field` kendiliğinden ekler).
- Düğme yazısı kısa ve tek satırdır ("Tümü okundu"); sığmayan uzun yazı kullanılmaz.
- Dar yerlerde (kart, rozet, başlık) ad ve ünvan kesilmez: ünvan kısaltılır ("Md. Yrd.", ortak `shortTitle`), ad
  soyad iki satıra bölünür ya da sığacak kadar küçülür.
- Okul adı türüyle birlikte yazılır (ör. "Atatürk Mesleki ve Teknik Anadolu Lisesi"); dar yerde tür kısaltılır
- Okul adının göründüğü her yerde (menü, hesap listesi, okul seçimi, ekran başlığı, bildirim, e-posta, davet metni,
  platform listeleri, sunucunun döndürdüğü `schoolName`) tür de yazılır: `schoolFullName(ad, schoolType)` ya da dar yerde
  `shortSchoolName`. Yalnızca `name` alanı tek başına gösterilmez.
  ("Atatürk MTAL").
- **Tarih ve saat seçimi ortak bileşenle yapılır**; yazı kutusuna tarih yazdırılmaz, tarayıcının kendi kutusu kullanılmaz.
  Tarih: takvim (web `DateInput`, telefon `DateField` / `DatePickSheet`). Saat: kadran (web `TimeInput`, telefon
  `TimeField`; önce saat, sonra dakika, üstte okulun ders başı saatleri). Web'de saat klavyeyle de yazılabilir.
- **Nöbet çizelgelerinin Excel şablonu dosyadan gelir** (`apps/api/assets/sheets`: `okul-nobet.xlsx`, `servis-nobet.xlsx`).
  Yazı tipi, renk, sütun, imza alanı ve alttaki açıklamalar değiştirilmez; kod yalnızca okul adını (türüyle), eğitim
  öğretim yılını, ayı ve satırları yazar. İki çizelge aynı ay kurallarını kullanır (`lib/sheetCalendar.ts`).

### 3.4 Türkçe
- Bütün metinler TDK yazımına uyar; devrik cümle kurulmaz (`CLAUDE.md` 4a). Tarihler "23 Kasım", saatler "13:55"
  biçimindedir; kullanıcıya ISO tarihi (2026-11-23) gösterilmez.
- Sayıya ek gerekiyorsa ek yerine cümle kurulur ("Teneffüs: 13:55"), çünkü "13:55'te / 15:30'da" gibi ekler
  okunuşa göre değişir ve kolay yanlış yazılır.
- Resmî formlarda ve belgelerde kişi adı MEB yazımıyla yazılır: ad ilk harfi büyük, soyadı tamamı büyük
  ("Ayşe YILMAZ"). Ad soyadın zaten yazdığı yerde ayrıca "Adı Soyadı" başlığı tekrarlanmaz.
- Resmî formlar dışında kişi adı her yerde **kadrodaki yazımla** görünür; ad kısaltılmaz, büyük-küçük harfi
  değiştirilmez (müdür ve müdür yardımcıları da kadrodadır). Elle ya da Excel'den yazılan ad (ör. nöbetçi müdür
  yardımcısı "DERYA GÜLER", "Md. Yrd. Derya Güler") kadroda tek kişiyle eşleşirse kadrodaki yazıma çevrilir
  (`lib/rosterNames.ts`). Kadroya bağlı hesabın adı kadrodaki yazımla eşitlenir; kadroda ad değişince hesap adı da
  değişir (`syncLinkedNames`). Doğum günü kartındaki "Ayşe Y." biçimi okulun KVKK tercihidir, istisnadır.
- Formlarda okul adı ve türü en üstte yazar; öğrenci "No · Sınıf" biçiminde gösterilir; uzun alan adı kısaltılır
  (ör. "Bilişim Tek.").

---

### 3.5 Yanlışlıkla yapılan işlemlere karşı koruma (üç seviye)

Silme, değiştirme ve geri dönüşü olmayan işlemler tek tıkla, fark edilmeden tamamlanmaz. Her tıklamada onay sorulmaz
(kişi okumadan "Evet"e basmaya alışır); koruma işin ağırlığına göredir. Web ve mobil aynı kuralı uygular.

| Seviye | İşler | Koruma |
|---|---|---|
| 1 · Küçük, geri alınabilir | Devam işareti, açma/kapama anahtarı, sıra değiştirme, bildirimi silme, servis görevinden çıkarma, Listemden çıkar | Tek tık + 8 saniye "Geri al" bildirimi; onay penceresi yok |
| 2 · Tek kayıt silme, önemli değişiklik | Duyuru, öğretmen, işletme, sınıf, tatil, branş ve görev silme; öğrenciyi işletmeden çıkarma; öğrenci "Okuldan ayrıldı"; oturum kapatma; acil durumu bitirme | Ortak onay penceresi (web `confirm`, mobil `confirm`): ne olacağı yazar, ilk odak Vazgeç'tedir, Enter ve Esc vazgeçer. Acil durumu bitirme mobildeki gibi basılı tutarak |
| 3 · Toplu ya da geri dönüşü olmayan | Bütün ders programını, bir sınıfın ya da öğretmenin programını silme; örnek veriyi silme; aboneliği kapatma | Onay penceresi + düğmeye 1,5 sn basılı tutma (`hold`, `HoldButton`) |
| 3+ · En ağır işler | Tüm öğretmenleri silme, öğrenci listesini temizleme, bütün ders programını silme, müdürlüğü devretme, hesap silme, okul silme, okul yedeğini geri yükleme | Seviye 3 + önce sayıyı ya da adı yazma (`typed`): silinecek sayı, yeni müdürün adı, e-posta ya da okulun kısa adı |

- Satır içinde ikinci tıkla silme ("Silinsin mi?" kutusu) kullanılmaz; ortak onay penceresi kullanılır.
- Basılı tutma düğmesi yazı yazılmadan açılmaz; istek başarısız olursa yeniden kullanılabilir.
- Yeni bir silme ya da toplu işlem eklenirken seviyesi belirlenir ve bu tabloya uygun koruma konur.

### 3.6 Sınıf adları

- Okulda en çok sınıfı olan programın öneki (çoğunlukla e-Okul'daki "AMP") yazılmaz: "AMP 11-B" → "11-B". Öbür
  programlar ayırt edilsin diye önekiyle kalır: "ATP 11-B". Ana program okulun sınıflarından çıkar; okula özel sabit
  yazılmaz. Web: `classLabel` (`apps/admin/src/lib/classLabel.ts`); mobil: `classLabel` (`mobile/src/day.ts`); sunucu ve
  pano: `classDisplayName` / `shortClassLabeler` (`packages/shared/src/grade.ts`).
- Sınıflar düzeye göre gruplanırken başlık "9. Sınıf", "10. Sınıf"; ana program dışındakiler "ATP 10. Sınıf"
  (`gradeLabel`).
- Tam ad (önekiyle) yalnızca **Ders programı** ve **Sınıflar** sayfalarında görünür. Yeni eklenen her ekran, liste,
  bildirim ve belge bu kurala uyar.

### 3.7 Tasarım belirteçleri (yazı boyutu ve renk)

- **Telefon yazı boyutu** 7 basamaklı ölçekten gelir (`font`, `mobile/src/theme.ts`): `xs` 11, `sm` 12,5, `md` 13,5,
  `base` 15, `lg` 17, `xl` 20, `xxl` 28. Ekranlarda `fontSize: font.md`, `<T size={font.sm}>` yazılır. 11 altı (takvim
  hücresi, küçük önizleme) ve 22 üstü (büyük başlık ve sayı) ölçeğin dışındadır. ESLint 11–21 arası sabit boyutu engeller.
- **Telefon rengi** `colors` ve `tiles` üzerinden gelir. Açık zeminli pastel ya da koyu yazı rengi sabit yazılmaz; sabit
  renk yalnızca temaya göre değişmeyen bir zeminin (ör. petrol başlık, acil kırmızısı) üstünde kullanılır.
- **Panel rengi** `apps/admin/src/index.css` içindeki adlarla yazılır (`bg-tile-sun`, `dark:bg-night-amber`,
  `text-petrol`); `bg-[#...]` yazılmaz. Yeni bir renk gerekiyorsa önce oraya adıyla eklenir.
- **Panel küçük yazı boyutu:** `text-3xs` (10 px), `text-2xs` (11 px), `text-xs-plus` (13 px). `text-[11px]` gibi
  yazımları ESLint engeller.

### 3.8 İşlem sonucu yalnızca gerçekte olanı söyler

Bir işlemin sonucu (bildirim kutusu, kart, düğme yazısı, sayı) gerçekte olandan fazlasını söylemez. Özellikle uzaktaki bir
cihaza (akıllı tahta, pano, telefon bildirimi) giden işlemlerde sonuç üç durumdan biridir:

| Durum | Ne zaman | Örnek |
|---|---|---|
| **Yapıldı** (yeşil) | Cihaz işlemi yaptığını kendisi bildirdi | "Tahta açıldı" |
| **Bekliyor** (sarı) | Komut gitti ama cihaz doğrulamadı ya da cihaz bağlanınca yapılacak | "Tahta bağlı değil; bağlanınca kilitlenir" |
| **Yapılamadı** (kırmızı ya da sarı) | Neden ve ne yapılacağı yazılır | "Tahta kapalı ya da internete bağlı değil; uzaktan açılamaz" |

- **Sunucu** yanıtta ayrımı açıkça verir (`delivered`: komut cihaza gitti, `confirmed`: cihaz kendisi bildirdi,
  `offline`). İstemci bu alanlara bakmadan "yapıldı" yazmaz; yalnızca `ok: true`ya bakılmaz.
- **Durum kaydı:** Cihaza ulaşmayan bir işlem veritabanına "yapıldı" diye yazılmaz (ör. bağlı olmayan tahta uzaktan
  "açık" kaydedilmez). İnternetsiz kod gibi cihazın sonradan uygulayacağı yollar ayrıca ve açıkça istenir.
- **Ekrandaki durum** sunucunun kendi kaydından değil, cihazın son bildirdiğinden gösterilir. İkisi çelişirse
  ("açık" kaydı var ama tahta açıldığını bildirmedi) bu yazılır.
- **Doğrulama beklenirken** düğme "Açılıyor…", "Kilitleniyor…" olur ve ikinci kez basılmaz. Akıllı tahta kilit durumu
  değişince en geç 5 saniyede bildirir; sunucu en çok 10 saniye bekler, sonra "komut gitti ama tahta yanıt vermedi" yazılır.
- **Toplu işlemlerde** sayılar ayrılır: "8 tahtaya kilitleme komutu gitti. 4 tahta bağlı değil; bağlanınca kilitlenir."
  Bağlı olmayanlar "kilitlendi" sayısına katılmaz.
- **"Gönderildi"** gönderenin yaptığını söyler, alıcının aldığını söylemez. Gerekirse ikisi ayrı yazılır: "İçerik
  tahtaya gönderildi; tahta alınca Gelen kutusunda görünür."
- **Deneme ve kurulum adımları** (aç-kilitle denemesi gibi) yalnızca cihazın doğrulamasıyla "tamam" sayılır.
- Yeni bir uzaktan işlem eklenirken ya da var olan değiştirilirken bu tablo üzerinden geçilir: üç durumun her biri için
  yazı hazırlanır, testte bağlı olmayan cihaz ve yanıt vermeyen cihaz da denenir.

## 4. Mobil uygulama (Android)

### 4.1 İzinler ve Google Play politikaları
- Her izin yalnızca gerektiği anda ve nedeni anlatılarak istenir (kamera: QR okutma; bildirim: hatırlatmalar). İzin
  verilmezse uygulama çalışmaya devam eder, ilgili özellik kapalı kalır.
- `POST_NOTIFICATIONS` (Android 13+) çalışma anında istenir.
- Tam zamanlı alarm: Google Play `USE_EXACT_ALARM` iznini yalnızca alarm ve takvim uygulamalarına verir. Play'e
  çıkılacaksa bu izin kaldırılır, yalnızca `SCHEDULE_EXACT_ALARM` (kullanıcı onayıyla) kalır.
- Uygulama düz HTTP trafiğine izin vermez; yalnızca HTTPS kullanılır (bkz. bulgular).
- `USE_BIOMETRIC` (ve eski Android için `USE_FINGERPRINT`) yalnızca tahtayı kendi dersinde parmak iziyle açmak için
  vardır (1.43.0). Parmak izi verisi telefondan çıkmaz; uygulama yalnızca "doğrulandı / doğrulanmadı" sonucunu alır.
- Yedekleme: oturum anahtarı SecureStore'da olduğundan Android yedeğine düşmez; yeni hassas veri de SecureStore'a
  yazılır.

### 4.2 Bildirimler
- Bildirim kanalı `okul-yayin` (özel ses). Android'de kanalın sesi sonradan değişmez; ses değişecekse yeni kimlikli
  kanal açılır.
- Uygulama açıkken yeni bildirim üstten iner: sıradan bildirim kendiliğinden kalkar, iş isteyen kart kapatılana dek
  kalır, acil durum bandı kendiliğinden kalkmaz. Birden çok bildirim tek kutuda toplanır.
- Sunucudan telefona bildirim için Firebase (FCM) kurulumu gerekir; kurulu olmadan "telefona gider" denmez.
- Hatırlatmalar telefonda yerel kurulur ve internetsiz çalışır; sunucu aynı hatırlatmayı ikinci kez göndermez.

### 4.3 Sürüm ve dağıtım
- Mobil değişiklikten sonra `mobile/app.json` içindeki `version` ve `versionCode` artırılır; commit, push, APK
  derlemesi beklenir ve indirme bağlantısı paylaşılır (`CLAUDE.md` 6. madde).
- APK imzalama anahtarı depoda düz metin durmaz; CI sırlarından gelir.
- Mobil web sürümü (`/app`) aynı kodla çalışır; telefona özgü özellikler (`Platform.OS === 'web'`) web'de düzgün
  kapanır ve nedeni yazılır.

### 4.4 Performans ve dayanıklılık
- Ekran açılırken önce saklanan veri gösterilir, güncel veri arkada gelir.
- Sık yenilenen sorgular (bildirim kutusu, kontrol merkezi) uygulama arka plandayken durur.
- Yüzlerce satıra çıkabilen liste (ör. staj öğrencileri, işletmeler) `Screen`in `list` özelliğiyle FlatList olarak
  çizilir; listenin üstündeki arama ve süzgeçler `children`, satırlar `list.render` olur. Tek kart görünüşündeki
  satırlarda `groupedRowStyle` kullanılır. Kısa listeler (bir sınıf, bir günün dersleri) düz kalır.

---

## 5. Pano ve TV performansı
Zayıf TV işlemcilerinde edinilen dersler:
- Sürekli animasyonlarda yalnızca `transform` ve `opacity` değiştirilir; genişlik, yükseklik, `left`, `top` gibi
  yerleşimi değiştiren özellikler canlandırılmaz (`transition: all` kullanılmaz).
- Kartlar ve alt bant `contain: layout paint` ile kendi alanına hapsedilir; bir kartın değişimi bütün panoyu yeniden
  hesaplatmaz.
- Kayan yazı öğe öğe akar; binlerce piksellik tek uzun şerit oluşturulmaz.
- `backdrop-filter`, kayan maske (`mask-image`) ve büyük alanlı bulanıklık kullanılmaz.
- TV'de kart sayfaları efektsiz değişir; "Hafif" modda süs animasyonları kapanır.
- Saniyede bir yenilenen öğe (saat) yalnızca kendini yeniden çizdirir; her saniye ölçüm (layout okuma) yapılmaz.
- Veritabanı gece boşta kalır: 23.00–05.00 arasında dakikalık işler 15 dakikada bir çalışır, açık pano bağlantısı
  son görülmeyi 10 dakikada bir yazar (`lib/quietHours.ts`). Yeni bir dakikalık iş eklenirse aynı kural uygulanır.
- `/api/health` veritabanını da sınar (`select 1`, 3 sn); veritabanı yanıt vermezse 503 döner. Uyanık tutma işi ve
  barındırma sağlık denetimi böylece veritabanı sorununu da görür.
- **Hata sınırı:** Panoda hata kartı gösterilmez. Bozulan slayt kendi süresince, bozulan kart, üst bar ya da kayan yazı
  kendi alanında boş kalır; düzen kaymaz (`display/src/components/Safe.tsx`). Panonun tamamı çökerse 15 saniye sonra
  kendiliğinden yeniden yüklenir. Yeni bölüm eklenirse `Safe` ile sarılır.
- Panelde bozulan sayfa yalnızca kendi alanında "Bu sayfa açılamadı" kartı gösterir; menü ve üst bar yerinde kalır.
  Yeni sürümden sonra açık kalan sekme eski sayfa dosyasını bulamazsa panel bir kez kendiliğinden yenilenir
  (`admin/src/components/ErrorBoundary.tsx`).

---

## 6. Ürün kuralları
- Hiçbir okula özel sabit (il, ilçe, okul adı, MEM, belirli bir günün durumu) koda yazılmaz; her şey ayardan ya da
  veriden gelir.
- Okul türleri ve uç durumlar her özellikte düşünülür: ikili öğretim, sınıfa özel zil, yarım gün ve tatil, hafta sonu
  kursu (DYK), Mesleki Eğitim Merkezi, birden çok bina, izinli öğretmen.
- Varsayılanlar çoğu okula uyar; seyrek ihtiyaçlar gizlenir ama kaldırılmaz (ör. hafta sonu günleri, "Yalnızca bazı
  sınıflar").

- MEB takviminde derslerin başladığı günden önceki (1 Eylül'den itibaren) ve ders yılının bitişinden yaz tatiline
  kadarki günler `LESSON_FREE` ("Mesleki Çalışma Dönemi") olarak tatil listesine girer: zil, nöbet, ders
  görevlendirme, servis nöbeti, staj ve pano bildirimleri bu günleri tatil sayar. Tatil listelerinde gösterilmez;
  öğretmen izinlerinde iş günüdür. Ekranlarda "Bugün tatil" değil "Bugün ders yok" yazar; pano ortada "Dersler …
  başlıyor" / "Ders yılı sona erdi" gösterir. Tarihe bağlı yeni her özellik bu listeyi (`holidaysInRange`) kullanır.
- Nöbet çizelgesi Excel'i ders dönemi dışındaki tarihleri yazmaz; dönem içi tam gün tatil tarihiyle ve adıyla yazılır.
- Servis (taşımalı) nöbeti: izin geçerli olunca öğretmen izin günlerindeki servis nöbetlerinden çıkarılır, görevlisiz
  kalan gün için nöbet sorumlularına bildirim gider; izinli öğretmen o güne yazılamaz, otomatik dağıtım izinliyi
  atlar. Gelemeyen görevli çizelgede kutunun sağındaki kırmızı × ile çıkarılır ("Geri al" bildirimi çıkar). Nöbet sayıları yalnızca Nöbet dengesi
  (istatistik) bölümünde görünür; çizelgedeki seçim listesinde ad yanında sayı yazılmaz.
- **Paketler (Temel / Profesyonel):** Pakete bağlı özellikler `packages/shared/src/features.ts` dosyasındadır
  (`boards` akıllı tahta kilidi, `internship` mesleki eğitim, `conduct` öğrenci işlemleri, `backup` okul yedeği).
  Ücretsiz denemede okul yedeği dışında hepsi açıktır; Temel'de hepsi kapalıdır. Platform yöneticisi bir özelliği tek
  bir okula açıp kapatabilir (`featureOverrides`). Pakete bağlı yeni bir sayfa eklenince:
  - sunucuda yolu `FEATURE_ROUTES` ile korunur (`schoolGuard` 403 `feature_locked` döner),
  - panelde menü öğesine `feature` verilir, sayfa kilitliyse yerine `LockedFeature` kartı açılır,
  - mobilde ekran `withFeature(...)` ile sarılır, menü satırına `feature` verilir.
  Paket düşünce kayıtlar silinmez (saklama süreleri işlemeye devam eder), yalnızca sayfalar kilitlenir. Tahta kilidi
  düşünce tahtalar kilitlemeyi bırakır (`lockOff`), paket dönünce kilit kendiliğinden başlar.
- **Yasal metinler ve SSS:** Yasal sayfalar `apps/api/src/site/pages.ts` içindedir (KVKK, Gizlilik, Kullanım
  Koşulları, Veri İşleme Sözleşmesi). Hizmeti sunanın adı ve e-postası Render'daki `SELLER_NAME` ve `CONTACT_EMAIL`
  değerlerinden gelir; kişisel bilgi koda ya da depoya yazılmaz. Şu an satış yoktur; mesafeli satış ve ön
  bilgilendirme sayfaları satış başlayınca satıcı bilgileriyle birlikte geri eklenir. Yeni bir hizmet sağlayıcı
  (alt işleyen) eklenince `processors()` listesi güncellenir ve `DPA_VERSION` artırılır; okul müdürlerine onay
  şeridi kendiliğinden çıkar. Sık sorulan sorular tek kaynaktadır (`packages/shared/src/faq.ts`); site, mobil ve
  panelin Yardım sayfası oradan okur (panelde yol tarifi farklıysa `web` cevabı). Metinler hukukçu kontrolünden geçene
  kadar "taslak" bandı kalır. Yurt dışındaki sağlayıcılarla standart sözleşme ve Kurul bildirimi adımları
  `docs/yurt-disi-aktarim.md` belgesindedir; sağlayıcı eklemeden önce bu adımlar tamamlanır.
- **Hesabı silme:** Her kullanıcı kendi hesabını Hesabım › Güvenlik'te şifresiyle ve basılı tutarak siler (panel ve
  telefon); adımlar `/hesap-sil` sayfasındadır (Google Play bu bağlantıyı ister). Yalnızca giriş hesabı ve ona bağlı
  kişisel kayıtlar silinir; öğretmen kaydı, ders programı, nöbet ve duyurular okulda kalır. Müdür önce müdürlüğü
  devreder; platform yöneticisi hesabı buradan silinmez. Kullanıcıya bağlı yeni bir tablo eklenince yabancı anahtar
  kişisel veriyse `cascade`, okul kaydıysa `set null` olur.

---

## 7. Test ve teslim
- Her API değişikliğinde ilgili test yazılır ya da güncellenir; yetki denemesi (403) ve okul ayrımı denenir.
- Teslimden önce: `tsc` (api, admin, display, mobile), API ve shared testleri temiz geçer.
- Arayüz değişikliği mobil web ya da panelde, uydurma veriyle, açık ve koyu temada ekran görüntüsüyle kontrol edilir.
- Gerçek cihazda (telefon, TV) denenmeyen davranış "denendi" diye bildirilmez; neyin denendiği açıkça yazılır.
- **Tarayıcı testleri** (`e2e/smoke.mjs`): her gönderimde Docker iş akışında, örnek okulla (uydurma veri) çalışır:
  müdür girişi ve panel sayfaları, Güvenlik ve oturumlar, platform hesabında zorunlu iki adımlı doğrulama, kodla giriş
  ve cihazı hatırla, hesap bağlama ve geçiş, pano, uygulamanın web sürümü. Yeni temel akış eklenince buraya da eklenir.
  Yerelde: `BASE_URL=http://localhost:3000 node e2e/smoke.mjs` (temiz örnek veritabanıyla).
- **Yedek sınaması:** Docker iş akışı kurulum betiğiyle örnek okulu kurar, yedek alır, yedeği ayrı bir veritabanına
  açıp bütün tabloların satır sayılarını kaynakla karşılaştırır ve `geri-yukle.sh` ile silinen veriyi geri getirir.
  Haftalık zamanlama ana dalda çalışır. Gerçek okul verisi GitHub'a gönderilmez (KVKK, yurt dışına aktarım); canlı
  verinin yedeği GitHub'a konmaz.
- **Canlı verinin günlük yedeği** (`lib/platformBackup.ts`): her gece 03.00'ten sonra şifrelenip S3 uyumlu depoya
  gönderilir. `BACKUP_*` ayarları girilene kadar **kapalıdır**; kurulum ve geri yükleme: `veritabani-yedegi.md`.

---

## 8. Kasım 2026 incelemesinde bulunanlar

| # | Öncelik | Konu | Durum ve öneri |
|---|---|---|---|
| 1 | Yüksek | Mobil uygulama düz HTTP'ye izin veriyordu (`usesCleartextTraffic`) | **Düzeltildi (1.20.53):** ayar kaldırıldı, uygulama yalnızca HTTPS kullanır. |
| 2 | Orta | Giriş hız sınırı yalnızca IP başınaydı | **Düzeltildi:** adres + e-posta başına 10/dk, adres başına 120/dk; bir hesaba art arda 5 hatalı girişte 5 dakika bekleme. |
| 3 | Orta | Panel ve pano sayfalarında İçerik Güvenlik Politikası (CSP) yoktu | **Düzeltildi:** HTML sayfalarına CSP başlığı eklendi (yalnızca kendi betiklerimiz ve YouTube). |
| 4 | Orta | Bağımlılık açıkları | **Kapatıldı (16 Kasım 2026), iki projede de `npm audit` 0.** Kök: `@fastify/static` 10.1.8 (glob 14.0.3, minimatch 11.0.4 `overrides` ile), drizzle-kit içindeki esbuild 0.25.12. Mobil: `npm audit fix` ile @expo/cli 58.1.20, node-forge 1.4.3 ve diğerleri; `@expo/fingerprint` için minimatch 11.0.8 (`overrides`). İki haftadan yeni olup kullanıcı kararıyla alınanlar: @expo/cli 58.1.20 (11 Kasım), minimatch 11.0.8 (11 Kasım), node-forge 1.4.3 (4 Kasım). Otomatik tarama (Dependabot) depo ayarı gerektirir, kullanıcı onayıyla açılır. |
| 5 | Orta | Play Store'a çıkışta `USE_EXACT_ALARM` reddedilir | Şimdilik APK GitHub'dan dağıtıldığı için sorun yok. Play'e çıkmadan önce kaldırılmalı. |
| 6 | Düşük–orta | Soluk gri metin kontrastı AA altındaydı | **Düzeltildi.** Mobilde `colors.faint` açık temada `#6f6863` (5.07:1); `colors.subtle` metinlerden çıkarıldı. Panelde `slate-400` açık temada `#77706a` (beyazda 4.87:1), `slate-500` `#635c56` (6.57:1); koyu temada `slate-400` `#9d968e` (yüzeyde 5.08:1). Yer tutucu ve simgelerdeki `slate-300` kullanımları `slate-400`'e alındı. |
| 7 | İşlevsel | Sunucudan telefona bildirim gelmiyor (Firebase kurulu değil) | **Kapatıldı (17 Kasım 2026).** Bildirimler doğrudan Firebase (FCM v1) ile gidiyor; anahtar Render ortam değişkeninde, `google-services.json` GitHub Secrets'ta. |
| 8 | Düşük | Yöneticiler için iki adımlı doğrulama yok | **Kapatıldı (18 Kasım 2026):** doğrulayıcı uygulama (TOTP), yedek kodlar, 30 gün cihazı hatırla; platform yöneticisinde zorunlu, diğer hesaplarda isteğe bağlı (1.1). |
| 9 | Orta | TV uygulamasının köprüsü (`OkulYayinTV.setConfig`) sayfadaki gömülü çerçevelere de açıktı: bir YouTube çerçevesi gizli ayarlar şifresini değiştirebilirdi | **Düzeltildi (TV 1.4.2):** köprü yalnızca pano ana sayfasına verilen rastgele anahtarla çağrı kabul eder; WebView'de dosya ve içerik erişimi kapatıldı. |
| 10 | Orta | TV uygulaması düz http bağlantısına izin veriyordu | **Düzeltildi (TV 1.4.2):** `cleartextTrafficPermitted="false"`; gizli ayarlarda `http://` adresi reddedilir. Sunucular HTTPS kullanır (Render ve kurulum betiğindeki Caddy). |
| 11 | Yüksek | TV ve telefon APK'ları herkesin bildiği geliştirme anahtarıyla imzalanıyordu | **Kapatıldı (17 Kasım 2026).** Kalıcı anahtar "İmza anahtarı oluştur" iş akışıyla oluşturuldu (RSA 4096, PKCS12); 8 gizli değer GitHub Secrets'ta, yedek kullanıcıda. Telefon ve TV APK'ları bu anahtarla imzalanıyor. Anahtar kaybolursa uygulamalar güncellenemez; iş akışı var olan anahtarın üzerine yazmaz. |
| 12 | Bilgi | TV uygulaması kullanıcı sertifikalarına güvenir | Bilinçli tercih: okul ağlarının (MEB FATİH ve özel okul güvenlik duvarları) denetim sertifikası için gerekli. Sertifika yüklemek TV'ye fiziksel erişim ve ayarlar gerektirir. |
| 13 | Yüksek (yalnızca geliştirme araçları) | `picomatch` ReDoS (GHSA-fc5q-39xc-vjpf, 17 Kasım 2026) | **Kapatıldı (18 Kasım 2026).** Uyarı güncellendi; kökte ve mobilde `npm audit` yeniden 0 açık gösteriyor (kurulu sürüm 4.0.7, paket değişikliği gerekmedi). |
| 14 | Düşük–orta | `minimatch` önbellek anahtarı (GHSA-3924-r96c-gp9w) ve `glob` ≤14.0.5 (`ignore` atlanması, GHSA-c6wh-w8c3-cv3g) | **Kapatıldı (7 Aralık 2026), iki projede de `npm audit` 0.** Kök `overrides`: `@fastify/static`, `archiver-utils` ve `rimraf` altındaki glob 14.0.6, minimatch 11.0.10. Eski paketler (archiver-utils, rimraf 2) glob 14'ün `sync` ve `hasMagic` işlevleriyle çalışır; ZIP yedeği ve Excel testleri geçti. Mobil: `@expo/fingerprint` için minimatch 11.0.10. İki haftadan yeni olup kural gereği alınan: minimatch 11.0.10 (30 Kasım). |
| 15 | Orta | `css-what` ≤8.0.0 (GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff); mobilde react-native-svg › css-select altında | **Kapatıldı (10 Aralık 2026), iki projede de `npm audit` 0.** Mobil `overrides`: css-what 8.1.0 (css-select 5.2.2 ile aynı `parse` arayüzü; tip denetimi, web derlemesi ve temiz klasörde `npm ci` geçti). İki haftadan yeni olup kural gereği alınan: css-what 8.1.0 (2 Aralık). |
| 16 | Yüksek | `plist` 5.0.1 öncesi (GHSA-rwwr-mcmf-whxp, denetimsiz özyineleme); mobilde Expo'nun iOS proje aracı (xcode › simple-plist) altında, uygulamaya girmez | **Kapatıldı (22 Aralık 2026), iki projede de `npm audit` 0.** Mobil `overrides`: simple-plist altında plist 5.0.1 (6 Kasım). Temiz `npm ci`, Android hazırlığı ve web derlemesi geçti. |

İyi durumda olanlar: scrypt ile şifre saklama, dönen yenileme anahtarı, SecureStore, `zod` doğrulaması, okul ayrımı
denetimleri, yüklemelerde içerik türü denetimi, gizli anahtarın üretimde zorunlu tutulması, KVKK saklama süresi
görevleri, denetim kaydı ve pano cihaz anahtarının yalnızca özetinin saklanması.
