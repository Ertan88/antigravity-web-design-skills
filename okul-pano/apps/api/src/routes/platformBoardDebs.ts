import { and, asc, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { BOARD_DEB_MAX_MB, BOARD_PACKAGE_RE } from '@okulpano/shared';
import { accessUser, UUID_RE } from '../context.ts';
import { boardDebs } from '../db/schema.ts';
import { saveDeb } from '../lib/boardDebs.ts';
import { badRequest, forbidden, notFound, parse } from '../lib/errors.ts';

/**
 * Platform yöneticisi: doğrulanmış tahta programları. Platform .deb dosyasını kendisi denetleyip listeye koyar; okullar
 * Akıllı tahtalar › Kurulumlar'da bunları doğrudan (deneme kurulumu olmadan) kurar. Platform okulların kurulumlarını
 * görmez (KVKK: platform ile okul ayrıdır).
 */
export async function platformBoardDebRoutes(app: FastifyInstance) {
  const db = app.deps.db;
  const platform = {
    preHandler: [
      app.authenticate,
      async (req: Parameters<typeof app.authenticate>[0]) => {
        if (!accessUser(req).sa) throw forbidden();
      },
    ],
  };

  app.get('/api/platform/board-debs', platform, async () => {
    return db
      .select({ id: boardDebs.id, name: boardDebs.name, hint: boardDebs.hint, pkg: boardDebs.pkg, version: boardDebs.version, fileName: boardDebs.fileName, size: boardDebs.size, sha256: boardDebs.sha256, createdAt: boardDebs.createdAt })
      .from(boardDebs)
      .where(isNull(boardDebs.schoolId))
      .orderBy(asc(boardDebs.name));
  });

  /** Bilgiler adres satırında (?name=…&hint=…&pkg=…&version=…), dosya gövdede */
  app.post('/api/platform/board-debs', { ...platform, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req, reply) => {
    const q = parse(
      z.object({
        name: z.string().trim().min(2, 'Programın adını yazın.').max(60),
        hint: z.string().trim().max(120).optional(),
        pkg: z.string().trim().toLowerCase().regex(BOARD_PACKAGE_RE, 'Paket adı geçersiz.'),
        version: z.string().trim().max(60).optional(),
      }),
      req.query,
    );
    if (q.pkg === 'okulyayin-tahta') throw badRequest('Tahta programı buradan yüklenmez.');
    let file;
    try {
      file = await req.file({ limits: { fileSize: BOARD_DEB_MAX_MB * 1024 * 1024, files: 1 } });
    } catch {
      throw badRequest('Dosya okunamadı.');
    }
    if (!file) throw badRequest('Dosya bulunamadı.');
    const d = await saveDeb(db, file, { schoolId: null, name: q.name, hint: q.hint || null, pkg: q.pkg, version: q.version || null, createdBy: accessUser(req).sub });
    return reply.status(201).send(d);
  });

  app.delete('/api/platform/board-debs/:id', platform, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UUID_RE.test(id)) throw notFound();
    const [gone] = await db.delete(boardDebs).where(and(eq(boardDebs.id, id), isNull(boardDebs.schoolId))).returning({ id: boardDebs.id });
    if (!gone) throw notFound('Program bulunamadı.');
    return reply.status(204).send();
  });
}
