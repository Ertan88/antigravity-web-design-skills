import type { Feature, Permission, SchoolSettings } from '@okulpano/shared';
import type { SettingsTab } from '../components/SettingsLink.tsx';
import { useAuth } from './auth.tsx';
import {
  AlertTriangle,
  Lifebuoy2,
  HelpCircle,
  BellRing,
  Cake,
  CalendarClock,
  CalendarRange,
  CalendarDays,
  ClipboardCheck,
  Gauge,
  Building2,
  CalendarCheck2,
  Printer,
  HeartHandshake,
  ListChecks,
  Star,
  GraduationCap,
  History,
  Library,
  LayoutDashboard,
  LayoutList,
  Megaphone,
  MonitorSmartphone,
  Presentation,
  Settings,
  ShieldCheck,
  TextCursorInput,
  Type,
  Trophy,
  UserCog,
  UserMinus,
  Users,
  type LucideIcon,
} from '../components/icons.tsx';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Menüde görünmesi için gereken yetki (yoksa tüm üyeler görür) */
  permission?: Permission;
  /** Menüde sayı rozeti (ör. atanmamış boşluk sayısı); Layout hesaplar */
  badge?: 'coverOpen' | 'boardFaults';
  /** Menü aramasında adın yanında aranan sözcükler */
  keywords?: string;
  /** Sayfanın kendi bölümleri: menüde öğenin altında açılır; adres "sayfa?anahtar=bölüm" (ilk bölüm varsayılan) */
  sub?: { param: string; items: { key: string; label: string; keywords: string; when?: NavItem['when'] }[] };
  /** Menüde satırı yok; başlık ve üst çubuk için adı durur */
  hidden?: boolean;
  /** Bu adreste de seçili görünür (menüde satırı olmayan bağlı sayfa) */
  also?: string;
  /** Bölümde tek satır kaldıysa gösterilecek ad (ör. paket kilitliyken "Akıllı Tahtalar") */
  soloLabel?: string;
  /** Paket özelliği: okulun paketinde yoksa menüde kilitli görünür, sayfa yerine tanıtım kartı açılır */
  feature?: Feature;
  /** Özellik kilitliyken kimin göreceği (yoksa `when` geçerli); veri sunucudan gelmediği için ayrı kural */
  lockedWhen?: (settings: SchoolSettings | undefined, who: { can: (p: Permission) => boolean }) => boolean;
  /** Okul ayarına bağlı modüller (ör. taşımalı eğitim yalnızca açıksa görünür) */
  when?: (
    settings: SchoolSettings | undefined,
    who: { userId: string | null; teacherId: string | null; role: string | null; internship: InternshipAccess | null; can: (p: Permission) => boolean },
  ) => boolean;
}

/** Menünün alt bölgesinin adı (menüde ve sayfa üst başlığında) */
export const ADMIN_ZONE = 'Yönetim ve Ayarlar';

/** Genel Ayarlar'ın bölümleri: `/ayarlar?sekme=` */
export const SETTINGS_SECTIONS: { key: SettingsTab; label: string; hint: string; keywords: string; when?: NavItem['when'] }[] = [
  { key: 'okul', label: 'Okul', hint: 'Ad, logo, konum ve KVKK', keywords: 'okul adı türü kurum kodu logo il ilçe konum hava durumu kvkk aydınlatma örnek veri yedek' },
  { key: 'gorev', label: 'Görev Dağılımı', hint: 'Göreve göre önerilen hesap rolü', keywords: 'bildirim onay izin nöbet sorun sorumlu rol görev eşleştirme görevlendirme akıllı tahta sorumlusu arıza' },
  { key: 'moduller', label: 'Modüller', hint: 'Duyuru onayı, mesleki eğitim ve taşımalı eğitim', keywords: 'modül duyuru onayı mesleki eğitim işletme staj taşımalı eğitim servis' },
  { key: 'takvim', label: 'Takvim ve Zil', hint: 'MEB takvimi, arife ve öğle arası', keywords: 'meb tatil arife yarım gün son zil öğle arası teneffüs' },
  { key: 'ogrenci', label: 'Öğrenci İşlemleri', hint: 'Saklama süresi ve rehberlik uyarısı', keywords: 'gözlem saklama süresi kvkk rehberlik uyarı eksi öğrenci takibi' },
  { key: 'mesleki', label: 'Mesleki Eğitim', hint: 'Koordinatör, staj ve alanlar', keywords: 'staj koordinatör müdür yardımcısı program adı teknik atp alan meslek öğretmeni branş' },
  { key: 'pano', label: 'Pano ve Yayın', hint: 'Özel günler ve kayan yazı', keywords: 'özel gün mesaj rss günün sözü hava uyarısı bugün tarihte' },
  { key: 'destek', label: 'Destek', hint: 'Okul Yayın ekibine süreli erişim', keywords: 'erişim platform yardım' },
];
for (const s of SETTINGS_SECTIONS) if (s.key !== 'mesleki') s.when = (_s, who) => who.can('settings.manage');

