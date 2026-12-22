import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encryptLegacyColumns } from '../src/db/encryptLegacy.ts';
import { teachers } from '../src/db/schema.ts';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

let t: TestCtx;
let schoolId: string;
let owner: ReturnType<typeof client>;
const path = (p: string) => `/api/schools/${schoolId}/${p}`;
const raw = async (id: string) => {
  const res = await t.database.db.execute(sql`select phone from teachers where id = ${id}`);
  return ((res as unknown as { rows: { phone: string | null }[] }).rows ?? (res as unknown as { phone: string | null }[]))[0]?.phone;
};

beforeAll(async () => {
  t = await createTestApp();
  const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Gizli Ortaokulu', slug: 'gizli', ownerEmail: 'mudur@gizli.local', ownerName: 'Müdür', ownerPassword: 'Gizli2026!x-Kx7vq' });
  expectStatus(res, 201);
  schoolId = res.json().id;
  owner = client(t.app, (await login(t.app, 'mudur@gizli.local', 'Gizli2026!x-Kx7vq')).token);
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('şifreli kolonlar (KVKK)', () => {
  it('telefon veritabanında şifreli, API düz döner', async () => {
    const res = await owner.post(path('teachers'), { fullName: 'Ayşe Demir', phone: '0555 111 22 33' });
    expectStatus(res, 201);
    const id = res.json().id as string;
    const stored = await raw(id);
    expect(stored).toMatch(/^gcm\$/);
    expect(stored).not.toContain('555');
    const list = (await owner.get(path('teachers'))).json() as { id: string; phone: string | null }[];
    expect(list.find((x) => x.id === id)?.phone).toBe(res.json().phone);
  });

  it('şifrelemeden önce düz yazılmış değer okunur ve açılışta şifrelenir', async () => {
    const [row] = await t.database.db.insert(teachers).values({ schoolId, fullName: 'Can Kaya' }).returning({ id: teachers.id });
    await t.database.db.execute(sql`update teachers set phone = '05551234567' where id = ${row!.id}`);
    const [before] = await t.database.db.select({ phone: teachers.phone }).from(teachers).where(eq(teachers.id, row!.id));
    expect(before?.phone).toBe('05551234567');
    expect(await encryptLegacyColumns(t.database.db)).toBe(1);
    expect(await raw(row!.id)).toMatch(/^gcm\$/);
    const [after] = await t.database.db.select({ phone: teachers.phone }).from(teachers).where(eq(teachers.id, row!.id));
    expect(after?.phone).toBe('05551234567');
    expect(await encryptLegacyColumns(t.database.db)).toBe(0);
  });
});
