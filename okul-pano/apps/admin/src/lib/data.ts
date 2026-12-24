import type { AnnouncementDesign, BoardLayout, Feature, Period, SchoolSettings, ScreenDisplay } from '@okulpano/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api.ts';
import type { InternshipAccess } from './nav.ts';
import { useAuth } from './auth.tsx';
import { useToast } from '../components/Toast.tsx';

/* ---------- Kayıt tipleri (API yanıtları) ---------- */

interface Base {
  id: string;
  schoolId: string;
  createdAt: string;
  updatedAt: string;
}

export interface Announcement extends Base {
  kind: 'image' | 'video' | 'text' | 'design';
  title: string;
  /** Hazır şablonla hazırlanan duyuru */
  design: AnnouncementDesign | null;
  /** Yalnızca bu panolarda (null: bütün panolar) */
  screenIds: string[] | null;
  showOnScreens?: boolean;
  showOnBoards?: boolean;
  schedule: AnnouncementSchedule | null;
  approvalStatus: 'approved' | 'pending' | 'rejected';
  reviewNote: string | null;
  createdBy: string | null;
  createdByName: string | null;
  body: string | null;
  imageUrl: string | null;
  youtubeUrl: string | null;
  durationSec: number | null;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  sortOrder: number;
}
export interface AnnouncementSchedule {
  days: number[];
  from: string | null;
  to: string | null;
  phase: 'any' | 'break' | 'lesson';
}
export interface TickerItem extends Base {
  text: string;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  sortOrder: number;
}
export interface Exam extends Base {
  title: string;
  examAt: string;
  isActive: boolean;
  sortOrder: number;
}
export interface Teacher extends Base {
  fullName: string;
  branchId: string | null;
  titleId: string | null;
  /** Listeden gelen adlar (salt okunur) */
  branch: string | null;
  title: string | null;
  /** İletişim (yalnızca kadro ya da kullanıcı yönetimi yetkisi olana dolu gelir) */
  email: string | null;
  phone: string | null;
  isActive: boolean;
}
/** Branş ya da ünvan listesinin bir öğesi */
export interface TeacherOption {
  id: string;
  name: string;
  teacherCount: number;
}
export interface ClassGroup extends Base {
  name: string;
  /** Gözlem düzeyi; boşsa sınıf adından anlaşılır */
  level: 'primary' | 'middle' | 'high' | null;
  sortOrder: number;
  /** Zil hesabına katılmaz: günün ders sayısını belirlemez (ör. özel eğitim) */
  bellExempt: boolean;
  /** İkili öğretimde vardiyası (boş: sabahçı) */
  shift: 'morning' | 'afternoon' | null;
  /** Sınıf rehber öğretmeni */
  advisorTeacherId: string | null;
}
export interface Duty extends Base {
  /** YYYY-AA */
  month: string;
  weekday: number;
  area: string;
  teacherId: string;
  sortOrder: number;
}
export interface Leave extends Base {
  teacherId: string;
  startDate: string;
  endDate: string;
  note: string | null;
  /** Öğretmenin mobil uygulamadan bildirdiği izin onay bekler */
  approvalStatus: 'approved' | 'pending' | 'rejected';
}
export interface Student extends Base {
  /** Okul numarası: okul içinde benzersiz */
  schoolNo: string;
  fullName: string;
  classGroupId: string | null;
  birthDate: string;
  /** e-Okul sınıf listesindeki sıra numarası (S.No) */
  listNo: number | null;
  /** İdarenin belirlediği durum: sürekli devamsız ya da okuldan ayrıldı (bütün kullanıcıları etkiler) */
  status?: 'active' | 'absent' | 'left';
}
export interface BellSchedule extends Base {
  name: string;
  weekdays: number[];
  periods: Period[];
  sortOrder: number;
  /** "eokul": e-Okul PDF'indeki saatlerden */
  source: string | null;
  /** "N derslik gün": günün ders sayısı N olunca seçilir */
  lessonCount: number | null;
  /** İkili öğretimde vardiya (boş: sabahçı) */
  shift: 'morning' | 'afternoon' | null;
  /** Sınıfa özel düzen: yalnızca bu sınıflar (boş: okul geneli) */
  classIds?: string[] | null;
}
export interface TimetableEntry extends Base {
  weekday: number;
  periodNo: number;
  classGroupId: string;
  teacherId: string | null;
  subject: string;
  /** Dal ya da grup (aynı saatte sınıfın bölümleri farklı ders görüyorsa) */
  groupLabel: string | null;
}
export interface Screen {
  id: string;
  name: string;
  location: string | null;
  lastSeenAt: string | null;
  online: boolean;
  hasKey: boolean;
  /** Bu panoya özel düzen; null ise okulun varsayılanı */
  layout: BoardLayout | null;
  /** Ekran biçimi: yatay / dikey, yalnızca duyurular, video duvarı */
  display: ScreenDisplay;
  /** Panonun bildirdiği anlık durum (gösterilen içerik, duraklatma, uyku) */
  live?: { slideIndex: number; slideCount: number; slideTitle: string | null; paused: boolean; sleeping: boolean; mode: string; webview?: number | null; lite?: boolean; power?: 'noadmin' | 'untested' | 'ok' | 'failed' | null } | null;
  createdAt: string;
}
export interface School {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  timezone: string;
  city: string | null;
  /** MEB kurum kodu (6 hane) */
  institutionCode?: string | null;
  latitude: number | null;
  longitude: number | null;
  settings: SchoolSettings;
  plan: 'trial' | 'basic' | 'pro';
  /** Açık özellikler (paket + okula özel istisna); kapalılar menüde kilitli görünür */
  features?: Record<Feature, boolean>;
  maxScreens: number;
  isActive: boolean;
  trialEndsAt: string | null;
  /** Aboneliğin kapatıldığı an (onay bekleyen okulda boş) */
  closedAt?: string | null;
  /** Ücretli paketin eğitim yılı ve bitişi (takvim açıklanmadıysa bitiş boş) */
  planYear?: number | null;
  planEndsAt?: string | null;
  /** Üyelik bittiyse verilerin silineceği an */
  purgeAt?: string | null;
  /** İlk giriş sorusu: 'pending' iken örnek veri sorulur */
  onboarding: 'pending' | 'sample' | 'empty' | null;
  /** Platform desteğinin okul verilerine erişebileceği son an (KVKK; okul yöneticisi verir) */
  supportAccessUntil: string | null;
  /** Okul adına onaylanan Veri İşleme Sözleşmesi sürümü (güncel değilse müdüre onay şeridi çıkar) */
  dpaVersion?: number | null;
  dpaAcceptedAt?: string | null;
  hasSampleData: boolean;
}