/** Akıllı tahta ayarlarının bölümleri: `/akilli-tahtalar/ayarlar?bolum=` */
export type BoardSettingsTab = 'acma' | 'kilit-ekrani' | 'ses' | 'guvenlik' | 'ariza' | 'kurulum' | 'guncelleme';
export const BOARD_SETTINGS_SECTIONS: { key: BoardSettingsTab; label: string; hint: string; keywords: string }[] = [
  { key: 'acma', label: 'Açma ve Kilit', hint: 'Kim açar, parmak izi ve ders sonrası', keywords: 'kim açar parmak izi karekod ders sonrası' },
  { key: 'kilit-ekrani', label: 'Kilit Ekranı', hint: 'Arka plan ve pano bilgileri', keywords: 'arka plan tema pano bilgileri' },
  { key: 'ses', label: 'Ses ve Gürültü', hint: 'Ses sınırı ve gürültü uyarısı', keywords: 'ses sınırı mikrofon uyarı' },
  { key: 'guvenlik', label: 'Güvenlik', hint: 'USB bellek, klavye ve hesaplar', keywords: 'usb bellek klavye tuş hesap şifre' },
  { key: 'ariza', label: 'Arıza ve Nöbet', hint: 'Arıza sorumluları ve nöbet yerleri', keywords: 'arıza sorumlu nöbet yeri kat' },
  { key: 'kurulum', label: 'Kurulum', hint: 'Toplu kurulum, açılış menüsü şifresi ve kurulum komutu', keywords: 'kurulum komutu anahtar açılış menüsü şifresi' },
  { key: 'guncelleme', label: 'Güncelleme', hint: 'Kararlı ya da deneme kanalı', keywords: 'kanal kararlı deneme sürüm' },
];

export interface NavGroup {
  title: string;
  /** Ana bölüm sütunundaki simge */
  icon: LucideIcon;
  /** Menünün alt bölgesi: "Yönetim ve Ayarlar" (yoksa üstteki "Günlük İşler") */
  zone?: 'admin';
  items: NavItem[];
}

/**
 * Menü iki bölgedir. Günlük İşler: Dijital Pano · Akıllı Tahtalar · Eğitim Planlaması · Personel · Öğrenci İşlemleri ·
 * Mesleki Eğitim · İletişim. Yönetim ve Ayarlar: Kişiler ve Yetkiler · Tanımlamalar · Genel Ayarlar · Etkinlik Geçmişi.
 * Yetkisi olmayan kişide boş kalan grup görünmez.
 */
/** Mesleki eğitimde kişinin yeri (sunucudan, /internship/access) */
export interface InternshipAccess {
  enabled: boolean;
  all: boolean;
  coordinator: boolean;
  manage: boolean;
  teacher: boolean;
  areaHead: boolean;
  /** Bütün işletmeleri neden görüyor: okul müdürü, koordinatör müdür yardımcısı, "Mesleki eğitimi yönetir" yetkisi */
  why?: 'owner' | 'vp' | 'granted' | null;
  canPickManager: boolean;
  /** Dekontları görür: işletmesi olan koordinatör ya da koordinatör müdür yardımcısı */
  receipts?: boolean;
}

