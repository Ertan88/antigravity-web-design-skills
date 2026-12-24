import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import * as schema from '../db/schema.ts';

/*
 * Okula ait bütün tabloların tek listesi: okul yedeği (geri yüklenebilir ZIP) ve "Verileri indir" (KVKK, okunur dosya)
 * buradan çalışır. Okul kimliği taşıyan yeni bir tablo eklenince ya SCHOOL_DATA'ya ya da NOT_COPIED'a nedeniyle yazılır;
 * yazılmazsa test (school-tables.test.ts) kırılır.
 */

export type SchoolTable = PgTable & { schoolId: PgColumn };

export interface SchoolData {
  name: string;
  table: SchoolTable;
  /** Yedeğe girer ve geri yüklenir */
  backup: boolean;
  /** Verileri indir dosyasında çıkarılan gizli sütunlar (anahtar, şifre özeti, internet adresi) */
  secret?: string[];
}

/** Bağımlılık sırasıyla (önce başvurulan). Geri yüklemede silme bunun tersi sırayla yapılır. */
export const SCHOOL_DATA: SchoolData[] = [
  { name: 'branslar', table: schema.teacherBranches, backup: true },
  { name: 'unvanlar', table: schema.teacherTitles, backup: true },
  { name: 'ogretmenler', table: schema.teachers, backup: true },
  { name: 'siniflar', table: schema.classGroups, backup: true },
  { name: 'isletmeler', table: schema.businesses, backup: true },
  { name: 'ogrenciler', table: schema.students, backup: true },
  { name: 'stajDonemleri', table: schema.internshipPeriods, backup: true },
  { name: 'stajDevam', table: schema.internshipMarks, backup: true },
  { name: 'nobetler', table: schema.duties, backup: true },
  { name: 'nobetciMudurYardimcilari', table: schema.dutySupervisors, backup: true },
  { name: 'nobetGorevlendirmeleri', table: schema.dutySubstitutions, backup: true },
  { name: 'tasimaliGorevliler', table: schema.transportDuties, backup: true },
  { name: 'izinler', table: schema.teacherLeaves, backup: true },
  { name: 'dersGorevlendirmeleri', table: schema.lessonCovers, backup: true },
  { name: 'tatiller', table: schema.schoolHolidays, backup: true },
  { name: 'sinavlar', table: schema.exams, backup: true },
  { name: 'sinavTakvimi', table: schema.examSchedule, backup: true },
  { name: 'basarilar', table: schema.achievements, backup: true },
  { name: 'etkinlikler', table: schema.schoolEvents, backup: true },
  { name: 'kitaplar', table: schema.books, backup: true },
  { name: 'duyurular', table: schema.announcements, backup: true },
  { name: 'kayanYazi', table: schema.tickerItems, backup: true },
  { name: 'zilCizelgeleri', table: schema.bellSchedules, backup: true },
  { name: 'zilDegisiklikleri', table: schema.bellOverrides, backup: true },
  { name: 'dersProgrami', table: schema.timetableEntries, backup: true },
  { name: 'gozlemKriterleri', table: schema.conductCriteria, backup: true },
  { name: 'gozlemKayitlari', table: schema.conductEntries, backup: true },
  { name: 'ayinOgrencisi', table: schema.conductAwards, backup: true },
  { name: 'rehberlikUyarilari', table: schema.conductAlerts, backup: true },
  { name: 'listedenCikarilanlar', table: schema.conductHidden, backup: true },
  { name: 'okulSorunlari', table: schema.schoolIssues, backup: true },
  { name: 'katPlani', table: schema.boardPlanAreas, backup: true },
  // Cihazlar kendi anahtarlarıyla bağlıdır; geri yükleme bunları değiştirmez
  { name: 'tahtalar', table: schema.boards, backup: false, secret: ['tokenHash', 'secret', 'grubHash', 'lastIp'] },
  { name: 'tahtaArizalari', table: schema.boardFaults, backup: false },
  { name: 'tahtaKayitlari', table: schema.boardEvents, backup: false },
  { name: 'panolar', table: schema.screens, backup: false, secret: ['tokenHash', 'lastIp'] },
  { name: 'etkinlikGecmisi', table: schema.auditLogs, backup: false },
];

/** Okul kimliği taşıyan ama ne yedeğe ne de dışa aktarmaya giren tablolar ve nedeni */
export const NOT_COPIED = new Map<PgTable, string>([
  [schema.memberships, 'Hesaplar geri yüklemede değişmez; dışa aktarmada kullanıcı listesi olarak ayrıca yazılır'],
  [schema.storedFiles, 'Görseller dosya olarak ayrıca eklenir'],
  [schema.supportTickets, 'Platformla yazışma okulun kaydı değildir; yedekle geri alınmaz'],
  [schema.announcementDrafts, 'Kişinin yarım kalan taslağı'],
  [schema.lessonPreps, 'Tek derslik hazırlık; dosyasıyla birlikte dersten sonra silinir'],
  [schema.internshipReceipts, 'Dekontlar 30 gün sonra silinir; yalnızca koordinatör görür, müdürün indirdiği dosyaya girmez'],
  [schema.revokedScreenTokens, 'Cihaz anahtarı kaydı'],
  [schema.widgetTokens, 'Telefon anahtarı'],
  [schema.notifications, 'Kişilerin bildirim kutusu'],
  [schema.boardEnrollKeys, 'Tahta kurulum anahtarı'],
  [schema.boardFiles, 'Tahtaya gönderilen geçici dosya'],
  [schema.boardPairings, 'Eşleştirme anı'],
  [schema.boardUsageDays, 'Kişi bilgisi içermeyen kullanım özeti'],
  [schema.boardOutbox, 'Tahtadan gelen geçici dosya'],
  [schema.boardCalls, 'Günlük çağrı'],
  [schema.boardJobs, 'Tahta işi'],
  [schema.boardDebs, 'Program dosyası'],
  [schema.trialMarks, 'Deneme süresinin yinelenmesini önleyen platform kaydı'],
  [schema.signups, 'Kayıt başvurusu platformundur'],
  [schema.userInvites, 'Tek kullanımlık bağlantı'],
  [schema.enrollments, 'Hesap açma isteği'],
  [schema.joinLinks, 'Katılım bağlantısı'],
  [schema.membershipRequests, 'Bekleyen üyelik onayı'],
  [schema.ownerChanges, 'Bekleyen müdür değişikliği'],
]);
