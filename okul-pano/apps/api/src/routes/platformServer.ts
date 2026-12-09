import type { FastifyInstance } from 'fastify';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { accessUser } from '../context.ts';
import { conflict, forbidden, HttpError, notFound } from '../lib/errors.ts';

/*
 * Platform yöneticisi: sunucunun güncellemesi. İki kurulum vardır:
 * - Render: her gönderimde Render kendisi derleyip yayınlar. Durum Render API'sinden (son yüklemeler) okunur; son yükleme
 *   başarısızsa "Güncelle" yeni bir yükleme başlatır. Anahtar (RENDER_API_KEY) yoksa satır görünmez.
 * - VPS: Güncellemeyi uygulama kendisi yapmaz:
 * sunucudaki oto-guncelle.sh (cron) her gece kurar ve dakikada bir "istek" dosyasına bakar. Uygulamaya Docker
 * yetkisi verilmez; panel yalnızca durumu okur ve istek bırakır.
 */

type State = 'latest' | 'ok' | 'updating' | 'failed' | 'rolledback' | '';

interface HostStatus {
  current?: string;
  available?: string;
  state?: State;
  message?: string;
  at?: string;
  checkedAt?: string;
  /** Yeni sürümün ilk görüldüğü zaman (gece kurulmadıysa panelde "Yapılacaklar"a düşer) */
  availableSince?: string;
  auto?: boolean;
}

/** İstek bu kadar süre içinde işlenmezse (zamanlanmış görev çalışmıyor) bekliyor sayılmaz */
const REQUEST_STALE_MS = 5 * 60_000;

interface RenderDeploy {
  id: string;
  status: string;
  commit?: { id?: string; message?: string };
  createdAt?: string;
  finishedAt?: string;
}

const RENDER_RUNNING = new Set(['created', 'queued', 'build_in_progress', 'update_in_progress', 'pre_deploy_in_progress']);
const RENDER_FAILED: Record<string, string> = {
  build_failed: 'Derleme başarısız oldu',
  update_failed: 'Yeni sürüm açılmadı',
  pre_deploy_failed: 'Açılış öncesi adım başarısız oldu',
  canceled: 'Yükleme iptal edildi',
};
const short = (c?: string | null) => (c ? c.slice(0, 7) : null);
/** Render durumunu bu kadar süre saklar (her sayfa açılışında Render'a gidilmez) */
const RENDER_CACHE_MS = 15_000;

