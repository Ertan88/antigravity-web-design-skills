import { computeBellStatus } from '@okulpano/shared';
import { inArray, isNotNull } from 'drizzle-orm';
import type { AppDeps } from '../context.ts';
import { boards, schools } from '../db/schema.ts';
import { effectiveChannel } from '../routes/boardReleases.ts';
import { latestRelease, versionLess } from '../routes/boards/common.ts';
import { activeExam, boardDay, boardHub, type Board } from './boards.ts';

/*
 * Eski sürümdeki tahtalara güncelleme hatırlatması. Tahta programı yeni sürüme kendisi bakar, ama 0.12.8'den eski
 * sürümler güncellemeye 10 dakikada bir bakar ve yalnızca teneffüsün ilk dakikalarında kurar; zil düzeni 10 dakikanın
 * katıysa bakış her gün aynı dakikaya düşer ve tahta hiç güncellenemez. Sunucu bu yüzden çevrimiçi, kilitli ve eski
 * sürümdeki tahtaya birkaç dakikada bir "güncelle" der; tahta kendi kuralına göre (sınavda, dersin ilk 5 dakikasında kurmaz; 0.20.0'dan eskisi açıkken de kurmaz)
 * uygun ilk anda kurar.
 */

/** İki hatırlatma arası */
export const NUDGE_EVERY_MS = 3 * 60_000;
/** Kurulum olmadıysa (indirme, imza) yeniden denemeden önce beklenir: paket boşuna indirilip durmasın */
const FAILED_WAIT_MS = 30 * 60_000;
/** Kurulum sürüyorsa beklenir */
const INSTALLING_WAIT_MS = 10 * 60_000;

const lastNudge = new Map<string, number>();

/*
 * Boş plan yolu (yalnızca 0.12.8'den eski tahta): eski sürüm ders saatinde hiç kurmaz. Kilitli tahtada dersin ilk
 * 5 dakikası geçtiyse sunucu tahtaya kısa bir süre zilsiz (ders yok) plan verir, sonra "güncelle" der; tahta
 * "ders yok" sanıp kurar. Süre dolunca gerçek plan yeniden gönderilir. Boş planda oturum temizliği kapalıdır
 * (tahta "gün bitti" sanıp açık hesapları kapatmasın); kilit, sınav ve acil durum gerçek plandaki gibidir.
 */
export const EMPTY_PLAN_BELOW = '0.12.8';
/** Açık tahtada da güncelleme kuran ilk sürüm (açılalı 10 dakika olmuşsa, ses çalmıyorsa ve dosya aktarılmıyorsa) */
export const OPEN_UPDATE_FROM = '0.20.0';
/** Boş planın geçerli kaldığı süre */
export const EMPTY_PLAN_MS = 90_000;
/** Boş plan gönderildikten sonra "güncelle" komutuna kadar beklenir (tahta planı alsın) */
export const EMPTY_PLAN_UPDATE_DELAY_MS = 10_000;
/** Dersin ilk 5 dakikası ve teneffüsün son 5 dakikası atlanır: öğretmenin tahtayı açacağı anlar (yeni sürümle aynı) */
const QUIET_SEC = 5 * 60;

const emptyPlanUntil = new Map<string, number>();

/** Bu tahtaya şu an boş plan mı verilecek */
export function emptyPlanFor(b: Pick<Board, 'id' | 'agentVersion'>, now = Date.now()): boolean {
  const until = emptyPlanUntil.get(b.id);
  if (until === undefined) return false;
  if (until <= now || !b.agentVersion || !versionLess(b.agentVersion, EMPTY_PLAN_BELOW)) {
    emptyPlanUntil.delete(b.id);
    return false;
  }
  return true;
}

function startEmptyPlan(boardId: string) {
  // Süre gerçek saatle tutulur (zamanlayıcılar ve tahtanın plan isteği gerçek saatle çalışır)
  emptyPlanUntil.set(boardId, Date.now() + EMPTY_PLAN_MS);
  boardHub.send(boardId, { type: 'plan' });
  setTimeout(() => boardHub.send(boardId, { type: 'update' }), EMPTY_PLAN_UPDATE_DELAY_MS).unref();
  setTimeout(() => {
    if ((emptyPlanUntil.get(boardId) ?? 0) > Date.now()) return;
    emptyPlanUntil.delete(boardId);
    // Kurulum olmadıysa tahta gerçek planına döner (kurulduysa yeni sürüm planı zaten açılışta alır)
    boardHub.send(boardId, { type: 'plan' });
  }, EMPTY_PLAN_MS + 1000).unref();
}

type Latest = (channel: 'stable' | 'beta') => Promise<string | null>;

export async function runBoardUpdateNudge(
  deps: Pick<AppDeps, 'db' | 'env'>,
  now = new Date(),
  latestOf: Latest = async (ch) => latestRelease(`${deps.env.BOARD_RELEASES_URL.replace(/\/$/, '')}/okul-pano-tahta${(await effectiveChannel(deps, ch)) === 'beta' ? '-beta' : ''}/tahta.json`),
): Promise<number> {
  const rows = (await deps.db.select().from(boards).where(isNotNull(boards.tokenHash))).filter((b) => b.agentVersion && boardHub.isOnline(b.id));
  if (!rows.length) return 0;
  const old = rows.filter((b) => versionLess(b.agentVersion!, EMPTY_PLAN_BELOW));
  const schoolRows = old.length ? await deps.db.select().from(schools).where(inArray(schools.id, [...new Set(old.map((b) => b.schoolId))])) : [];
  const schoolOf = new Map(schoolRows.map((s) => [s.id, s]));
  const latest = new Map<string, string | null>();
  for (const ch of new Set(rows.map((b) => b.channel))) latest.set(ch, await latestOf(ch));
  const t = now.getTime();
  let sent = 0;
  for (const b of rows) {
    const v = latest.get(b.channel);
    if (!v || !versionLess(b.agentVersion!, v)) continue;
    // Süren sınav: tahta kurmaz. Açık tahta: 0.20.0'dan eskisi kurmaz; yenisi uygun anı kendisi seçer
    if (activeExam(b, now)) continue;
    if (b.unlockedUntil && b.unlockedUntil > now && versionLess(b.agentVersion!, OPEN_UPDATE_FROM)) continue;
    const u = (b.health as { update?: { state?: string; at?: string } } | null)?.update;
    const at = u?.at ? Date.parse(u.at) : NaN;
    if (u?.state === 'failed' && t - at < FAILED_WAIT_MS) continue;
    if ((u?.state === 'installing' || u?.state === 'downloading') && t - at < INSTALLING_WAIT_MS) continue;
    if (t - (lastNudge.get(b.id) ?? 0) < NUDGE_EVERY_MS) continue;
    const school = schoolOf.get(b.schoolId);
    if (school) {
      if (school.emergency) continue;
      const day = await boardDay(deps.db, school, b, now);
      const st = computeBellStatus(day.periods, day.secondsOfDay, day.lunchThresholdMin);
      if (st.kind === 'lesson' && st.totalSec - st.remainingSec < QUIET_SEC) continue;
      if (st.kind === 'break' && st.remainingSec < QUIET_SEC) continue;
      if (st.kind === 'lesson') {
        lastNudge.set(b.id, t);
        startEmptyPlan(b.id);
        sent++;
        continue;
      }
    }
    lastNudge.set(b.id, t);
    boardHub.send(b.id, { type: 'update' });
    sent++;
  }
  return sent;
}