/** Mesleki eğitim menüsü: modül açık ve kişi yönetimde, işaretli koordinatör öğretmen ya da alan şefi */
function internshipVisible(s: SchoolSettings | undefined, who: { internship: InternshipAccess | null }) {
  const a = who.internship;
  return Boolean(s?.internshipEnabled && a?.enabled && (a.all || a.teacher || a.areaHead));
}

/** Akıllı tahta sayfaları: "Ekranlar" yetkisi ve tahta sorumluları */
const boardsVisible: NonNullable<NavItem['when']> = (s, who) => who.can('screens.manage') || Boolean(who.userId && s?.boardFaultContacts?.includes(who.userId));

export const NAV: NavGroup[] = [
  {
    title: '',
    icon: LayoutDashboard,
    items: [
      { to: '/', label: 'Genel Bakış', icon: LayoutDashboard },
      // Kendi ders programı, nöbetleri ve izinleri: müdür, müdür yardımcısı ve kadroda kaydı olan (görevli öğretmen)
    ],
  },
  {
    title: 'Dijital Pano',
    icon: MonitorSmartphone,
    items: [
      { to: '/duyurular', label: 'Duyurular', icon: Megaphone, when: (_s, who) => who.can('announcements.manage') || Boolean(who.teacherId) },
      { to: '/etkinlikler', label: 'Etkinlik Takvimi', icon: CalendarDays, permission: 'highlights.manage' },
      { to: '/sinavlar', label: 'Sınav Sayacı', icon: GraduationCap, permission: 'exams.manage' },
      { to: '/basarilar', label: 'Başarılar', icon: Trophy, permission: 'highlights.manage' },
      { to: '/haftanin-kitabi', label: 'Haftanın Kitabı', icon: Library, permission: 'highlights.manage' },
      { to: '/kayan-yazi', label: 'Kayan Yazı', icon: TextCursorInput, permission: 'ticker.manage' },
    ],
  },
  {
    // Okulda ayrı bir iş (kilit, güncelleme, kurulum): panonun altında durmaz; mobil menüde de ayrı gruptur
    title: 'Akıllı Tahtalar',
    icon: Presentation,
    items: [
      // Kilitliyken (paket) yalnızca bölümün adıyla tek satır görünür
      { to: '/akilli-tahtalar', feature: 'boards', label: 'Tahtalar', soloLabel: 'Akıllı Tahtalar', icon: Presentation, when: boardsVisible },
      { to: '/akilli-tahtalar/arizalar', feature: 'boards', label: 'Arızalar', icon: AlertTriangle, when: boardsVisible, lockedWhen: () => false, badge: 'boardFaults' },
      { to: '/akilli-tahtalar/toplu-isler', feature: 'boards', label: 'Toplu İşler', icon: ListChecks, when: boardsVisible, lockedWhen: () => false },
      { to: '/akilli-tahtalar/gecmis', feature: 'boards', label: 'Geçmiş', icon: History, when: boardsVisible, lockedWhen: () => false },
      { to: '/akilli-tahtalar/kullanim', feature: 'boards', label: 'Kullanım', icon: Gauge, when: boardsVisible, lockedWhen: () => false },
      { to: '/akilli-tahtalar/ayarlar', sub: { param: 'bolum', items: BOARD_SETTINGS_SECTIONS }, feature: 'boards', label: 'Ayarlar', icon: Settings, when: boardsVisible, lockedWhen: () => false },
    ],
  },
  {
    title: 'Eğitim Planlaması',
    icon: CalendarClock,
    items: [
      { to: '/ders-programi', label: 'Ders Programı ve Sınıflar', icon: CalendarClock, when: (_s, who) => who.can('schedule.manage') || Boolean(who.teacherId) },
      { to: '/sinav-takvimi', label: 'Sınav Takvimi', icon: ClipboardCheck },
      // Herkes görür; tatil ekleme Nöbet yetkisiyle, MEB takvimini düzeltme yalnızca platform yöneticisinde
      { to: '/tatil-takvimi', label: 'Çalışma Takvimi', icon: CalendarRange },
    ],
  },
  {
    title: 'Personel',
    icon: Users,
    items: [
      { to: '/ogretmenler', label: 'Öğretmen Kadrosu', icon: Users, when: (_s, who) => who.can('directory.manage') || Boolean(who.teacherId) },
      { to: '/nobet', label: 'Nöbet Çizelgesi', icon: ShieldCheck, permission: 'duties.manage' },
      // İzinli öğretmenin boş dersleri ve nöbet yeri: atama, istatistik, sınıf geçmişi (boş sayısı rozetli)
      { to: '/gorevlendirme', label: 'Boş Ders Görevleri', keywords: 'görevlendirme izinli yerine ders', icon: CalendarCheck2, permission: 'duties.manage', badge: 'coverOpen' },
      { to: '/izinler', label: 'İzinli Öğretmenler', icon: UserMinus, permission: 'leaves.manage' },
      // Öğretmen kaydına bağlı herkes: izinli yerine girdiği dersler ve taşımalı görevleri
    ],
  },
  {
    title: 'Öğrenci İşlemleri',
    icon: GraduationCap,
    items: [
      { to: '/ogrenciler', label: 'Öğrenciler', icon: Cake, permission: 'students.manage' },
      { to: '/gozlem', feature: 'conduct', label: 'Öğrenci Gözlemleri', icon: ClipboardCheck, when: (_s, who) => who.can('conduct.counsel') || Boolean(who.teacherId) },
      { to: '/ayin-ogrencisi', feature: 'conduct', label: 'Ayın Öğrencisi', icon: Star, when: (_s, who) => who.can('conduct.counsel') || Boolean(who.teacherId) },
      { to: '/donem-gostergesi', feature: 'conduct', label: 'Dönem Göstergesi', icon: Gauge, when: (_s, who) => who.can('conduct.counsel') || Boolean(who.teacherId) },
      { to: '/rehberlik', feature: 'conduct', label: 'Rehberlik Uyarıları', icon: HeartHandshake, permission: 'conduct.counsel' },
    ],
  },
  {
    title: 'Mesleki Eğitim',
    icon: Building2,
    items: [
      // Yönetim (müdür, koordinatör müdür yardımcısı, "Mesleki eğitimi yönetir" yetkisi) hepsini; işaretli koordinatör
      // öğretmen kendi işletmelerini; alan şefi kendi alanını görür. Diğer müdür yardımcıları ve öğretmenler görmez.
      {
        to: '/isletmeler',
        label: 'İşletmeler',
        icon: Building2,
        feature: 'internship',
        when: (s, who) => internshipVisible(s, who),
        // Kilitliyken modülü açmış okulda yalnızca okul ayarı yetkisi olan görür (tek satır)
        lockedWhen: (s, who) => Boolean(s?.internshipEnabled) && who.can('settings.manage'),
      },
      {
        to: '/isletme-devam',
        label: 'İşletmede Devam',
        icon: CalendarCheck2,
        feature: 'internship',
        lockedWhen: () => false,
        when: (s, who) => internshipVisible(s, who),
      },
      {
        to: '/isletme-formlari',
        label: 'Formlar',
        icon: Printer,
        feature: 'internship',
        lockedWhen: () => false,
        when: (s, who) => internshipVisible(s, who),
      },
    ],
  },
  {
    title: 'İletişim',
    icon: Lifebuoy2,
    items: [
      // Herkes bildirir; idare pano görünümünde yönetir
      { to: '/sorunlar', label: 'Okul Sorunları', icon: AlertTriangle },
      // Herkes yazar (öğretmen yalnızca kendi taleplerini görür)
      { to: '/platforma-yaz', hidden: true, label: 'Platforma Yaz', icon: Lifebuoy2 },
      { to: '/yardim', also: '/platforma-yaz', keywords: 'platforma yaz destek soru hata öneri şikâyet', label: 'Yardım', icon: HelpCircle },
    ],
  },
  // Yönetim ve ayarlar bölgesi: ince ayırıcının altında; tek sayfalı bölümler doğrudan bağlantıdır
  {
    title: 'Kişiler ve Yetkiler',
    icon: UserCog,
    zone: 'admin',
    items: [
      // Dar yetki "Öğretmen hesabı açma" olan kişi yalnızca Kadro sekmesini görür
      { to: '/kullanicilar', label: 'Kişiler ve Yetkiler', icon: UserCog, when: (_s, who) => who.can('users.manage') || who.can('accounts.enroll') || who.can('roles.assign') },
    ],
  },
  {
    // Seyrek değişen tanımlar bir arada
    title: 'Tanımlamalar',
    icon: LayoutList,
    zone: 'admin',
    items: [
      { to: '/ekranlar', label: 'Panolar', icon: MonitorSmartphone, keywords: 'ekran televizyon tv eşleştirme', permission: 'screens.manage' },
      { to: '/basliklar', label: 'Kart Başlıkları', keywords: 'pano başlık ad', icon: Type, permission: 'labels.manage' },
      { to: '/zil-saatleri', label: 'Zil Saatleri', icon: BellRing, permission: 'schedule.manage' },
      { to: '/gozlem-kriterleri', feature: 'conduct', label: 'Gözlem Kriterleri', icon: ListChecks, permission: 'conduct.manage' },
    ],
  },
  {
    title: 'Genel Ayarlar',
    icon: Settings,
    zone: 'admin',
    items: [
      { to: '/ayarlar', label: 'Genel Ayarlar', sub: { param: 'sekme', items: SETTINGS_SECTIONS }, icon: Settings, keywords: 'okul logo modül destek yedek kvkk görev dağılımı', when: (_s, who) => who.can('settings.manage') || Boolean(who.internship?.manage) },
    ],
  },
  {
    title: 'Etkinlik Geçmişi',
    icon: History,
    zone: 'admin',
    items: [
      { to: '/gecmis', label: 'Etkinlik Geçmişi', icon: History, permission: 'users.manage' },
    ],
  },
];

