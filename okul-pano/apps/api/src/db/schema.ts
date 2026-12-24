import type { AcademicCalendarData, AnnouncementDesign, BoardDevice, BoardFaultChecks, BoardLayout, ConductGroup, EmergencyType, FeatureOverrides, Period, SchoolLevel, SchoolSettings, ScreenDisplay } from '@okulpano/shared';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { encryptedText } from './encrypted.ts';
import type { BoardSetup } from '../lib/boardSetup.ts';

/*
 * Çok kiracılı (multi-tenant) şema: her içerik tablosu school_id taşır ve tüm sorgular
 * okul kimliğiyle filtrelenir. Kimlikler UUID'dir; tahmin edilemez ve mobil eşitlemeye uygundur.
 */

const pk = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const schoolId = () =>
  uuid('school_id')
    .notNull()
    .references(() => schools.id, { onDelete: 'cascade' });
const sortOrder = () => integer('sort_order').notNull().default(0);
const isActive = () => boolean('is_active').notNull().default(true);

/** Kat planı çizim öğesi (ortak paketteki PlanItem ile aynı) */
type PlanItemRow = { id: string; type: 'room' | 'hall' | 'stairs' | 'lift' | 'wc' | 'exit' | 'text'; x: number; y: number; w: number; h: number; name: string | null };

