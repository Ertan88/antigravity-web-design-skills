import { passwordProblem, schoolFullName } from '@okulpano/shared';
import { eq } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { memberships, schools } from '../db/schema.ts';
import { badRequest } from './errors.ts';

/** Şifre kişinin adını, e-postasını ya da okulunun adını taşıyıp kolay tahmin ediliyorsa reddedilir */
export function checkPassword(password: string, context: (string | null | undefined)[]): void {
  const problem = passwordProblem(password, context);
  if (problem) throw badRequest(`${problem}.`);
}

/** Hesabı olan kişi için: üyesi olduğu okulların adı da denetime girer */
export async function checkUserPassword(db: DB, user: { id: string; fullName: string; email: string }, password: string): Promise<void> {
  const rows = await db
    .select({ name: schools.name, settings: schools.settings })
    .from(memberships)
    .innerJoin(schools, eq(schools.id, memberships.schoolId))
    .where(eq(memberships.userId, user.id));
  checkPassword(password, [user.fullName, user.email, ...rows.map((r) => schoolFullName(r.name, r.settings?.schoolType))]);
}
