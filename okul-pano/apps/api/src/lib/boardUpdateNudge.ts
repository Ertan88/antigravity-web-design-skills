import { isNotNull } from 'drizzle-orm';
import type { AppDeps } from '../context.ts';
import { boards } from '../db/schema.ts';
import { latestRelease, versionLess } from '../routes/boards/common.ts';
import { activeExam, boardHub } from './boards.ts';

/*
 * Eski sürümdeki tahtalara güncelleme hatırlatması. Tahta programı yeni sürüme kendisi bakar, ama 0.12.8'den eski
 * sürümler güncellemeye 10 dakikada bir bakar ve yalnızca teneffüsün ilk dakikalarında kurar; zil düzeni 10 dakikanın
 * katıysa bakış her gün aynı dakikaya düşer ve tahta hiç güncellenemez. Sunucu bu yüzden çevrimiçi, kilitli ve eski
 * sürümdeki tahtaya birkaç dakikada bir "güncelle" der; tahta kendi kuralına göre (derste, sınavda, açıkken kurmaz)
 * uygun ilk anda kurar.
 */

/** İki hatırlatma arası */
export const NUDGE_EVERY_MS = 3 * 60_000;
/** Kurulum olmadıysa (indirme, imza) yeniden denemeden önce beklenir: paket boşuna indirilip durmasın */
const FAILED_WAIT_MS = 30 * 60_000;
/** Kurulum sürüyorsa beklenir */
const INSTALLING_WAIT_MS = 10 * 60_000;

const lastNudge = new Map<string, number>();

type Latest = (channel: 'stable' | 'beta') => Promise<string | null>;

export async function runBoardUpdateNudge(
  deps: Pick<AppDeps, 'db' | 'env'>,
  now = new Date(),
  latestOf: Latest = (ch) => latestRelease(`${deps.env.BOARD_RELEASES_URL.replace(/\/$/, '')}/okul-pano-tahta${ch === 'beta' ? '-beta' : ''}/tahta.json`),
): Promise<number> {
  const rows = (await deps.db.select().from(boards).where(isNotNull(boards.tokenHash))).filter((b) => b.agentVersion && boardHub.isOnline(b.id));
  if (!rows.length) return 0;
  const latest = new Map<string, string | null>();
  for (const ch of new Set(rows.map((b) => b.channel))) latest.set(ch, await latestOf(ch));
  const t = now.getTime();
  let sent = 0;
  for (const b of rows) {
    const v = latest.get(b.channel);
    if (!v || !versionLess(b.agentVersion!, v)) continue;
    // Açık tahta ve süren sınav: tahta zaten kurmaz
    if ((b.unlockedUntil && b.unlockedUntil > now) || activeExam(b, now)) continue;
    const u = (b.health as { update?: { state?: string; at?: string } } | null)?.update;
    const at = u?.at ? Date.parse(u.at) : NaN;
    if (u?.state === 'failed' && t - at < FAILED_WAIT_MS) continue;
    if (u?.state === 'installing' && t - at < INSTALLING_WAIT_MS) continue;
    if (t - (lastNudge.get(b.id) ?? 0) < NUDGE_EVERY_MS) continue;
    lastNudge.set(b.id, t);
    boardHub.send(b.id, { type: 'update' });
    sent++;
  }
  return sent;
}
