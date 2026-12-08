import { and, isNotNull, not, sql, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { DB } from './client.ts';
import { businesses, contactRequests, schools, signups, teachers } from './schema.ts';

/** Şifreli kolonlar (encryptedText): tablo, kimlik ve kolon */
const COLUMNS: { table: PgTable; id: PgColumn; column: PgColumn; key: string }[] = [
  { table: teachers, id: teachers.id, column: teachers.phone, key: 'phone' },
  { table: businesses, id: businesses.id, column: businesses.phone, key: 'phone' },
  { table: schools, id: schools.id, column: schools.contactPhone, key: 'contactPhone' },
  { table: signups, id: signups.id, column: signups.phone, key: 'phone' },
  { table: contactRequests, id: contactRequests.id, column: contactRequests.phone, key: 'phone' },
];

/**
 * Şifrelemeden önce düz yazılmış değerleri şifreler (açılışta; bir kez iş yapar, sonra boş geçer). Okuma sırasında
 * düz değer olduğu gibi döner, yazarken drizzle şifreler.
 */
export async function encryptLegacyColumns(db: DB): Promise<number> {
  let done = 0;
  for (const c of COLUMNS) {
    const plain: SQL = and(isNotNull(c.column), not(sql`${c.column} like 'gcm$%'`))!;
    const rows = (await db.select({ id: c.id, value: c.column }).from(c.table as never).where(plain)) as { id: string; value: string }[];
    for (const r of rows) {
      await db.update(c.table).set({ [c.key]: r.value } as never).where(sql`${c.id} = ${r.id}`);
      done++;
    }
  }
  return done;
}
