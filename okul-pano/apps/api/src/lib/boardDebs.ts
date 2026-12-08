import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { MultipartFile } from '@fastify/multipart';
import { BOARD_DEB_MAX_MB } from '@okulpano/shared';
import { and, asc, eq, gte, lt } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { boardDebChunks, boardDebs } from '../db/schema.ts';
import { badRequest } from './errors.ts';

/*
 * Tahtaya kurulacak .deb dosyaları veritabanında 1 MB'lık parçalar hâlinde saklanır: kalıcı diski olmayan kurulumlar
 * da (FILE_STORAGE=db) çalışır, tahtalar indirirken bellek dolmaz (parça parça okunur).
 */

const CHUNK = 1024 * 1024;

/** Dosya adı: yalnızca görünür ve güvenli karakterler, .deb ile biter */
export function debFileName(name: string): string | null {
  const base = name.split(/[\\/]/).pop()!.trim().slice(0, 120);
  if (!/\.deb$/i.test(base)) return null;
  return base.replace(/[^\p{L}\p{N}._+-]/gu, '_');
}

/** Debian paketi mi: "!<arch>\n" ve ilk üye "debian-binary" */
export function isDebHeader(head: Buffer): boolean {
  return head.length >= 24 && head.subarray(0, 8).toString('latin1') === '!<arch>\n' && head.subarray(8, 21).toString('latin1') === 'debian-binary';
}

/** Yüklenen dosyayı parça parça kaydeder; boyut ve SHA-256 hesaplanır */
export async function saveDeb(db: DB, file: MultipartFile, row: { schoolId: string | null; name: string; hint?: string | null; pkg?: string | null; version?: string | null; createdBy: string }) {
  const fileName = debFileName(file.filename);
  if (!fileName) throw badRequest('Yalnızca .deb dosyası yüklenebilir.');
  const [deb] = await db
    .insert(boardDebs)
    .values({ ...row, fileName, size: 0, sha256: '' })
    .returning({ id: boardDebs.id });
  const id = deb!.id;
  const hash = createHash('sha256');
  let size = 0;
  let seq = 0;
  let buf: Buffer[] = [];
  let bufLen = 0;
  let checked = false;
  const flush = async () => {
    if (!bufLen) return;
    const data = Buffer.concat(buf, bufLen);
    if (!checked) {
      if (!isDebHeader(data)) throw badRequest('Bu dosya bir Debian paketi (.deb) değil.');
      checked = true;
    }
    await db.insert(boardDebChunks).values({ debId: id, seq: seq++, data });
    buf = [];
    bufLen = 0;
  };
  try {
    for await (const part of file.file as AsyncIterable<Buffer>) {
      hash.update(part);
      size += part.length;
      buf.push(part);
      bufLen += part.length;
      if (bufLen >= CHUNK) await flush();
    }
    if (file.file.truncated) throw badRequest(`Dosya en çok ${BOARD_DEB_MAX_MB} MB olabilir.`);
    await flush();
    if (!size) throw badRequest('Dosya boş.');
  } catch (e) {
    await db.delete(boardDebs).where(eq(boardDebs.id, id));
    // Sınır aşılınca @fastify/multipart İngilizce 413 hatası atar
    if ((e as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw badRequest(`Dosya en çok ${BOARD_DEB_MAX_MB} MB olabilir.`);
    throw e;
  }
  const sha256 = hash.digest('hex');
  await db.update(boardDebs).set({ size, sha256 }).where(eq(boardDebs.id, id));
  return { id, fileName, size, sha256 };
}

/** Dosyayı parça parça okur (indirme) */
export function debStream(db: DB, id: string): Readable {
  let seq = 0;
  return Readable.from(
    (async function* () {
      for (;;) {
        const rows = await db
          .select({ data: boardDebChunks.data })
          .from(boardDebChunks)
          .where(and(eq(boardDebChunks.debId, id), gte(boardDebChunks.seq, seq), lt(boardDebChunks.seq, seq + 4)))
          .orderBy(asc(boardDebChunks.seq));
        if (!rows.length) return;
        for (const r of rows) yield Buffer.from(r.data);
        seq += rows.length;
        if (rows.length < 4) return;
      }
    })(),
  );
}
