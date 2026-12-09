import { eq, isNotNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { accessUser, type AppDeps } from '../context.ts';
import { boards, platformSettings } from '../db/schema.ts';
import { forbidden, parse } from '../lib/errors.ts';
import { latestRelease, versionLess } from './boards/common.ts';

/*
 * Tahta programının deneme → kararlı geçişi. Deneme kanalındaki sürüm platform ayarındaki gün kadar (varsayılan 3)
 * yayında kaldıysa, en az bir tahtada çalışıyorsa ve hiçbir tahtada kurulamadıysa kararlı kanaldaki tahtalar da onu
 * alır (sunucu onlara deneme bildirimini verir). GitHub'daki kararlı sürüm sayfası değişmez. Sorun bildiren tahta
 * çıkarsa geçiş geri çekilir: kalan tahtalar eski kararlı sürümde kalır. Karar sunucudadır; GitHub'ın zamanlanmış
 * işleri yalnızca ana dalda çalıştığı ve saatlerce geciktiği için iş akışı kullanılmaz.
 */

const KEY = 'boardRelease';
const DEFAULT_DAYS = 3;
/** Kurulum bu kadar sürede bitmediyse (sürüm değişmediyse) yeni sürüm açılmadı sayılır */
const STUCK_MS = 30 * 60_000;

interface Stored {
  promoteDays?: number;
  /** Deneme kanalında ilk görülen sürüm ve zamanı (yayında kalma süresi buradan sayılır) */
  betaVersion?: string;
  betaSince?: string;
}

const DAY_MS = 86_400_000;

/** Deneme sürümü kararlı kanala geçer mi (saf işlev; testli) */
export function decidePromotion(o: { stable: string | null; beta: string | null; betaSince: string | null; days: number; running: number; failed: number; now: number }): boolean {
  if (!o.beta || (o.stable && !versionLess(o.stable, o.beta))) return false;
  const since = o.betaSince ? Date.parse(o.betaSince) : NaN;
  if (!Number.isFinite(since)) return false;
  return o.now - since >= o.days * DAY_MS && o.running >= 1 && o.failed === 0;
}

const daysOf = (v: Stored | undefined) => {
  const n = Number(v?.promoteDays);
  return Number.isInteger(n) && n >= 1 && n <= 14 ? n : DEFAULT_DAYS;
};

const urlOf = (env: AppDeps['env'], ch: 'stable' | 'beta') => `${env.BOARD_RELEASES_URL.replace(/\/$/, '')}/okul-pano-tahta${ch === 'beta' ? '-beta' : ''}/tahta.json`;

/** Sürümü kuran tahtalar ve sorun çıkanlar (kurulamadı ya da kurulum yarım kalıp eski sürümde kalındı) */
async function healthOf(db: AppDeps['db'], version: string) {
  const rows = await db.select({ agentVersion: boards.agentVersion, health: boards.health }).from(boards).where(isNotNull(boards.tokenHash));
  let running = 0;
  let failed = 0;
  for (const b of rows) {
    if (b.agentVersion === version) {
      running++;
      continue;
    }
    const u = (b.health as Health)?.update;
    if (u?.latest !== version) continue;
    const at = u.at ? Date.parse(u.at) : NaN;
    if (u.state === 'failed') failed++;
    else if ((u.state === 'installing' || u.state === 'downloading') && Number.isFinite(at) && Date.now() - at > STUCK_MS && (!b.agentVersion || versionLess(b.agentVersion, version))) failed++;
  }
  return { running, failed };
}

/** Kanalların durumu; deneme sürümü yeni görüldüyse görülme zamanı kaydedilir */
async function releaseState(deps: Pick<AppDeps, 'db' | 'env'>) {
  const [stable, beta] = await Promise.all([latestRelease(urlOf(deps.env, 'stable')), latestRelease(urlOf(deps.env, 'beta'))]);
  const [row] = await deps.db.select().from(platformSettings).where(eq(platformSettings.key, KEY));
  let stored = (row?.value ?? {}) as Stored;
  if (beta && stored.betaVersion !== beta) {
    stored = { ...stored, betaVersion: beta, betaSince: new Date().toISOString() };
    const value = stored as Record<string, unknown>;
    await deps.db.insert(platformSettings).values({ key: KEY, value }).onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedAt: new Date() } });
  }
  const pending = beta && (!stable || versionLess(stable, beta)) ? beta : null;
  const h = pending ? await healthOf(deps.db, pending) : { running: 0, failed: 0 };
  const days = daysOf(stored);
  const betaSince = pending ? (stored.betaSince ?? null) : null;
  const promoted = decidePromotion({ stable, beta, betaSince, days, ...h, now: Date.now() });
  return { stable, beta, pending, betaSince, promoteDays: days, ...h, promoted };
}

let memo: { at: number; promoted: boolean } | null = null;

/**
 * Tahtanın gerçekte izleyeceği kanal: kararlı kanaldaki tahta, deneme sürümü kararlıya geçtiyse deneme bildirimini
 * okur. Bir dakika önbelleklenir (her plan isteğinde ağa ve veritabanına gidilmez). Testte ağa çıkılmaz.
 */
export async function effectiveChannel(deps: Pick<AppDeps, 'db' | 'env'>, channel: string): Promise<'stable' | 'beta'> {
  if (channel === 'beta') return 'beta';
  if (deps.env.NODE_ENV === 'test') return 'stable';
  if (!memo || Date.now() - memo.at > 60_000) {
    try {
      memo = { at: Date.now(), promoted: (await releaseState(deps)).promoted };
    } catch {
      memo = { at: Date.now(), promoted: memo?.promoted ?? false };
    }
  }
  return memo.promoted ? 'beta' : 'stable';
}

type Health = { update?: { state?: string; latest?: string; at?: string } } | null;

export async function boardReleaseRoutes(app: FastifyInstance) {
  const { db, env } = app.deps;
  const platform = {
    preHandler: [
      app.authenticate,
      async (req: Parameters<typeof app.authenticate>[0]) => {
        if (!accessUser(req).sa) throw forbidden();
      },
    ],
  };
  /** Platform yöneticisi: kanallardaki sürümler, bekleyen geçiş ve süre */
  app.get('/api/platform/board-release', platform, async () => {
    const st = await releaseState({ db, env });
    memo = { at: Date.now(), promoted: st.promoted };
    return st;
  });

  app.put('/api/platform/board-release', platform, async (req) => {
    const { promoteDays: n } = parse(z.object({ promoteDays: z.number().int().min(1).max(14) }), req.body);
    const user = accessUser(req);
    const [row] = await db.select().from(platformSettings).where(eq(platformSettings.key, KEY));
    const value = { ...((row?.value ?? {}) as Stored), promoteDays: n } as Record<string, unknown>;
    await db
      .insert(platformSettings)
      .values({ key: KEY, value, updatedBy: user.sub })
      .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedBy: user.sub, updatedAt: new Date() } });
    memo = null;
    return { promoteDays: n };
  });
}