export const users = pgTable('users', {
  id: pk(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  /** Şifreyi başkası verdi (geçici şifre, yöneticinin yazdığı ya da sıfırladığı şifre): kişi girişte kendi şifresini belirler */
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  fullName: text('full_name').notNull(),
  isSuperAdmin: boolean('is_super_admin').notNull().default(false),
  /** En son açılan okul: başka cihazdan girişte de aynı okul açılır (platform yöneticisi bütün okulları görür) */
  lastSchoolId: uuid('last_school_id').references((): AnyPgColumn => schools.id, { onDelete: 'set null' }),
  /** Hesabı açan okul: yalnızca bu okul, kişi başka okula bağlı değilken şifreyi doğrudan sıfırlayabilir */
  openedBySchoolId: uuid('opened_by_school_id').references((): AnyPgColumn => schools.id, { onDelete: 'set null' }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  /** Hesabın son kullanıldığı gün: telefonda oturum aylarca açık kalır, o yüzden oturum yenilendikçe de güncellenir */
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  /** İki adımlı doğrulama: doğrulayıcı uygulama anahtarı (AES-GCM ile şifreli); null ise kapalı */
  totpSecret: text('totp_secret'),
  /** Kurulum sürerken üretilen anahtar (kod doğrulanınca totpSecret olur) */
  totpPending: text('totp_pending'),
  totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true }),
  /** Son kabul edilen kodun adımı: aynı kod ikinci kez kullanılamaz */
  totpLastStep: integer('totp_last_step'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** İki adımlı doğrulama yedek kodları (yalnızca özetleri; her biri bir kez kullanılır) */
export type TrialFlag = 'code' | 'phone' | 'device';

/**
 * Deneme kullanmış kurum kodu, telefon ve TV kayıtları: okul silinse de kalır, böylece silip yeniden kaydolmak yeni
 * deneme açmaz. Değerin kendisi değil, gizli anahtarla alınmış özeti (HMAC) tutulur; telefon numarası geri
 * çıkarılamaz (KVKK). 2 yıl sonra kendiliğinden silinir (runTrialMarkRetention).
 */
export const trialMarks = pgTable(
  'trial_marks',
  {
    id: pk(),
    kind: text('kind').$type<TrialFlag>().notNull(),
    valueHash: text('value_hash').notNull(),
    schoolId: uuid('school_id').references(() => schools.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('trial_marks_value_idx').on(t.kind, t.valueHash)],
);

export const mfaRecoveryCodes = pgTable(
  'mfa_recovery_codes',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('mfa_recovery_user_idx').on(t.userId)],
);

/** "Bu cihazı 30 gün hatırla": bu cihazda kod sorulmaz (yalnızca anahtarın özeti saklanır) */
export const trustedDevices = pgTable(
  'trusted_devices',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    userAgent: text('user_agent'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('trusted_devices_user_idx').on(t.userId)],
);

/**
 * Geçiş anahtarı (WebAuthn): telefonun web sürümünde Face ID ya da parmak iziyle tahta açma. Sunucuda yalnızca açık
 * anahtar tutulur; biyometrik veri cihazdan çıkmaz.
 */
export const passkeys = pgTable(
  'passkeys',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    credentialId: text('credential_id').notNull().unique(),
    publicKey: text('public_key').notNull(),
    counter: integer('counter').notNull().default(0),
    transports: jsonb('transports').$type<string[]>(),
    deviceName: text('device_name'),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [index('passkeys_user_idx').on(t.userId)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    /** Bu oturumun yerine geçtiği anahtarın özeti: yenileme yanıtı cihaza ulaşmadıysa cihaz eski anahtarla devam eder */
    prevTokenHash: text('prev_token_hash'),
    userAgent: text('user_agent'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Hesap geçişiyle açılan oturumda geçişi yapan platform hesabı ("Platform hesabına dön" yalnızca bunda görünür) */
    viaUserId: uuid('via_user_id').references((): AnyPgColumn => users.id, { onDelete: 'cascade' }),
    /** Panel ekranı hareketsizlikten kilitlendi: şifre girilmeden bu oturumla erişim anahtarı verilmez */
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_prev_token_idx').on(t.prevTokenHash)],
);

/**
 * Hesap başına art arda hatalı giriş sayacı (şifre deneme saldırısına karşı kilit). Sunucu yeniden başlasa da korunur.
 * Anahtar e-postanın kendisi değil özetidir (kişisel veri tutulmaz).
 */
export const loginFailures = pgTable('login_failures', {
  keyHash: text('key_hash').primaryKey(),
  count: integer('count').notNull().default(0),
  firstAt: timestamp('first_at', { withTimezone: true }).notNull(),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
});

/**
 * Başarılı ve başarısız giriş denemeleri (180 gün; lib/loginLog.ts). IP adresi ve yazılan e-posta tutulmaz; kayıtlı
 * olmayan e-postanın yalnızca anahtarlı özeti durur.
 */
export const loginEvents = pgTable(
  'login_events',
  {
    id: pk(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    emailHash: text('email_hash'),
    result: text('result').$type<'ok' | 'bad_password' | 'unknown_account' | 'locked' | 'bad_code'>().notNull(),
    method: text('method').$type<'password' | 'mfa' | 'switch'>().notNull(),
    device: text('device'),
    createdAt: createdAt(),
  },
  (t) => [index('login_events_user_idx').on(t.userId, t.createdAt), index('login_events_created_idx').on(t.createdAt)],
);

/**
 * Platform yöneticisinin kendi okul hesabına bağlantısı (web hesap geçişi). Yalnızca platform yöneticisi kurabilir;
 * okul hesabının şifresiyle doğrulanır, 12 saatten eski doğrulamada geçiş için şifre yeniden sorulur.
 */
export const accountLinks = pgTable('account_links', {
  id: pk(),
  platformUserId: uuid('platform_user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  schoolUserId: uuid('school_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const schools = pgTable('schools', {
  id: pk(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  logoUrl: text('logo_url'),
  timezone: text('timezone').notNull().default('Europe/Istanbul'),
  city: text('city'),
  /** MEB kurum kodu (6 hane). Benzersiz değildir: aynı kodla ikinci kayıt engellenmez, platform listesinde uyarılır */
  institutionCode: text('institution_code'),
  /**
   * Deneme kötüye kullanımı işaretleri ('code' | 'phone' | 'device'): kurum kodu, telefon ya da TV daha önce başka bir
   * denemede kullanılmış. Doluysa ve platform yöneticisi onaylamadıysa okul onay bekler, TV eşleştirmesi durur.
   */
  trialFlags: jsonb('trial_flags').$type<TrialFlag[]>().notNull().default([]),
  trialApprovedAt: timestamp('trial_approved_at', { withTimezone: true }),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  settings: jsonb('settings').$type<Partial<SchoolSettings>>().notNull().default({}),
  /** Abonelik altyapısı: plan ve ekran limiti şimdiden şemada */
  plan: text('plan').$type<'trial' | 'basic' | 'pro'>().notNull().default('trial'),
  maxScreens: integer('max_screens').notNull().default(3),
  /** Okula özel özellik istisnası (platform yöneticisi): paketin dışında açılan ya da paketten kapatılan özellikler */
  featureOverrides: jsonb('feature_overrides').$type<FeatureOverrides>().notNull().default({}),
  /** Kayıtta okulun ilgilendiği paket (yalnızca istek; deneme sonrası paketi platform yöneticisi atar) */
  requestedPlan: text('requested_plan').$type<'basic' | 'pro'>(),
  /** Veri İşleme Sözleşmesi: okul adına onaylanan sürüm, saat ve onaylayan (müdür) */
  dpaVersion: integer('dpa_version'),
  dpaAcceptedAt: timestamp('dpa_accepted_at', { withTimezone: true }),
  dpaAcceptedBy: uuid('dpa_accepted_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
  /** Etkin acil durum (deprem, yangın…): doluysa bütün panolar tam ekran uyarı gösterir */
  emergency: jsonb('emergency').$type<{ type: EmergencyType; message: string | null; sound: boolean; startedAt: string; startedBy: string | null }>(),
  /** Tahtaların açılış menüsü (GRUB) şifresi: yalnızca GRUB özeti (pbkdf2); boşsa okul kullanmıyor */
  boardGrubHash: text('board_grub_hash'),
  isActive: isActive(),
  /** Platformun aboneliği kapattığı an; onay bekleyen yeni okulda boştur (o da kapalıdır ama üyeliği bitmemiştir) */
  closedAt: timestamp('closed_at', { withTimezone: true }),
  /** Üyeliği biten okulun verilerinin silineceği an; okula haber verilince yazılır (lib/schoolPurge.ts) */
  purgeAt: timestamp('purge_at', { withTimezone: true }),
  /** Silmeden önceki son hatırlatmanın gittiği an; gitmediyse okul silinmez */
  purgeWarnedAt: timestamp('purge_warned_at', { withTimezone: true }),
  /** Ücretli paketin geçerli olduğu eğitim yılı (2026: 2026-2027) ve takvimden hesaplanan bitişi (lib/planEnd.ts) */
  planYear: integer('plan_year'),
  planEndsAt: timestamp('plan_ends_at', { withTimezone: true }),
  trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
  /** Deneme bitiş hatırlatması: en son gönderilen eşik (kalan gün: 7, 3, 1, 0) */
  trialNotice: integer('trial_notice'),
  /** Kayıtta verilen yetkili telefonu (yalnızca platform yöneticisi görür) */
  contactPhone: encryptedText('contact_phone'),
  /** İlk giriş: 'pending' iken okul müdürüne örnek veri sorulur; 'sample' ya da 'empty' cevaplanmıştır */
  onboarding: text('onboarding').$type<'pending' | 'sample' | 'empty'>(),
  /** Eklenen örnek kayıtların kimlikleri (tablo adı -> id listesi): "örnek verileri temizle" yalnızca bunları siler */
  sampleData: jsonb('sample_data').$type<Record<string, string[]>>(),
  /** KVKK: platform yöneticisinin (üye değilse) okul içeriğine erişebileceği son an; okul müdürü verir */
  supportAccessUntil: timestamp('support_access_until', { withTimezone: true }),
  /** Destek erişiminin verildiği an (platform yöneticisine düşen bildirimin anahtarı) */
  supportAccessGrantedAt: timestamp('support_access_granted_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const memberships = pgTable(
  'memberships',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    schoolId: schoolId(),
    role: text('role').$type<'owner' | 'admin' | 'editor'>().notNull(),
    permissions: jsonb('permissions').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** Kullanıcı bu okulda öğretmense: mobil uygulamada kendi nöbetleri ve ders programı */
    teacherId: uuid('teacher_id').references((): AnyPgColumn => teachers.id, { onDelete: 'set null' }),
    /** Öğretmen bağını yetkili elle kurdu ya da kaldırdı: kendiliğinden eşleştirme bu hesaba dokunmaz */
    teacherLinkManual: boolean('teacher_link_manual').notNull().default(false),
    /** Bir yönetici bu kişinin Yönetici yapılmasını önerdiyse: müdür onaylar ya da reddeder */
    promotionRequestedBy: uuid('promotion_requested_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    promotionRequestedAt: timestamp('promotion_requested_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('memberships_user_school_uq').on(t.userId, t.schoolId), index('memberships_school_idx').on(t.schoolId)],
);

/** Okulun branş listesi; adı değişince bağlı tüm öğretmenlerde değişmiş olur. */
export const teacherBranches = pgTable(
  'teacher_branches',
  {
    id: pk(),
    schoolId: schoolId(),
    name: text('name').notNull(),
    /** Meslek alanı mı (işletmelerde mesleki eğitim): boşsa MEB alan adlarından tanınır, okul açıp kapatabilir */
    vocational: boolean('vocational'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('teacher_branches_school_name_uq').on(t.schoolId, t.name)],
);

/** Okulun ünvan listesi (Öğretmen, Uzman Öğretmen, Müdür Yardımcısı...) */
export const teacherTitles = pgTable(
  'teacher_titles',
  {
    id: pk(),
    schoolId: schoolId(),
    name: text('name').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('teacher_titles_school_name_uq').on(t.schoolId, t.name)],
);

export const teachers = pgTable(
  'teachers',
  {
    id: pk(),
    schoolId: schoolId(),
    fullName: text('full_name').notNull(),
    branchId: uuid('branch_id').references(() => teacherBranches.id, { onDelete: 'set null' }),
    titleId: uuid('title_id').references(() => teacherTitles.id, { onDelete: 'set null' }),
    /** İletişim (isteğe bağlı, KVKK): yalnızca idare ve kadro yetkilisi görür; hesap açılınca öğretmenin doğruladığı e-posta yazılır */
    email: text('email'),
    phone: encryptedText('phone'),
    isActive: isActive(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('teachers_school_idx').on(t.schoolId)],
);

export const classGroups = pgTable(
  'class_groups',
  {
    id: pk(),
    schoolId: schoolId(),
    name: text('name').notNull(),
    /** Okul düzeyi (gözlem kriter şablonu için); boşsa sınıf adından anlaşılır (9-A → lise) */
    level: text('level').$type<SchoolLevel>(),
    /** Sınıf rehber öğretmeni (e-Okul'daki "Sınıf Öğretmeni"); öğretmeni boş rehberlik dersleri ona yazılır */
    advisorTeacherId: uuid('advisor_teacher_id').references((): AnyPgColumn => teachers.id, { onDelete: 'set null' }),
    /** Zil hesabına katılmaz: günün ders sayısını belirlemez (ör. özel eğitim sınıfı) */
    bellExempt: boolean('bell_exempt').notNull().default(false),
    /** İkili öğretimde vardiyası: "morning" | "afternoon" (boş: sabahçı) */
    shift: text('shift').$type<'morning' | 'afternoon'>(),
    sortOrder: sortOrder(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('class_groups_school_name_uq').on(t.schoolId, t.name)],
);

export const duties = pgTable(
  'duties',
  {
    id: pk(),
    schoolId: schoolId(),
    /** Çizelgenin ait olduğu ay (YYYY-AA); pano o ayın, yoksa en son ayın çizelgesini gösterir */
    month: text('month').notNull(),
    weekday: integer('weekday').notNull(),
    area: text('area').notNull(),
    teacherId: uuid('teacher_id')
      .notNull()
      .references(() => teachers.id, { onDelete: 'cascade' }),
    sortOrder: sortOrder(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('duties_school_idx').on(t.schoolId, t.month, t.weekday)],
);

/** Okulun tatil günleri (Excel'den tanınan ya da elle eklenen); resmi tatiller ayrıca koddan gelir */
export const schoolHolidays = pgTable(
  'school_holidays',
  {
    id: pk(),
    schoolId: schoolId(),
    date: date('date', { mode: 'string' }).notNull(),
    name: text('name').notNull(),
    /** İdare elle ekledi (Tatil ekle, köprü günü, tam gün): yalnızca bunlar düzenlenir ve silinir; Excel'den tanınanlar değil */
    manual: boolean('manual').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('school_holidays_school_date_uq').on(t.schoolId, t.date)],
);

/**
 * MEB eğitim ve öğretim yılı çalışma takvimi (bütün okullar için ortak). Sunucu haziran ortasından itibaren MEB'in
 * sitesini tarar; bulunca yazar (source 'meb'). Platform yöneticisi düzeltebilir (source 'manual'). 'builtin':
 * kurulumla gelen veri. status 'review': taranan takvim öncekinden farklı ya da doğrulanmadı.
 */
export const academicCalendars = pgTable('academic_calendars', {
  /** Eğitim yılının başladığı yıl: 2026 -> 2026-2027 */
  startYear: integer('start_year').primaryKey(),
  data: jsonb('data').$type<AcademicCalendarData>().notNull(),
  source: text('source').$type<'meb' | 'manual' | 'builtin'>().notNull(),
  sourceUrl: text('source_url'),
  status: text('status').$type<'confirmed' | 'review'>().notNull().default('confirmed'),
  /** Taranan farklı takvim (onay bekler) */
  pending: jsonb('pending').$type<{ data: AcademicCalendarData; sourceUrl: string; foundAt: string } | null>(),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Nöbetçi müdür yardımcısı: tarihe bağlı, okul başına günde bir kayıt */
export const dutySupervisors = pgTable(
  'duty_supervisors',
  {
    id: pk(),
    schoolId: schoolId(),
    date: date('date', { mode: 'string' }).notNull(),
    name: text('name').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('duty_supervisors_school_date_uq').on(t.schoolId, t.date)],
);

/**
 * Taşımalı öğrenci görevlisi: servisten indirme, öğle yemeği dağıtımı ve servise bindirme için
 * idarenin o günün nöbetçileri arasından görevlendirdiği öğretmenler (genelde iki kişi).
 */
export const transportDuties = pgTable(
  'transport_duties',
  {
    id: pk(),
    schoolId: schoolId(),
    date: date('date', { mode: 'string' }).notNull(),
    teacherId: uuid('teacher_id')
      .notNull()
      .references(() => teachers.id, { onDelete: 'cascade' }),
    sortOrder: sortOrder(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('transport_duties_school_date_teacher_uq').on(t.schoolId, t.date, t.teacherId)],
);

export const teacherLeaves = pgTable(
  'teacher_leaves',
  {
    id: pk(),
    schoolId: schoolId(),
    teacherId: uuid('teacher_id')
      .notNull()
      .references(() => teachers.id, { onDelete: 'cascade' }),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }).notNull(),
    note: text('note'),
    /** Öğretmenin mobil uygulamadan bildirdiği izin onay bekler; panoda yalnızca onaylananlar görünür */
    approvalStatus: text('approval_status').$type<'approved' | 'pending' | 'rejected'>().notNull().default('approved'),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('teacher_leaves_school_idx').on(t.schoolId, t.endDate)],
);

/** Nöbet yerine görevlendirme: o tarihte (ör. izinli öğretmenin) nöbetini başka öğretmen tutar */
export const dutySubstitutions = pgTable(
  'duty_substitutions',
  {
    id: pk(),
    schoolId: schoolId(),
    date: date('date', { mode: 'string' }).notNull(),
    dutyId: uuid('duty_id')
      .notNull()
      .references(() => duties.id, { onDelete: 'cascade' }),
    teacherId: uuid('teacher_id')
      .notNull()
      .references(() => teachers.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('duty_substitutions_school_date_duty_uq').on(t.schoolId, t.date, t.dutyId)],
);

/**
 * Ders görevlendirmesi: izinli öğretmenin o tarihteki dersine giren öğretmen. Sınıf + ders saati + tarih başına bir
 * kayıt. İstatistik (ay / toplam, sınıf geçmişi) bundan hesaplanır; bilgi amaçlıdır (ek ders puantajı değildir).
 */
export const lessonCovers = pgTable(
  'lesson_covers',
  {
    id: pk(),
    schoolId: schoolId(),
    date: date('date', { mode: 'string' }).notNull(),
    periodNo: integer('period_no').notNull(),
    classGroupId: uuid('class_group_id')
      .notNull()
      .references(() => classGroups.id, { onDelete: 'cascade' }),
    /** İzinli (yerine girilen) öğretmen; kadrodan silinirse boş kalır */
    absentTeacherId: uuid('absent_teacher_id').references(() => teachers.id, { onDelete: 'set null' }),
    teacherId: uuid('teacher_id')
      .notNull()
      .references(() => teachers.id, { onDelete: 'cascade' }),
    subject: text('subject').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('lesson_covers_slot_uq').on(t.schoolId, t.date, t.periodNo, t.classGroupId), index('lesson_covers_teacher_idx').on(t.schoolId, t.teacherId, t.date)],
);

/**
 * Yarım kalan duyuru (adım adım ekleme): pencere kapanınca kaydedilir, Duyurular › Taslaklar'da durur. Yalnızca giren
 * kişi görür; yayına alınınca ya da silinince kalkar. İçerik doğrulanmamış form verisidir (eksik olabilir).
 */
export const announcementDrafts = pgTable(
  'announcement_drafts',
  {
    id: pk(),
    schoolId: schoolId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Kaldığı adım (0: tür, 1: içerik, 2: nerede ve ne zaman, 3: kontrol) */
    step: integer('step').notNull().default(0),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('announcement_drafts_user_idx').on(t.schoolId, t.userId)],
);

export const students = pgTable(
  'students',
  {
    id: pk(),
    schoolId: schoolId(),
    /** Okul numarası: okul içinde benzersiz; aynı adlı öğrencileri ayırır, Excel aktarımında eşleştirme anahtarıdır */
    schoolNo: text('school_no').notNull(),
    fullName: text('full_name').notNull(),
    classGroupId: uuid('class_group_id').references(() => classGroups.id, { onDelete: 'set null' }),
    birthDate: date('birth_date', { mode: 'string' }).notNull(),
    /** e-Okul sınıf listesindeki sıra numarası (S.No) */
    listNo: integer('list_no'),
    /** İşletmelerde mesleki eğitim: öğrencinin gittiği işletme */
    businessId: uuid('business_id').references((): AnyPgColumn => businesses.id, { onDelete: 'set null' }),
    /**
     * Okul idaresinin belirlediği durum (bütün kullanıcıları etkiler): 'absent' sürekli devamsız (listelerde soluk,
     * gözlem girilmez), 'left' okuldan ayrıldı (listelerden çıkar; kayıt ve geçmiş silinmez, geri alınabilir).
     */
    status: text('status').$type<StudentStatus>().notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('students_school_idx').on(t.schoolId), uniqueIndex('students_school_no_uq').on(t.schoolId, t.schoolNo)],
);

export type StudentStatus = 'active' | 'absent' | 'left';

/**
 * Öğretmenin kendi gözlem listesinden çıkardığı öğrenciler: yalnızca o kişide soluk görünür ve gözlem girilemez,
 * diğer kullanıcıları etkilemez. Devamsızlık bilgisi saklanmaz; yalnızca "listemden çıkardım".
 */
export const conductHidden = pgTable(
  'conduct_hidden',
  {
    id: pk(),
    schoolId: schoolId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('conduct_hidden_user_student_uq').on(t.userId, t.studentId)],
);

/**
 * Geçersiz kılınmış pano anahtarları: pano "anahtar geçersiz" yanıtı alınca nedenini (yenilendi, silindi, 30 gün
 * bağlanmadı) eşleştirme ekranında gösterebilsin. Anahtarın kendisi değil, özeti saklanır.
 */
export const revokedScreenTokens = pgTable(
  'revoked_screen_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    schoolId: schoolId(),
    screenName: text('screen_name').notNull(),
    reason: text('reason').$type<'rotated' | 'deleted' | 'idle'>().notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('revoked_screen_tokens_school_idx').on(t.schoolId)],
);

/** İşletmelerde mesleki eğitim: öğrencilerin gittiği işletmeler ve koordinatör öğretmenleri */
export const businesses = pgTable(
  'businesses',
  {
    id: pk(),
    schoolId: schoolId(),
    name: text('name').notNull(),
    phone: encryptedText('phone'),
    address: text('address'),
    /** İşletme yetkilisi (sahibi / müdürü) */
    contactName: text('contact_name'),
    /** Usta öğretici / eğitici personel: öğrenciyle işletmede ilgilenen kişi */
    trainerName: text('trainer_name'),
    /** Rehberlik formlarında işletme adına imzalayan: işletme yetkilisi ya da usta öğretici */
    formSigner: text('form_signer').$type<'contact' | 'trainer'>().notNull().default('contact'),
    email: text('email'),
    /** Faaliyet alanı / dal (ör. "Mobilya", "Elektrik tesisatı") */
    field: text('field'),
    notes: text('notes'),
    /** Okulun meslek alanı (öğretmen branşı kaydı) */
    areaId: uuid('area_id').references((): AnyPgColumn => teacherBranches.id, { onDelete: 'set null' }),
    /** İşletmeyi ekleyen kullanıcı: öğretmen kendi eklediği işletmeleri görür */
    createdBy: uuid('created_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    coordinatorTeacherId: uuid('coordinator_teacher_id').references((): AnyPgColumn => teachers.id, { onDelete: 'set null' }),
    /** Koordinatörün her hafta işletmeye gittiği gün (1 Pazartesi … 5 Cuma); rehberlik formlarının görev tarihi buradan gelir */
    visitWeekday: integer('visit_weekday'),
    isActive: isActive(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('businesses_school_idx').on(t.schoolId)],
);

/**
 * Öğrencinin işletme dönemleri: işletme değişince eski dönem bir gün önce kapanır, yenisi başlar. Aylık devam çizelgesi
 * her işletme için yalnızca o işletmedeki günleri doldurur. startDate boşsa başlangıç bilinmiyor (dönemler tutulmaya
 * başlamadan önceki atama), endDate boşsa öğrenci hâlâ orada.
 */
export const internshipPeriods = pgTable(
  'internship_periods',
  {
    id: pk(),
    schoolId: schoolId(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'cascade' }),
    businessId: uuid('business_id')
      .notNull()
      .references(() => businesses.id, { onDelete: 'cascade' }),
    startDate: date('start_date', { mode: 'string' }),
    endDate: date('end_date', { mode: 'string' }),
    /** Bu işletmeden ayrılma nedeni (INTERN_END_REASONS anahtarı; isteğe bağlı) */
    endReason: text('end_reason'),
    createdAt: createdAt(),
  },
  (t) => [index('internship_periods_student_idx').on(t.studentId), index('internship_periods_business_idx').on(t.businessId)],
);

/**
 * İşletmede devam işaretleri (yarım gün): yalnızca istisnalar saklanır (D, R, T, K). Okul günü (O), takvim tatili ve
 * işletmede devam (X) kendiliğinden hesaplanır.
 */
export const internshipMarks = pgTable(
  'internship_marks',
  {
    id: pk(),
    schoolId: schoolId(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    half: text('half').$type<'am' | 'pm'>().notNull(),
    code: text('code').$type<'X' | 'D' | 'İ' | 'R' | 'H' | 'T' | 'K'>().notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    userName: text('user_name').notNull(),
    createdAt: createdAt(),
    /** Devamsızlık müdür yardımcısına gönderildi (koordinatör "Gönder" dedi); boşsa gönderilmedi */
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('internship_marks_uq').on(t.studentId, t.date, t.half), index('internship_marks_school_idx').on(t.schoolId, t.date)],
);

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => 'bytea',
  fromDriver: (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v)),
});

/**
 * Mesleki eğitim dekontları (öğrencinin ücret ödemesi): ayda bir, öğrenci başına bir dosya. Koordinatör öğretmen
 * yükler; yalnızca işletmenin koordinatörü ve koordinatör müdür yardımcısı görür. IBAN ve ücret içerdiği için
 * (kişisel veri) 30 gün sonra kendiliğinden silinir. Dosya herkese açık /uploads'a değil buraya yazılır.
 */
export const internshipReceipts = pgTable(
  'internship_receipts',
  {
    id: pk(),
    schoolId: schoolId(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'cascade' }),
    businessId: uuid('business_id').references(() => businesses.id, { onDelete: 'set null' }),
    /** YYYY-AA */
    month: text('month').notNull(),
    contentType: text('content_type').notNull(),
    size: integer('size').notNull(),
    data: bytea('data').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    userName: text('user_name').notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex('internship_receipts_uq').on(t.studentId, t.month), index('internship_receipts_school_idx').on(t.schoolId, t.month)],
);

/** Gözlem kriterleri: okul düzeyine göre ayrı şablon (artı / eksi puanlı davranışlar) */
export const conductCriteria = pgTable(
  'conduct_criteria',
  {
    id: pk(),
    schoolId: schoolId(),
    level: text('level').$type<SchoolLevel>().notNull(),
    group: text('group').$type<ConductGroup>().notNull(),
    label: text('label').notNull(),
    /** Artı ya da eksi puan (0 olamaz) */
    points: integer('points').notNull(),
    /** Not yazmak zorunlu mu (eksi puanlarda varsayılan açık) */
    noteRequired: boolean('note_required').notNull().default(false),
    isActive: isActive(),
    sortOrder: sortOrder(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('conduct_criteria_school_idx').on(t.schoolId, t.level)],
);

/**
 * Gözlem kayıtları: öğretmenin bir öğrenciye verdiği artı / eksi. Kriter adı ve puanı kayıt anındaki hâliyle
 * saklanır (kriter sonradan değişse ya da silinse de geçmiş bozulmaz). Toplu girişler aynı batch_id'yi taşır.
 */
export const conductEntries = pgTable(
  'conduct_entries',
  {
    id: pk(),
    schoolId: schoolId(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'cascade' }),
    criterionId: uuid('criterion_id').references(() => conductCriteria.id, { onDelete: 'set null' }),
    group: text('group').$type<ConductGroup>().notNull(),
    label: text('label').notNull(),
    points: integer('points').notNull(),
    note: text('note'),
    /** Kaydı giren kullanıcı; hesabı silinse de adı kalır */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    userName: text('user_name').notNull(),
    batchId: uuid('batch_id').notNull(),
    /** Gözlemin günü (geriye dönük girişte seçilen gün, öğlen 12.00) */
    createdAt: createdAt(),
    /** Kaydın gerçekten girildiği an: geri alma ve silme süresi buna göre */
    enteredAt: timestamp('entered_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('conduct_entries_student_idx').on(t.studentId, t.createdAt),
    index('conduct_entries_school_idx').on(t.schoolId, t.createdAt),
    index('conduct_entries_batch_idx').on(t.batchId),
  ],
);

/** Ayın öğrencisi seçimleri (idare seçer); panoya giden başarı kaydıyla bağlı */
export const conductAwards = pgTable(
  'conduct_awards',
  {
    id: pk(),
    schoolId: schoolId(),
    /** "2026-10" */
    month: text('month').notNull(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'cascade' }),
    achievementId: uuid('achievement_id').references(() => achievements.id, { onDelete: 'set null' }),
    selectedBy: text('selected_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('conduct_awards_uq').on(t.schoolId, t.month, t.studentId)],
);

/**
 * Rehberlik uyarısı: öğrenci okulun belirlediği sürede belirlenen sayıda eksi alınca açılır ve rehber öğretmene
 * bildirilir. Öğrenci için açık uyarı varken yenisi açılmaz; rehber "görüşüldü" işaretleyip isteğe bağlı not bırakır.
 */
export const conductAlerts = pgTable(
  'conduct_alerts',
  {
    id: pk(),
    schoolId: schoolId(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'cascade' }),
    minusCount: integer('minus_count').notNull(),
    windowDays: integer('window_days').notNull(),
    /** Eksi alınan kriterler: "Dersi bölme ×2, Derse geç kalma" */
    summary: text('summary').notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedByName: text('resolved_by_name'),
    /** Görüşme notu: yalnızca rehber öğretmen ve idare görür */
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [index('conduct_alerts_school_idx').on(t.schoolId, t.resolvedAt)],
);

export const exams = pgTable(
  'exams',
  {
    id: pk(),
    schoolId: schoolId(),
    title: text('title').notNull(),
    examAt: timestamp('exam_at', { withTimezone: true }).notNull(),
    isActive: isActive(),
    sortOrder: sortOrder(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('exams_school_idx').on(t.schoolId)],
);

/**
 * Sınav takvimi: sınıfın o gün o ders saatindeki yazılı / uygulama / ortak sınavı. Saat tutulmaz; o günkü
 * zilden hesaplanır. Gözetmen boşsa ders programından (o saatte o sınıfta dersi olan) bulunur.
 */
export const examSchedule = pgTable(
  'exam_schedule',
  {
    id: pk(),
    schoolId: schoolId(),
    date: date('date', { mode: 'string' }).notNull(),
    periodNo: integer('period_no').notNull(),
    classGroupId: uuid('class_group_id')
      .notNull()
      .references(() => classGroups.id, { onDelete: 'cascade' }),
    subject: text('subject').notNull(),
    kind: text('kind').$type<'written' | 'practical' | 'common'>().notNull().default('written'),
    proctorTeacherId: uuid('proctor_teacher_id').references(() => teachers.id, { onDelete: 'set null' }),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('exam_schedule_slot_uq').on(t.schoolId, t.date, t.periodNo, t.classGroupId), index('exam_schedule_date_idx').on(t.schoolId, t.date)],
);

/** Okul sorunları: öğretmenin idareye bildirdiği sorun (arıza, temizlik, ısınma…) */
export const schoolIssues = pgTable(
  'school_issues',
  {
    id: pk(),
    schoolId: schoolId(),
    reporterUserId: uuid('reporter_user_id').references(() => users.id, { onDelete: 'set null' }),
    category: text('category').notNull(),
    location: text('location').notNull(),
    description: text('description').notNull(),
    urgent: boolean('urgent').notNull().default(false),
    photoUrl: text('photo_url'),
    status: text('status').$type<'new' | 'in_progress' | 'resolved'>().notNull().default('new'),
    assigneeUserId: uuid('assignee_user_id').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('school_issues_school_idx').on(t.schoolId, t.status), index('school_issues_photo_idx').on(t.photoUrl)],
);

export const schoolIssueMessages = pgTable(
  'school_issue_messages',
  {
    id: pk(),
    issueId: uuid('issue_id')
      .notNull()
      .references(() => schoolIssues.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    system: boolean('system').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('school_issue_messages_issue_idx').on(t.issueId)],
);

/** Destek talepleri: okul müdürü / yöneticilerinden platform yöneticisine sorun, öneri, soru */
export const supportTickets = pgTable(
  'support_tickets',
  {
    id: pk(),
    schoolId: schoolId(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    kind: text('kind').notNull(),
    area: text('area').notNull(),
    subject: text('subject').notNull(),
    status: text('status').$type<'new' | 'answered' | 'resolved'>().notNull().default('new'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('support_tickets_status_idx').on(t.status)],
);

export const supportMessages = pgTable(
  'support_messages',
  {
    id: pk(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => supportTickets.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    fromPlatform: boolean('from_platform').notNull().default(false),
    body: text('body').notNull(),
    attachmentUrl: text('attachment_url'),
    system: boolean('system').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('support_messages_ticket_idx').on(t.ticketId)],
);

/** Başarılar ve ayın öğrencisi */
export const achievements = pgTable(
  'achievements',
  {
    id: pk(),
    schoolId: schoolId(),
    kind: text('kind').$type<'month' | 'achievement'>().notNull(),
    name: text('name').notNull(),
    className: text('class_name'),
    title: text('title').notNull(),
    description: text('description'),
    photoUrl: text('photo_url'),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    isActive: isActive(),
    /** Panodaki Başarılar kartında gösterilsin mi */
    showCard: boolean('show_card').notNull().default(true),
    /** Duyuru alanında hazır şablonlu slayt olarak dönsün mü */
    showSlide: boolean('show_slide').notNull().default(true),
    sortOrder: sortOrder(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('achievements_school_idx').on(t.schoolId)],
);

/** Kulüp ve etkinlik takvimi */
export const schoolEvents = pgTable(
  'school_events',
  {
    id: pk(),
    schoolId: schoolId(),
    title: text('title').notNull(),
    organizer: text('organizer'),
    date: date('date', { mode: 'string' }).notNull(),
    time: text('time'),
    place: text('place'),
    isActive: isActive(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('school_events_school_idx').on(t.schoolId, t.date)],
);

/** Kütüphane: haftanın kitabı */
export const books = pgTable(
  'books',
  {
    id: pk(),
    schoolId: schoolId(),
    title: text('title').notNull(),
    author: text('author').notNull(),
    coverUrl: text('cover_url'),
    note: text('note'),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    isActive: isActive(),
    sortOrder: sortOrder(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('books_school_idx').on(t.schoolId)],
);

export const announcements = pgTable(
  'announcements',
  {
    id: pk(),
    schoolId: schoolId(),
    kind: text('kind').$type<'image' | 'video' | 'text' | 'design'>().notNull(),
    title: text('title').notNull(),
    body: text('body'),
    imageUrl: text('image_url'),
    youtubeUrl: text('youtube_url'),
    /** Hazır şablonla hazırlanan duyuru (şablon, renk, metinler) */
    design: jsonb('design').$type<AnnouncementDesign>(),
    /** Yalnızca bu panolarda (boşsa bütün panolarda) */
    screenIds: jsonb('screen_ids').$type<string[]>(),
    /** Nerede gösterilir: panolarda ve/veya akıllı tahtaların kilit ekranında */
    showOnScreens: boolean('show_on_screens').notNull().default(true),
    showOnBoards: boolean('show_on_boards').notNull().default(true),
    /** Yayın akışı: günler, saat aralığı, zilin durumu */
    schedule: jsonb('schedule').$type<{ days: number[]; from: string | null; to: string | null; phase: 'any' | 'break' | 'lesson' }>(),
    /** Onay akışı: onaylanmamış duyuru panoda görünmez */
    approvalStatus: text('approval_status').$type<'approved' | 'pending' | 'rejected'>().notNull().default('approved'),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewNote: text('review_note'),
    durationSec: integer('duration_sec'),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    isActive: isActive(),
    sortOrder: sortOrder(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('announcements_school_idx').on(t.schoolId, t.sortOrder)],
);

export const tickerItems = pgTable(
  'ticker_items',
  {
    id: pk(),
    schoolId: schoolId(),
    text: text('text').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    isActive: isActive(),
    sortOrder: sortOrder(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('ticker_items_school_idx').on(t.schoolId)],
);

export const bellSchedules = pgTable(
  'bell_schedules',
  {
    id: pk(),
    schoolId: schoolId(),
    name: text('name').notNull(),
    weekdays: jsonb('weekdays').$type<number[]>().notNull(),
    periods: jsonb('periods').$type<Period[]>().notNull(),
    /** "eokul": e-Okul PDF'indeki saatlerden oluşturuldu */
    source: text('source'),
    /** "N derslik gün": günün ders sayısı N olduğunda seçilir (weekdays boşsa) */
    lessonCount: integer('lesson_count'),
    /** İkili öğretimde vardiya (boş: sabahçı) */
    shift: text('shift').$type<'morning' | 'afternoon'>(),
    /** Sınıfa özel düzen: yalnızca bu sınıflar (boş: okul geneli) */
    classIds: jsonb('class_ids').$type<string[] | null>(),
    sortOrder: sortOrder(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('bell_schedules_school_idx').on(t.schoolId)],
);

/**
 * Zil saatlerine elle müdahale: yalnızca o tarih ve o zil için (`school:<vardiya>` ya da `schedule:<id>`).
 * Düzen değişmez; tarih geçince etkisi kalmaz, kayıt geçmiş olarak durur.
 */
export const bellOverrides = pgTable(
  'bell_overrides',
  {
    id: pk(),
    schoolId: schoolId(),
    date: date('date', { mode: 'string' }).notNull(),
    target: text('target').notNull(),
    periods: jsonb('periods').$type<Period[]>().notNull(),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('bell_overrides_school_date_target_uq').on(t.schoolId, t.date, t.target)],
);

export const timetableEntries = pgTable(
  'timetable_entries',
  {
    id: pk(),
    schoolId: schoolId(),
    weekday: integer('weekday').notNull(),
    periodNo: integer('period_no').notNull(),
    classGroupId: uuid('class_group_id')
      .notNull()
      .references(() => classGroups.id, { onDelete: 'cascade' }),
    teacherId: uuid('teacher_id').references(() => teachers.id, { onDelete: 'set null' }),
    subject: text('subject').notNull(),
    /**
     * Aynı saatte sınıfın bir bölümünün dersi: dal ("Web Programcılığı") ya da grup. Boşsa bütün sınıf.
     * Bir hücrede birden çok kayıt olabilir: bölünmüş sınıfta iki öğretmen, farklı dallar, birden çok seçmeli.
     */
    groupLabel: text('group_label'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('timetable_cell_idx').on(t.schoolId, t.weekday, t.periodNo, t.classGroupId), index('timetable_teacher_idx').on(t.schoolId, t.teacherId)],
);

export const screens = pgTable(
  'screens',
  {
    id: pk(),
    schoolId: schoolId(),
    name: text('name').notNull(),
    location: text('location'),
    tokenHash: text('token_hash').unique(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    /** Panonun son bağlandığı adres: aynı anahtar kısa sürede başka adresten açılırsa yöneticiye uyarı */
    lastIp: text('last_ip'),
    /** Son "başka yerden açıldı" uyarısı (günde en çok bir kez) */
    ipAlertAt: timestamp('ip_alert_at', { withTimezone: true }),
    /** "Pano bağlantısı koptu" bildirimi gönderildi (kesinti başına bir kez); pano geri gelince sıfırlanır */
    offlineAlertAt: timestamp('offline_alert_at', { withTimezone: true }),
    /** Bu panoya özel kart düzeni; null ise okulun varsayılanı */
    layout: jsonb('layout').$type<BoardLayout>(),
    /** Ekran biçimi: yatay / dikey, yalnızca duyurular, video duvarı */
    display: jsonb('display').$type<Partial<ScreenDisplay>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('screens_school_idx').on(t.schoolId)],
);

/**
 * Yüklenen görseller veritabanında (FILE_STORAGE=db): kalıcı diski olmayan ücretsiz barındırmalarda
 * (Render vb.) görseller yeniden başlatmada kaybolmasın diye. Adres yerel diskle aynıdır: /uploads/<okul>/<ad>
 */
export const storedFiles = pgTable(
  'stored_files',
  {
    id: pk(),
    schoolId: schoolId(),
    name: text('name').notNull(),
    contentType: text('content_type').notNull(),
    data: bytea('data').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('stored_files_school_name_uq').on(t.schoolId, t.name)],
);

/** Telefon bildirimleri: kullanıcının mobil cihazlarının Expo push anahtarları */
/**
 * Panel bildirim kutusu: okunanlar da saklanır (Bildirimler sayfasında geçmiş). Durumdan hesaplanan bildirimler
 * (onay bekleyen duyuru, boş nöbet…) anahtarıyla bir kez yazılır; iş bitince "çözüldü" işaretlenir.
 * Olay bildirimleri (destek erişimi verildi / kapatıldı) olduğu anda yazılır. 180 günden eskiler silinir.
 */
export const notifications = pgTable(
  'notifications',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Bildirimin ait olduğu okul; platform bildirimlerinde boş */
    schoolId: uuid('school_id').references(() => schools.id, { onDelete: 'cascade' }),
    /** Aynı bildirimin tekrar yazılmaması için anahtar (kullanıcı başına tekil) */
    key: text('key').notNull(),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    /** Tıklayınca açılacak panel adresi */
    link: text('link').notNull().default('/'),
    /** Tıklayınca önce geçilecek okul (platform bildirimleri) */
    openSchoolId: uuid('open_school_id'),
    createdAt: createdAt(),
    readAt: timestamp('read_at', { withTimezone: true }),
    /** Durum ortadan kalktı (duyuru onaylandı, nöbet dolduruldu…) */
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    /**
     * Kişi kutusundan temizledi ("Okunanları temizle" ya da tek tek sil): kutuda görünmez. Satır silinmez, çünkü
     * aynı bildirimin (ör. hatırlatma) ikinci kez yazılıp telefona gitmemesi anahtarın kayıtta kalmasına bağlı.
     */
    clearedAt: timestamp('cleared_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('notifications_user_key_uq').on(t.userId, t.key), index('notifications_user_created_idx').on(t.userId, t.createdAt)],
);

export const pushTokens = pgTable(
  'push_tokens',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Aynı telefon birden fazla hesaba bağlanabilir (hızlı hesap geçişi): telefon + hesap eşsizdir */
    token: text('token').notNull(),
    platform: text('platform').notNull(),
    /** Telefondaki uygulama türe göre bildirim kanallarını açtı: bildirim türün kanalına ve simgesiyle gider */
    channels: boolean('channels').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('push_tokens_user_idx').on(t.userId), uniqueIndex('push_tokens_token_user_uq').on(t.token, t.userId)],
);

/**
 * Telefonun ana ekranındaki "Okul durumu" widget'ının anahtarı: yalnızca o okulun sayı özetini okur (ad göstermez).
 * Oturuma bağlıdır; oturum kapanınca ya da silinince anahtar da silinir. Anahtarın kendisi saklanmaz, özeti saklanır.
 */
export const widgetTokens = pgTable(
  'widget_tokens',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    schoolId: uuid('school_id')
      .notNull()
      .references(() => schools.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    /** status: okul durumu (müdür, müdür yardımcısı); lessons: öğretmenin kendi dersleri */
    kind: text('kind').$type<'status' | 'lessons'>().notNull().default('status'),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('widget_tokens_session_idx').on(t.sessionId)],
);

/** Ekranda gösterilen 6 haneli kodla cihaz eşleştirme (TV'lerde klavye gerekmez). */
/**
 * Akıllı tahta (Pardus ETAP) kilidi: docs/tahta-kilidi.md. Panolardan ayrıdır (pano sayısına girmez).
 * Tahta kendi karekodunu `secret` ile imzalar; internetsiz kodlar da bundan üretilir.
 */
/** Tahtadaki sınav sayacı (zamanlar ISO) */
export interface BoardExam {
  title: string | null;
  /** Sınav sürerken alt bantta (boşsa varsayılan hatırlatma) */
  note: string | null;
  /** Süre dolunca alt bantta (boşsa varsayılan) */
  endNote?: string | null;
  startedAt: string;
  until: string;
  byUserId: string | null;
  byName: string | null;
}

export const boards = pgTable(
  'boards',
  {
    id: pk(),
    schoolId: schoolId(),
    name: text('name').notNull(),
    /** Tahtanın bulunduğu sınıf; ortak derslikte (laboratuvar, atölye, kütüphane) boş */
    classGroupId: uuid('class_group_id').references(() => classGroups.id, { onDelete: 'set null' }),
    /** Kat ya da bölüm: nöbet yeriyle eşleşir (ör. "1. Kat") */
    floor: text('floor'),
    /** Atölye ve laboratuvarın alanı (ör. "Atölye binası"): kat planında bu adla alan, listede başlık. Sınıfta boş */
    zone: text('zone'),
    /** Teneffüste de açık kalabilir (ör. kütüphane) */
    breakExempt: boolean('break_exempt').notNull().default(false),
    /** Sınıf tahtası ya da atölye / laboratuvar (gün içinde farklı sınıflar gelir) */
    kind: text('kind').$type<'class' | 'workshop'>().notNull().default('class'),
    /** Atölye: bu atölyeyi kullanan sınıflar ve atölyede yapılan dersler (o saatteki ders bunlardan bulunur) */
    roomClassIds: jsonb('room_class_ids').$type<string[]>(),
    roomSubjects: jsonb('room_subjects').$type<string[]>(),
    /** Atölye: aynı saatte birden çok sınıfın dersi varsa o saatte bu atölyedeki sınıf ("haftanın günü-ders no" → sınıf) */
    roomSlots: jsonb('room_slots').$type<Record<string, string>>(),
    /** Kurulum anahtarıyla kendiliğinden bağlandı; sınıfı ve katı henüz seçilmedi */
    needsSetup: boolean('needs_setup').notNull().default(false),
    /** İlk kurulum kontrol listesi (adımlar, "Sonra" denenler, bitiş) */
    setup: jsonb('setup').$type<BoardSetup | null>(),
    /** Bu tahtaya kurulumda konan açılış menüsü şifresi (GRUB özeti); okulun şifresi yoksa kullanılır */
    grubHash: text('grub_hash'),
    /** Programın tahtadan kaldırılması istendi (tahta açılınca kaldırır) */
    removeRequestedAt: timestamp('remove_requested_at', { withTimezone: true }),
    /** Tahtaya özel ses üst sınırı (yüzde); boşsa okulun sınırı */
    volumeMax: integer('volume_max'),
    /** Gürültü uyarısı bu tahtada kapalı (okul açtıysa bile; ör. atölye, kütüphane) */
    noiseOff: boolean('noise_off').notNull().default(false),
    /** Kilit ekranında pano bilgileri bu tahtada kapalı (okul açtıysa bile) */
    panoOff: boolean('pano_off').notNull().default(false),
    /** Kat planındaki yeri: koridorun üst ya da alt sırası ve sıradaki konumu */
    planPos: jsonb('plan_pos').$type<{ row: 'top' | 'bottom'; order: number } | null>(),
    /** Tahta adı (krokideki kod, ör. "A-Kat1-02"); isteğe bağlı, okulda tektir. Görünen ad (name) sınıf ya da atölye adıdır */
    placeName: text('place_name'),
    /** Krokiden plandaki yeri: alan ve alanın yüzdesi olarak kutunun ortası */
    plan: jsonb('plan').$type<{ areaId: string; x: number; y: number; vertical: boolean } | null>(),
    tokenHash: text('token_hash').unique(),
    /** Karekod imzası ve internetsiz kod anahtarı; şifreli (JWT_SECRET) */
    secret: text('secret'),
    /** Güncelleme kanalı: kararlı ya da deneme */
    channel: text('channel').$type<'stable' | 'beta'>().notNull().default('stable'),
    /** Açıksa ne zamana kadar (o günün saati, HH:MM) ve kim açtı */
    unlockedUntil: timestamp('unlocked_until', { withTimezone: true }),
    unlockedBy: uuid('unlocked_by').references(() => users.id, { onDelete: 'set null' }),
    lessonEnd: text('lesson_end'),
    /** Sınav sayacı: tahta sayacı gösterir ve dokunmaya kapanır; öğretmen telefondan bitirir */
    exam: jsonb('exam').$type<BoardExam | null>(),
    /** Tahtanın bildirdiği: program sürümü, işletim sistemi, disk, saat farkı */
    agentVersion: text('agent_version'),
    health: jsonb('health').$type<Record<string, unknown>>(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    lastIp: text('last_ip'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('boards_school_idx').on(t.schoolId)],
);

/** Kat planı alanı (bina katı, atölye, laboratuvar): okul tanımlar, tahtalar içine yerleşir */
export const boardPlanAreas = pgTable(
  'board_plan_areas',
  {
    id: pk(),
    schoolId: schoolId(),
    name: text('name').notNull(),
    building: text('building'),
    color: text('color').notNull().default('indigo'),
    doors: jsonb('doors').$type<{ x: number; y: number; vertical: boolean }[]>().notNull().default([]),
    /** Krokideki çizim öğeleri (koridor, oda, merdiven, WC…); tahtalardan bağımsız */
    items: jsonb('items').$type<PlanItemRow[]>().notNull().default([]),
    imageUrl: text('image_url'),
    sort: integer('sort').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('board_plan_areas_school_idx').on(t.schoolId)],
);

/** Okul kurulum anahtarı: tahtalar kurulurken kendiliğinden okula bağlanır (7 gün, iptal edilebilir) */
export const boardEnrollKeys = pgTable(
  'board_enroll_keys',
  {
    id: pk(),
    schoolId: schoolId(),
    keyHash: text('key_hash').notNull().unique(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    used: integer('used').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('board_enroll_keys_school_idx').on(t.schoolId)],
);

/** Telefondan tahtaya gönderilen dosya: tahtalar indirene kadar, en çok 1 gün saklanır */
export const boardFiles = pgTable(
  'board_files',
  {
    id: pk(),
    schoolId: schoolId(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    size: integer('size').notNull(),
    contentType: text('content_type').notNull(),
    data: bytea('data').notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('board_files_school_idx').on(t.schoolId)],
);

/** Dosyanın gideceği tahtalar; tahta indirince işaretlenir */
export const boardFileTargets = pgTable(
  'board_file_targets',
  {
    fileId: uuid('file_id')
      .notNull()
      .references(() => boardFiles.id, { onDelete: 'cascade' }),
    boardId: uuid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.fileId, t.boardId] }), index('board_file_targets_board_idx').on(t.boardId)],
);

export const boardPairings = pgTable('board_pairings', {
  id: pk(),
  code: text('code').notNull().unique(),
  pollSecretHash: text('poll_secret_hash').notNull(),
  boardId: uuid('board_id').references(() => boards.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

/** Tahtayı kim, ne zaman açtı ya da kilitledi (yalnızca idare görür; 30 gün saklanır) */
/**
 * Tahtanın günlük kullanım özeti (kullanım raporu): kişi bilgisi içermez, öğretim yılı boyunca saklanır. Dakikada bir
 * ders saatindeki tahtalar için o dersin "ders dakikası" ve açıksa "açık dakikası" artar; açılma sayısı açılışta artar.
 */
export const boardUsageDays = pgTable(
  'board_usage_days',
  {
    id: pk(),
    schoolId: schoolId(),
    boardId: uuid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    weekday: integer('weekday').notNull(),
    /** Ders saati numarası → { lesson: ders dakikası, open: açık dakika } */
    periods: jsonb('periods').$type<Record<string, { lesson: number; open: number }>>().notNull().default({}),
    opens: integer('opens').notNull().default(0),
  },
  (t) => [uniqueIndex('board_usage_days_uniq').on(t.boardId, t.date), index('board_usage_days_school_idx').on(t.schoolId, t.date)],
);

export const boardEvents = pgTable(
  'board_events',
  {
    id: pk(),
    schoolId: schoolId(),
    boardId: uuid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** unlock | lock | extend | auto-lock | offline-unlock | tamper */
    action: text('action').notNull(),
    /** Açanın sıfatı: lesson | cover | duty | admin | shared */
    via: text('via'),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [index('board_events_board_idx').on(t.boardId, t.createdAt)],
);

/** Tahtadan öğretmenin telefonuna dosya: yalnızca tahtayı açan öğretmene gider, 24 saat sonra silinir */
export const boardOutbox = pgTable(
  'board_outbox',
  {
    id: pk(),
    schoolId: schoolId(),
    boardId: uuid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    size: integer('size').notNull(),
    contentType: text('content_type').notNull(),
    data: bytea('data').notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('board_outbox_user_idx').on(t.userId, t.createdAt)],
);

/** Tahta arıza bildirimleri: öğretmen telefondan bildirir, tahta sorumlusu ya da idare "Giderildi" der */
/**
 * İdareden sınıfa çağrı (tahtada sağ altta kart, "Gördüm" ile kapanır). Tahtada öğrenci adı yazmaz: okul numarası
 * ve gideceği yer görünür; ad yalnızca dersteki öğretmenin bildirim kutusuna gider (KVKK). 2 dakikada görülmezse
 * "Görülmedi" sayılır. Kayıtlar gün sonunda silinir.
 */
export const boardCalls = pgTable(
  'board_calls',
  {
    id: pk(),
    schoolId: schoolId(),
    boardId: uuid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    classGroupId: uuid('class_group_id').references(() => classGroups.id, { onDelete: 'set null' }),
    /** student öğrenci çağır | note öğretmene not */
    kind: text('kind').$type<'student' | 'note'>().notNull(),
    schoolNo: text('school_no'),
    place: text('place'),
    note: text('note'),
    sentBy: uuid('sent_by').references(() => users.id, { onDelete: 'set null' }),
    /** Gönderilirken tahta açık ve bağlıydı */
    delivered: boolean('delivered').notNull().default(false),
    seenAt: timestamp('seen_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('board_calls_school_idx').on(t.schoolId, t.createdAt)],
);

/**
 * Dersi önceden hazırlama (tasarım 4A): öğretmen ders programındaki bir derse dosya ya da bağlantı ekler; o derste
 * tahtayı kendisi açınca tahtada "Bu ders için hazırladıklarınız" kartı çıkar. Görevlendirilen öğretmene ve internetsiz
 * kodla açılışa çıkmaz. Dosya board_files'ta durur ve ders gününün sonunda silinir (silinince hazırlık da silinir).
 */
export const lessonPreps = pgTable(
  'lesson_preps',
  {
    id: pk(),
    schoolId: schoolId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    classGroupId: uuid('class_group_id')
      .notNull()
      .references(() => classGroups.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    periodNo: integer('period_no').notNull(),
    kind: text('kind').$type<'file' | 'link'>().notNull(),
    name: text('name').notNull(),
    url: text('url'),
    fileId: uuid('file_id').references(() => boardFiles.id, { onDelete: 'cascade' }),
    /** Tahtaya gönderildi (aynı derste ikinci açılışta yeniden çıkmaz) */
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** Gönderildiği tahta: canlı bağlantı kaçırırsa tahta dakikalık durum bildiriminde yeniden alır */
    boardId: uuid('board_id').references(() => boards.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('lesson_preps_user_idx').on(t.userId, t.date, t.periodNo)],
);

/**
 * Tahtalara toplu kurulum ve ayar (tasarım 2A): katalogdan bir seçim (program, Wi-Fi, ana sayfa, kısayol). Wi-Fi şifresi
 * şifreli saklanır ve bütün tahtalar bitirince silinir. Tahta kurulumu kilitliyken ve ders dışındayken yapar.
 */
export const boardJobs = pgTable(
  'board_jobs',
  {
    id: pk(),
    schoolId: schoolId(),
    kind: text('kind').$type<'app' | 'package' | 'remove' | 'deb' | 'wifi' | 'homepage' | 'shortcut' | 'osupdate'>().notNull(),
    params: jsonb('params').$type<Record<string, string>>().notNull(),
    /** Listede görünen kısa açıklama (ör. "GeoGebra", "Okul-WiFi"); şifre içermez */
    label: text('label').notNull(),
    /** Hedef: bütün tahtalar (null) ya da bir kat */
    floor: text('floor'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('board_jobs_school_idx').on(t.schoolId, t.createdAt)],
);

export const boardJobResults = pgTable(
  'board_job_results',
  {
    jobId: uuid('job_id')
      .notNull()
      .references(() => boardJobs.id, { onDelete: 'cascade' }),
    boardId: uuid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    status: text('status').$type<'pending' | 'done' | 'failed'>().notNull().default('pending'),
    error: text('error'),
    /** Başarılı kurulumun özeti (Pardus güncellemesi: kurulan paket sayısı, süre, yeniden başlatma) */
    note: text('note'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.boardId] }), index('board_job_results_board_idx').on(t.boardId, t.status)],
);

/**
 * Tahtaya kurulacak .deb dosyaları. Okulun yüklediği (schoolId dolu) ya da platformun doğrulayıp listeye koyduğu
 * (schoolId boş). Dosya veritabanında 1 MB'lık parçalar hâlinde durur (kalıcı diski olmayan kurulumlar da çalışsın);
 * okulun dosyası bütün tahtalar bitirince ya da 14 gün kullanılmazsa silinir.
 */
export const boardDebs = pgTable(
  'board_debs',
  {
    id: pk(),
    schoolId: uuid('school_id').references(() => schools.id, { onDelete: 'cascade' }),
    /** Listede görünen ad (platform listesinde programın adı; okulda dosya adı) */
    name: text('name').notNull(),
    hint: text('hint'),
    /** Paket adı ve sürümü: okulda tahtadaki denemeden, platformda yükleyenin yazdığı */
    pkg: text('pkg'),
    version: text('version'),
    fileName: text('file_name').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    /** Tahtadaki denemenin sonucu (okulun dosyası) */
    inspection: jsonb('inspection').$type<Record<string, unknown>>(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('board_debs_school_idx').on(t.schoolId, t.createdAt)],
);

export const boardDebChunks = pgTable(
  'board_deb_chunks',
  {
    debId: uuid('deb_id')
      .notNull()
      .references(() => boardDebs.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    data: bytea('data').notNull(),
  },
  (t) => [primaryKey({ columns: [t.debId, t.seq] })],
);

export const boardFaults = pgTable(
  'board_faults',
  {
    id: pk(),
    schoolId: schoolId(),
    boardId: uuid('board_id')
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    /** pen kalem / dokunmatik | display görüntü | sound ses | power açılmıyor | network internet | other */
    category: text('category').$type<'pen' | 'display' | 'sound' | 'power' | 'network' | 'other'>().notNull(),
    note: text('note'),
    reportedBy: uuid('reported_by').references(() => users.id, { onDelete: 'set null' }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    /** Tahtanın kendi testi (bildirim anında açık ve bağlıysa): donanım durumu ve servis bilgisi, kişisel veri yok */
    diagnosis: jsonb('diagnosis').$type<{ checks: BoardFaultChecks; device: BoardDevice }>(),
    diagnosedAt: timestamp('diagnosed_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('board_faults_school_idx').on(t.schoolId, t.createdAt)],
);

/** Kullanılmış karekod nonce'ları (aynı karekod ikinci kez kabul edilmez); süresi geçince silinir */
export const boardNonces = pgTable('board_nonces', {
  nonce: text('nonce').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export const displayPairings = pgTable('display_pairings', {
  id: pk(),
  code: text('code').notNull().unique(),
  pollSecretHash: text('poll_secret_hash').notNull(),
  /** TV uygulamasının cihaz kimliğinin özeti (HMAC); tarayıcıdan açılan panoda yok */
  deviceHash: text('device_hash'),
  screenId: uuid('screen_id').references(() => screens.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: pk(),
    schoolId: schoolId(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    summary: text('summary'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_logs_school_idx').on(t.schoolId, t.createdAt)],
);

/**
 * Web'den kayıt başvurusu. E-posta doğrulanınca (ya da e-posta gönderilemiyorsa platform yöneticisi onaylayınca)
 * okul deneme paketiyle açılır ve başvuran okul müdürü olur.
 */
export const signups = pgTable(
  'signups',
  {
    id: pk(),
    institutionCode: text('institution_code'),
    /** Kayıt sırasında bulunan deneme kötüye kullanımı işaretleri; doluysa okul onaya düşer */
    flags: jsonb('flags').$type<TrialFlag[]>().notNull().default([]),
    schoolName: text('school_name').notNull(),
    city: text('city').notNull(),
    district: text('district'),
    schoolType: text('school_type').notNull(),
    ownerName: text('owner_name').notNull(),
    email: text('email').notNull(),
    phone: encryptedText('phone').notNull(),
    passwordHash: text('password_hash').notNull(),
    marketingConsent: boolean('marketing_consent').notNull().default(false),
    requestedPlan: text('requested_plan').$type<'basic' | 'pro'>(),
    /** Kayıtta onaylanan Veri İşleme Sözleşmesi sürümü */
    dpaVersion: integer('dpa_version'),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    schoolId: uuid('school_id').references(() => schools.id, { onDelete: 'set null' }),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('signups_email_idx').on(t.email)],
);

/** Kullanıcı daveti: e-postadaki tek kullanımlık bağlantıyla kişi şifresini kendisi belirler */
export const userInvites = pgTable(
  'user_invites',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    schoolId: schoolId(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('user_invites_user_idx').on(t.userId)],
);

/**
 * Öğretmen hesabı açma (katılım). İki yol:
 * - code: yetkili öğretmene tek kullanımlık giriş kodu verir (15 dk); öğretmen kodla başlar, hesap hemen açılır.
 * - meeting: toplantıda okulun QR'ı okutulur, öğretmen kadrodan adını seçer; hesap yetkili onaylayınca açılır.
 * Her iki yolda da öğretmen e-postasını (doğrulama koduyla) ve şifresini kendisi girer.
 */
export const enrollments = pgTable(
  'enrollments',
  {
    id: pk(),
    schoolId: schoolId(),
    teacherId: uuid('teacher_id').references(() => teachers.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'code' | 'meeting'>().notNull(),
    role: text('role').$type<'admin' | 'editor'>().notNull().default('editor'),
    permissions: jsonb('permissions').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** Tek kullanımlık giriş kodunun özeti (yalnızca code) */
    codeHash: text('code_hash'),
    codeExpiresAt: timestamp('code_expires_at', { withTimezone: true }),
    /** Kod girildikten sonra adımları sürdüren geçici anahtarın özeti */
    stepHash: text('step_hash'),
    stepExpiresAt: timestamp('step_expires_at', { withTimezone: true }),
    email: text('email'),
    emailCodeHash: text('email_code_hash'),
    emailCodeExpiresAt: timestamp('email_code_expires_at', { withTimezone: true }),
    emailCodeTries: integer('email_code_tries').notNull().default(0),
    passwordHash: text('password_hash'),
    /** Hesap zaten varsa (başka okuldan) bu kullanıcıya üyelik eklenir */
    existingUserId: uuid('existing_user_id').references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').$type<'waiting' | 'pending' | 'done' | 'cancelled'>().notNull().default('waiting'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('enrollments_school_idx').on(t.schoolId, t.status), index('enrollments_code_idx').on(t.codeHash), index('enrollments_step_idx').on(t.stepHash)],
);

/** Toplantı QR'ı: okulun öğretmenlerinin kendi hesabını açmak için okuttuğu süreli bağlantı */
export const joinLinks = pgTable(
  'join_links',
  {
    id: pk(),
    schoolId: schoolId(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('join_links_school_idx').on(t.schoolId)],
);

/**
 * Platform geneli ayarlar (anahtar → değer). Ör. "mail": panelden girilen e-posta gönderim ayarı;
 * API anahtarı JWT_SECRET'tan türetilen anahtarla şifreli saklanır.
 */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: updatedAt(),
});

/**
 * Sınav hatırlatması: telefon, hatırlatmayı kendinde kurduğunu bildirir (anahtar + sınav + an). Sunucu teneffüs
 * başında yalnızca kurmamış telefonlara bildirim gönderir: çift bildirim olmaz, uygulamayı açmamış öğretmen de alır.
 */
export const examReminderAcks = pgTable(
  'exam_reminder_acks',
  {
    token: text('token').notNull(),
    examId: uuid('exam_id')
      .notNull()
      .references(() => examSchedule.id, { onDelete: 'cascade' }),
    notifyAt: timestamp('notify_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.token, t.examId] })],
);

/** Sunucudan gönderilmiş sınav hatırlatmaları (aynı an için bir kez) */
export const examRemindersSent = pgTable(
  'exam_reminders_sent',
  {
    examId: uuid('exam_id')
      .notNull()
      .references(() => examSchedule.id, { onDelete: 'cascade' }),
    notifyAt: timestamp('notify_at', { withTimezone: true }).notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.examId, t.notifyAt] })],
);

/**
 * Tanıtım sitesinin iletişim formundan gelen talepler (okula bağlı değildir; yalnızca platform yöneticisi görür).
 * KVKK: yanıtlanan talepler 1 yıl, yanıtlanmayanlar 2 yıl sonra kendiliğinden silinir (runContactRetention).
 */
export const contactRequests = pgTable(
  'contact_requests',
  {
    id: pk(),
    topic: text('topic').$type<'demo' | 'quote' | 'question'>().notNull(),
    name: text('name').notNull(),
    role: text('role').notNull(),
    school: text('school').notNull(),
    city: text('city').notNull(),
    email: text('email').notNull(),
    phone: encryptedText('phone'),
    preferredTime: text('preferred_time'),
    message: text('message').notNull(),
    status: text('status').$type<'new' | 'done'>().notNull().default('new'),
    handledAt: timestamp('handled_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('contact_requests_created_idx').on(t.createdAt)],
);

/**
 * Var olan bir hesabı okula ekleme isteği: üyelik, kişi kendi e-postasına giden bağlantıdan onaylayınca açılır.
 * role 'owner' ise onayla birlikte müdürlük devredilir (keep: eski müdür kalır ya da çıkar).
 */
export const membershipRequests = pgTable(
  'membership_requests',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    schoolId: schoolId(),
    role: text('role').$type<'owner' | 'admin' | 'editor'>().notNull(),
    permissions: jsonb('permissions').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    teacherId: uuid('teacher_id').references(() => teachers.id, { onDelete: 'cascade' }),
    keep: text('keep').$type<'admin' | 'leave'>(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('membership_requests_user_school_uq').on(t.userId, t.schoolId)],
);

/** Platform yöneticisinin istediği müdür değişikliği: 48 saat bekler; okul müdürü bu sürede itiraz edebilir */
export const ownerChanges = pgTable('owner_changes', {
  id: pk(),
  schoolId: schoolId().unique(),
  email: text('email').notNull(),
  fullName: text('full_name').notNull(),
  keep: text('keep').$type<'admin' | 'leave'>().notNull(),
  /** Müdüre giden e-postadaki itiraz bağlantısı */
  tokenHash: text('token_hash').notNull().unique(),
  requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
  effectiveAt: timestamp('effective_at', { withTimezone: true }).notNull(),
  objectedAt: timestamp('objected_at', { withTimezone: true }),
  createdAt: createdAt(),
});