/** Adresin bağlı olduğu paket özelliği (alt sayfalar dahil: /isletme-devam/dekontlar) */
export function featureOfPath(pathname: string): Feature | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  for (const g of NAV) for (const item of g.items) if (item.feature && (path === item.to || path.startsWith(`${item.to}/`))) return item.feature;
  return null;
}

/** Adres bu menü öğesinin sayfası mı (alt sayfalar dahil) */
export const inNavItem = (pathname: string, to: string) => pathname === to || (to !== '/' && pathname.startsWith(`${to}/`));

/** Adrese karşılık gelen menü öğesi ve grubu (sayfa başlığındaki simge ve üst başlık için) */
export function findNav(pathname: string): { group: string; item: NavItem } | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  for (const g of NAV) for (const item of g.items) if (item.to === path) return { group: g.zone === 'admin' && g.items.length === 1 ? ADMIN_ZONE : g.title, item };
  return null;
}

/** Platform görünümündeki (okul seçili değil) sayfa adları: üst çubukta gösterilir, okul menüsünün grubu ve simgesi gelmez */
const PLATFORM_PAGES: Record<string, string> = {
  '/': 'Genel Bakış',
  '/platform': 'Abonelikler',
  '/tatil-takvimi': 'MEB çalışma takvimi',
  '/platform/destek': 'Destek talepleri',
  '/platform/iletisim': 'İletişim talepleri',
  '/platform/tahta-programlari': 'Tahta programları',
  '/platform/e-posta': 'E-posta ayarları',
};

/** Sayfanın menü karşılığı; platform görünümünde okul menüsü yerine platform sayfa adı (grup ve simge yok) */
export function usePageNav(pathname: string): { group: string | null; item: Pick<NavItem, 'label'> & Partial<NavItem> } | null {
  const { me, school } = useAuth();
  if (me?.user.isSuperAdmin && !school) {
    const label = PLATFORM_PAGES[pathname.replace(/\/+$/, '') || '/'];
    return label ? { group: null, item: { label } } : null;
  }
  return findNav(pathname);
}
