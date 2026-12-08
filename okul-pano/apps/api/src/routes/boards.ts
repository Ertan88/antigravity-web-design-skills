import type { FastifyInstance } from 'fastify';
import { deviceRoutes } from './boards/device.ts';
import { listRoutes } from './boards/list.ts';
import { callsRoutes } from './boards/calls.ts';
import { setupRoutes } from './boards/setup.ts';
import { unlockRoutes } from './boards/unlock.ts';
import { examRoutes } from './boards/exam.ts';
import { filesRoutes } from './boards/files.ts';
import { jobsRoutes } from './boards/jobs.ts';
import { prepsRoutes } from './boards/preps.ts';
import { miscRoutes } from './boards/misc.ts';
import { makeCtx } from './boards/context.ts';

/*
 * Akıllı tahta kilidi (docs/tahta-kilidi.md):
 * - Tahta (cihaz anahtarı "obt_"): eşleştirme, günün planı, canlı bağlantı (SSE), durum bildirimi.
 * - Okul (kullanıcı): tahtaları eşleştirme ve düzenleme (Ekranlar yetkisi), okutarak açma, uzaktan aç / kilitle / uzat,
 *   internetsiz kod, kayıtlar (idare).
 */

export { BOARD_TOKEN_PREFIX, versionLess, boardLink, lockBackground } from './boards/common.ts';

export async function boardRoutes(app: FastifyInstance) {
  const ctx = makeCtx(app);
  deviceRoutes(app, ctx);
  listRoutes(app, ctx);
  callsRoutes(app, ctx);
  setupRoutes(app, ctx);
  unlockRoutes(app, ctx);
  examRoutes(app, ctx);
  filesRoutes(app, ctx);
  jobsRoutes(app, ctx);
  prepsRoutes(app, ctx);
  miscRoutes(app, ctx);
}