/* ---------- Kancalar ---------- */

export function useSchoolPath(resource = ''): string {
  const { schoolId } = useAuth();
  return `/api/schools/${schoolId}${resource ? `/${resource}` : ''}`;
}

/** Mesleki eğitimde kişinin yeri (yönetim, işaretli koordinatör, alan şefi); kararı sunucu verir. Paket kapalıysa sorulmaz. */
export function useInternshipAccess(enabled = true) {
  const { schoolId } = useAuth();
  const path = useSchoolPath('internship/access');
  const open = useFeature('internship');
  return useQuery({
    queryKey: [schoolId, 'internship', 'access'],
    queryFn: () => api<InternshipAccess>(path),
    enabled: Boolean(schoolId) && enabled && open,
  });
}

/** Özellik okulun paketinde açık mı (okul bilgisi gelene kadar açık sayılır; asıl koruma sunucudadır) */
export function useFeature(feature: Feature): boolean {
  const school = useSchool();
  return school.data?.features?.[feature] ?? true;
}

/** Okul kapsamlı liste sorgusu */
export function useList<T>(resource: string, opts: { refetchInterval?: number } = {}) {
  const { schoolId } = useAuth();
  const path = useSchoolPath(resource);
  return useQuery({
    queryKey: [schoolId, resource],
    queryFn: () => api<T[]>(path),
    enabled: Boolean(schoolId),
    refetchInterval: opts.refetchInterval,
  });
}

export function useSchool() {
  const { schoolId } = useAuth();
  const path = useSchoolPath();
  return useQuery({ queryKey: [schoolId, 'school'], queryFn: () => api<School>(path), enabled: Boolean(schoolId) });
}

/** Standart CRUD işlemleri; başarıda listeyi tazeler ve bildirim gösterir. */
export function useResource<T extends { id: string }>(
  resource: string,
  label: string,
  /** Kayıttan sonra gösterilecek özel mesaj (ör. "Duyuru onaya gönderildi") */
  savedMessage?: (saved: T, isNew: boolean) => string | null,
) {
  const { schoolId } = useAuth();
  const path = useSchoolPath(resource);
  const qc = useQueryClient();
  const toast = useToast();
  const invalidate = () => qc.invalidateQueries({ queryKey: [schoolId, resource] });

  const create = useMutation({
    mutationFn: (body: unknown) => api<T>(path, { method: 'POST', body }),
    onSuccess: (saved) => {
      void invalidate();
      toast.success(savedMessage?.(saved, true) ?? `${label} eklendi`);
    },
  });
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) => api<T>(`${path}/${id}`, { method: 'PUT', body }),
    onSuccess: (saved) => {
      void invalidate();
      toast.success(savedMessage?.(saved, false) ?? `${label} güncellendi`);
    },
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: { isActive?: boolean; sortOrder?: number } }) =>
      api<T>(`${path}/${id}`, { method: 'PATCH', body }),
    onSuccess: () => void invalidate(),
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`${path}/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void invalidate();
      toast.success(`${label} silindi`);
    },
    onError: (e) => toast.error(e.message),
  });
  const reorder = useMutation({
    mutationFn: (ids: string[]) => api(`${path}/reorder`, { method: 'POST', body: { ids } }),
    onSuccess: () => void invalidate(),
    onError: (e) => toast.error(e.message),
  });
  return { create, update, patch, remove, reorder, invalidate };
}

export function nameMap<T extends { id: string }>(rows: T[] | undefined, pick: (r: T) => string): Map<string, string> {
  return new Map((rows ?? []).map((r) => [r.id, pick(r)]));
}

export interface Achievement extends Base {
  kind: 'month' | 'achievement';
  name: string;
  className: string | null;
  title: string;
  description: string | null;
  photoUrl: string | null;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  showCard: boolean;
  showSlide: boolean;
  sortOrder: number;
}
export interface SchoolEvent extends Base {
  title: string;
  organizer: string | null;
  date: string;
  time: string | null;
  place: string | null;
  isActive: boolean;
}
export interface Book extends Base {
  title: string;
  author: string;
  coverUrl: string | null;
  note: string | null;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  sortOrder: number;
}
