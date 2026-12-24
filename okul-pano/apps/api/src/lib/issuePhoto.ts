import { createHmac, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { schoolIssues } from '../db/schema.ts';

/*
 * Sorun fotoğrafı herkese açık /uploads adresinden verilmez (fotoğrafta öğrenci görünebilir, KVKK). Sorunu görme yetkisi
 * olan kişiye yanıtta süreli ve imzalı bir adres verilir; adres başkasına gönderilse de birkaç saat sonra açılmaz.
 */
const HOUR = 3600_000;

const sign = (id: string, until: number, secret: string) => createHmac('sha256', secret).update(`sorun-foto:${id}:${until}`).digest('base64url');

/** Adres en az 1, en çok 2 saat geçerlidir; aynı saat içinde değişmez (görsel her yenilemede baştan inmesin) */
export function issuePhotoUrl(id: string, secret: string, now = Date.now()): string {
  const until = (Math.floor(now / HOUR) + 2) * HOUR;
  return `/api/issue-photos/${id}?until=${until}&sig=${sign(id, until, secret)}`;
}

export function issuePhotoAllowed(id: string, until: number, sig: string, secret: string, now = Date.now()): boolean {
  return until > now && issueSame(sig, sign(id, until, secret));
}

/**
 * Sorun için yüklenen fotoğrafın adresi: imza, "bu dosya sorun bildirimi için yüklendi" demektir. İmzasız adres kabul
 * edilmez; yoksa okulun başka bir görseli (ör. logo) sorun fotoğrafı diye yazılıp yayından kaldırılabilirdi.
 */
export const issueUploadUrl = (url: string, secret: string) => `${url}?sorun=${sign(url, 0, secret)}`;

/** İmzalı yükleme adresinden dosyanın adresi; imza tutmuyorsa null */
export function readIssueUpload(signed: string, secret: string): string | null {
  const [url = '', query = ''] = signed.split('?sorun=');
  return issueSame(query, sign(url, 0, secret)) ? url : null;
}

function issueSame(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Bu yükleme bir sorunun fotoğrafı mı (açık adresten verilmez) */
export async function isIssuePhoto(db: DB, url: string): Promise<boolean> {
  const [row] = await db.select({ id: schoolIssues.id }).from(schoolIssues).where(eq(schoolIssues.photoUrl, url)).limit(1);
  return Boolean(row);
}
