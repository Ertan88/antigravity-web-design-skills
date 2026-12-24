/*
 * Abonelik ve deneme süresi. Deneme paketindeki okulun süresi dolunca panel salt okunur olur ve panolar
 * içerik yerine "abonelik sona erdi" ekranı gösterir. Ücretli paket (Temel, Profesyonel) ders yılının
 * son gününden sonraki ilk pazartesi biter (planEndFor), sonrası denemeyle aynıdır; ödeme ve yenileme platform yöneticisinin panelinden yönetilir.
 */

export const TRIAL_REMINDER_DAYS = [7, 3, 1, 0] as const;

export interface TrialStatus {
  expired: boolean;
  /** Bitişe kalan gün (bugün bitiyorsa 0) */
  daysLeft: number;
  endsAt: string;
}

/** Deneme paketinde değilse ya da bitiş tarihi yoksa null */
export function trialStatus(
  school: { plan: string; trialEndsAt: string | Date | null | undefined },
  now: number = Date.now(),
): TrialStatus | null {
  if (school.plan !== 'trial' || !school.trialEndsAt) return null;
  const end = school.trialEndsAt instanceof Date ? school.trialEndsAt.getTime() : Date.parse(school.trialEndsAt);
  if (Number.isNaN(end)) return null;
  const ms = end - now;
  return { expired: ms <= 0, daysLeft: Math.max(0, Math.ceil(ms / 86400_000)), endsAt: new Date(end).toISOString() };
}

const ISTANBUL_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayNo = (ms: number) => Date.parse(`${ISTANBUL_DAY.format(new Date(ms))}T00:00:00Z`) / 86400_000;

/** Ücretli paketin bitişi: ders yılının son gününden (karne) sonraki ilk pazartesinin sonu, Türkiye saatiyle */
export function planEndFor(lessonsEnd: string): Date {
  const day = new Date(`${lessonsEnd}T12:00:00Z`);
  const add = (8 - day.getUTCDay()) % 7 || 7;
  const monday = new Date(day.getTime() + add * 86400_000).toISOString().slice(0, 10);
  return new Date(`${monday}T23:59:59+03:00`);
}

/** Ücretli pakette kalan süre (takvim günü; son gün 0). Denemede ya da bitişi henüz belli olmayan pakette null */
export function planStatus(school: { plan: string; planEndsAt?: string | Date | null }, now: number = Date.now()): TrialStatus | null {
  if (school.plan === 'trial' || !school.planEndsAt) return null;
  const end = new Date(school.planEndsAt).getTime();
  if (Number.isNaN(end)) return null;
  return { expired: end <= now, daysLeft: Math.max(0, dayNo(end) - dayNo(now)), endsAt: new Date(end).toISOString() };
}

/** Son hafta uyarı penceresi (web ve mobilde aynı metin) */
export const planEndTitle = (daysLeft: number) => (daysLeft === 0 ? 'Aboneliğiniz bugün bitiyor' : daysLeft === 1 ? 'Aboneliğiniz yarın bitiyor' : `Aboneliğinizin bitmesine ${daysLeft} gün kaldı`);

/** Üyeliği biten okulun verileri kaç gün sonra silinir; son hatırlatma kaç gün önce gider */
export const PURGE_DAYS = 30;
/**
 * Silme tarihi. Süresi dolan ücretli pakette (yaz tatili başı) paketin bitişinden sonraki 31 Ekim: okul eylülde
 * yenilerse verisi durur. Denemede ve kapatılan abonelikte haberden 30 gün sonra. Hiçbirinde 30 günden erken değildir.
 */
export function purgeDateFor(school: { plan: string; planEndsAt?: string | Date | null }, now: number = Date.now()): Date {
  const soonest = now + PURGE_DAYS * 86400_000;
  const plan = planStatus(school, now);
  if (!plan?.expired) return new Date(soonest);
  const end = Date.parse(plan.endsAt);
  const year = new Date(end).getUTCFullYear();
  const oct31 = (y: number) => Date.parse(`${y}-10-31T12:00:00+03:00`);
  return new Date(Math.max(soonest, oct31(year) > end ? oct31(year) : oct31(year + 1)));
}
/** Son hafta uyarı penceresinde "yenilenmezse" listesi */
export const PLAN_END_EFFECTS = [
  { text: 'Panel salt okunur olur' },
  { text: 'Panolarda içerik gösterilmez' },
  { text: 'Akıllı tahtalar kilitlenmez' },
  { text: "Bütün veriler 31 Ekim'de kalıcı olarak silinir" },
];
export const PURGE_WARN_DAYS = 7;

/**
 * Üyelik bitti mi: abonelik kapatıldı ('closed'), deneme süresi ('trial') ya da ücretli paketin süresi
 * doldu ('plan'). Onay bekleyen yeni okul da
 * kapalıdır ama hiç kapatılmamıştır (closedAt boş); üyeliği bitmiş sayılmaz.
 */
export function membershipEnd(
  school: { plan: string; trialEndsAt: string | Date | null | undefined; planEndsAt?: string | Date | null; isActive: boolean; closedAt?: string | Date | null },
  now: number = Date.now(),
): 'closed' | 'trial' | 'plan' | null {
  if (!school.isActive) return school.closedAt ? 'closed' : null;
  if (planStatus(school, now)?.expired) return 'plan';
  return trialStatus(school, now)?.expired ? 'trial' : null;
}

/** Bir sonraki hatırlatma eşiği: kalan güne göre gönderilmesi gereken en küçük eşik (yoksa null) */
export function dueTrialReminder(status: TrialStatus | null, lastSent: number | null): number | null {
  if (!status) return null;
  const due = status.expired ? 0 : TRIAL_REMINDER_DAYS.filter((d) => status.daysLeft <= d).at(-1);
  if (due === undefined) return null;
  return lastSent === null || lastSent > due ? due : null;
}

/** "Örnek Anadolu Lisesi" -> "ornek-anadolu-lisesi" (Türkçe harfler sadeleşir) */
export function slugify(text: string): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', i̇: 'i', ö: 'o', ş: 's', ü: 'u' };
  return text
    .toLocaleLowerCase('tr-TR')
    .replace(/[çğıöşü]|i̇/g, (c) => map[c] ?? c)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}
