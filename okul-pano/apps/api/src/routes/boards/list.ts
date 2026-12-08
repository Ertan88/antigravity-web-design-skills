import { and, asc, desc, eq, gt, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { UUID_RE } from '../../context.ts';
import { boardFaults, boardOutbox, boards } from '../../db/schema.ts';
import { notFound } from '../../lib/errors.ts';
import type { Ctx } from './context.ts';

export function listRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db, nowFor, base, member, toPublic } = ctx;

  app.get(base, member, async (req) => {
    const rows = await db.select().from(boards).where(eq(boards.schoolId, req.ctx.schoolId)).orderBy(asc(boards.floor), asc(boards.name));
    const list = await toPublic(rows, req);
    // Açık arızalar tahtanın kartında görünür
    const open = await db.select({ boardId: boardFaults.boardId, category: boardFaults.category }).from(boardFaults).where(and(eq(boardFaults.schoolId, req.ctx.schoolId), isNull(boardFaults.resolvedAt)));
    return list.map((b) => ({ ...b, openFaults: [...new Set(open.filter((f) => f.boardId === b.id).map((f) => f.category))] }));
  });

  /** Öğretmenin tahtadan gelen dosyaları (24 saat) */
  app.get(`${base}/outbox`, member, async (req) => {
    const rows = await db
      .select({ id: boardOutbox.id, boardName: boards.name, name: boardOutbox.name, size: boardOutbox.size, contentType: boardOutbox.contentType, createdAt: boardOutbox.createdAt, expiresAt: boardOutbox.expiresAt })
      .from(boardOutbox)
      .innerJoin(boards, eq(boards.id, boardOutbox.boardId))
      .where(and(eq(boardOutbox.schoolId, req.ctx.schoolId), eq(boardOutbox.userId, req.ctx.userId), gt(boardOutbox.expiresAt, nowFor(req))))
      .orderBy(desc(boardOutbox.createdAt));
    return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), expiresAt: r.expiresAt.toISOString() }));
  });
  app.get(`${base}/outbox/:fileId`, member, async (req, reply) => {
    const { fileId } = req.params as { fileId: string };
    if (!UUID_RE.test(fileId)) throw notFound();
    const [row] = await db
      .select({ name: boardOutbox.name, contentType: boardOutbox.contentType, data: boardOutbox.data })
      .from(boardOutbox)
      .where(and(eq(boardOutbox.id, fileId), eq(boardOutbox.schoolId, req.ctx.schoolId), eq(boardOutbox.userId, req.ctx.userId), gt(boardOutbox.expiresAt, nowFor(req))));
    if (!row) throw notFound('Dosya bulunamadı ya da süresi doldu.');
    reply.header('Content-Type', row.contentType).header('Cache-Control', 'no-store').header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`);
    return reply.send(Buffer.from(row.data));
  });

  /** Tahtadan gelen dosyayı sil (yalnızca kendisininki); `all` ise kişinin bütün dosyaları */
  app.delete(`${base}/outbox/:fileId`, member, async (req, reply) => {
    const { fileId } = req.params as { fileId: string };
    const own = and(eq(boardOutbox.schoolId, req.ctx.schoolId), eq(boardOutbox.userId, req.ctx.userId));
    if (fileId === 'all') {
      await db.delete(boardOutbox).where(own);
      return reply.status(204).send();
    }
    if (!UUID_RE.test(fileId)) throw notFound();
    const gone = await db.delete(boardOutbox).where(and(own, eq(boardOutbox.id, fileId))).returning({ id: boardOutbox.id });
    if (!gone.length) throw notFound('Dosya bulunamadı.');
    return reply.status(204).send();
  });

  /* ---------- Arıza bildirimi ---------- */
}