export async function platformServerRoutes(app: FastifyInstance) {
  const { env } = app.deps;
  const platform = {
    preHandler: [
      app.authenticate,
      async (req: Parameters<typeof app.authenticate>[0]) => {
        if (!accessUser(req).sa) throw forbidden();
      },
    ],
  };
  const dir = env.SERVER_STATUS_DIR;

  const requestedAt = async (): Promise<string | null> => {
    if (!dir) return null;
    const s = await stat(join(dir, 'istek')).catch(() => null);
    return s && Date.now() - s.mtimeMs < REQUEST_STALE_MS ? s.mtime.toISOString() : null;
  };

  // Render: durum son yüklemelerden çıkarılır
  const render = env.RENDER_API_KEY && env.RENDER_SERVICE_ID ? { key: env.RENDER_API_KEY, id: env.RENDER_SERVICE_ID } : null;
  let renderAsked: number | null = null;
  let renderCache: { at: number; deploys: RenderDeploy[] } | null = null;
  const renderCall = async (path: string, init?: RequestInit) => {
    const res = await fetch(`${env.RENDER_API_URL}/services/${render!.id}${path}`, {
      ...init,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${render!.key}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Render ${res.status}`);
    return res.json() as Promise<unknown>;
  };
  const renderDeploys = async (fresh = false): Promise<RenderDeploy[] | null> => {
    if (!fresh && renderCache && Date.now() - renderCache.at < RENDER_CACHE_MS) return renderCache.deploys;
    try {
      const list = (await renderCall('/deploys?limit=5')) as { deploy?: RenderDeploy }[];
      const deploys = list.map((d) => d.deploy).filter((d): d is RenderDeploy => Boolean(d?.id));
      renderCache = { at: Date.now(), deploys };
      return deploys;
    } catch (err) {
      app.log.warn({ err }, 'Render yükleme durumu okunamadı');
      return null;
    }
  };
  const renderView = async (fresh = false) => {
    const current = short(env.RENDER_GIT_COMMIT) ?? env.APP_VERSION ?? null;
    const deploys = await renderDeploys(fresh);
    const last = deploys?.[0];
    if (renderAsked && (Date.now() - renderAsked > REQUEST_STALE_MS || (last?.createdAt && Date.parse(last.createdAt) >= renderAsked - 5_000))) renderAsked = null;
    const base = { enabled: true as const, host: 'render' as const, current, auto: true, checkedAt: new Date().toISOString(), requestedAt: renderAsked ? new Date(renderAsked).toISOString() : null };
    if (!deploys) return { ...base, available: null, state: null, message: 'Render durumu okunamadı', at: null, availableSince: null };
    if (!last) return { ...base, available: null, state: 'latest' as State, message: null, at: null, availableSince: null };
    const commit = short(last.commit?.id);
    const newer = commit && commit !== current ? commit : null;
    if (RENDER_RUNNING.has(last.status))
      return { ...base, available: newer, state: 'updating' as State, message: null, at: last.createdAt ?? null, availableSince: last.createdAt ?? null };
    if (RENDER_FAILED[last.status])
      return { ...base, available: newer, state: 'failed' as State, message: RENDER_FAILED[last.status]!, at: last.finishedAt ?? last.createdAt ?? null, availableSince: last.createdAt ?? null };
    return { ...base, available: null, state: (last.status === 'live' ? 'latest' : 'ok') as State, message: null, at: last.finishedAt ?? null, availableSince: null };
  };

  const view = async () => {
    if (render) return renderView();
    if (!dir) return { enabled: false as const, current: short(env.RENDER_GIT_COMMIT) ?? env.APP_VERSION ?? null };
    let host: HostStatus = {};
    try {
      host = JSON.parse(await readFile(join(dir, 'sunucu.json'), 'utf8')) as HostStatus;
    } catch {
      /* henüz yazılmadı */
    }
    return {
      enabled: true as const,
      host: 'vps' as const,
      current: env.APP_VERSION ?? host.current ?? null,
      available: host.available || null,
      state: host.state || null,
      message: host.message || null,
      at: host.at || null,
      checkedAt: host.checkedAt || null,
      availableSince: host.availableSince || null,
      auto: host.auto !== false,
      requestedAt: await requestedAt(),
    };
  };

  app.get('/api/platform/server', platform, view);

  /** Şimdi güncelle: Render'da yeni yükleme başlar; VPS'te sunucudaki zamanlanmış görev en geç 1 dakika içinde kurar */
  app.post('/api/platform/server/update', { ...platform, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async () => {
    if (render) {
      const v = await renderView(true);
      if (v.state === 'updating' || v.requestedAt) throw conflict('Güncelleme zaten sürüyor.');
      try {
        await renderCall('/deploys', { method: 'POST', body: '{}' });
      } catch (err) {
        app.log.warn({ err }, 'Render yüklemesi başlatılamadı');
        throw new HttpError(502, 'Render yüklemeyi başlatmadı. API anahtarını denetleyin.', 'render');
      }
      renderAsked = Date.now();
      renderCache = null;
      return renderView(true);
    }
    if (!dir) throw notFound();
    const v = await view();
    if (v.state === 'updating') throw conflict('Güncelleme zaten sürüyor.');
    await writeFile(join(dir, 'istek'), new Date().toISOString());
    return view();
  });
}
