import type { FastifyInstance } from 'fastify';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { accessUser } from '../context.ts';
import { conflict, forbidden, notFound } from '../lib/errors.ts';

/*
 * Platform yöneticisi: sunucunun otomatik güncellemesi (VPS kurulumu). Güncellemeyi uygulama kendisi yapmaz:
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

  const view = async () => {
    if (!dir) return { enabled: false as const, current: env.APP_VERSION ?? null };
    let host: HostStatus = {};
    try {
      host = JSON.parse(await readFile(join(dir, 'sunucu.json'), 'utf8')) as HostStatus;
    } catch {
      /* henüz yazılmadı */
    }
    return {
      enabled: true as const,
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

  /** Şimdi güncelle: sunucudaki zamanlanmış görev en geç 1 dakika içinde kurar */
  app.post('/api/platform/server/update', { ...platform, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async () => {
    if (!dir) throw notFound();
    const v = await view();
    if (v.state === 'updating') throw conflict('Güncelleme zaten sürüyor.');
    await writeFile(join(dir, 'istek'), new Date().toISOString());
    return view();
  });
}
