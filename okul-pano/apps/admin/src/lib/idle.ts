/**
 * Hareketsizlik ölçümü (panel kilidi). Son işlem zamanı bütün sekmelerde ortaktır: bir sekmede çalışan kişi diğer
 * sekmede kilitlenmez. Sekme ya da bilgisayar kapanıp açılınca da süre buradan anlaşılır. Asıl güvence sunucudadır.
 */
export const IDLE_MS = 30 * 60_000;
/** Çalışan kişinin oturumu en geç bu aralıkla yenilenir (sunucu 45 dakikadır yenilenmeyeni kilitli sayar) */
export const KEEP_ALIVE_MS = 10 * 60_000;
const ACTIVITY_KEY = 'okulpano.admin.activity';
export const LOCK_KEY = 'okulpano.admin.lock';

let memory = 0;
let written = 0;

export function lastActivity(): number {
  try {
    return Math.max(memory, Number(localStorage.getItem(ACTIVITY_KEY)) || 0);
  } catch {
    return memory;
  }
}

export function noteActivity(now = Date.now()): void {
  memory = now;
  // Her fare hareketinde depoya yazılmaz
  if (now - written < 5000) return;
  written = now;
  try {
    localStorage.setItem(ACTIVITY_KEY, String(now));
  } catch {
    /* depo kapalıysa yalnızca bu sekme ölçülür */
  }
}

/** Kayıtlı süre dolmuş mu? Hiç kayıt yoksa bilinmez (sunucu karar verir) */
export const isIdle = (now = Date.now()) => {
  const last = lastActivity();
  return last > 0 && now - last >= IDLE_MS;
};

/** Diğer sekmelere haber: kilitlendi, açıldı, çıkış yapıldı */
export function tellTabs(state: 'locked' | 'open' | 'out'): void {
  try {
    localStorage.setItem(LOCK_KEY, `${state}:${Date.now()}`);
  } catch {
    /* yok say */
  }
}
