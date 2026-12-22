import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openDatabase, type Database, type DB } from '../src/db/client.ts';
import { platformSettings, schools, storedFiles, users } from '../src/db/schema.ts';
import { loadEnv } from '../src/env.ts';
import { backupConfig, missingBackupEnv, restoreBackup, runDatabaseBackup, writeBackup } from '../src/lib/platformBackup.ts';
import { seedDemo } from '../src/seed-data.ts';
import { createTestApp, SUPER, type TestCtx } from './helpers.ts';

const KEY = 'yedek-anahtari-en-az-32-karakter-uzunlugunda';
const ENV = {
  BACKUP_KEY: KEY,
  BACKUP_S3_ENDPOINT: 'https://depo.test',
  BACKUP_S3_BUCKET: 'yedekler',
  BACKUP_S3_ACCESS_KEY: 'erisim',
  BACKUP_S3_SECRET_KEY: 'gizli',
  BACKUP_PROVIDER: 'Örnek Bulut A.Ş. (Türkiye)',
};

/** Her tablonun içeriği, sıradan bağımsız özet olarak */
async function digest(db: DB) {
  const tables = (await db.execute(sql`select tablename as t from pg_tables where schemaname = 'public' order by 1`)).rows as { t: string }[];
  const out: Record<string, unknown> = {};
  for (const { t } of tables) out[t] = (await db.execute(sql`select count(*)::int as n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) as h from ${sql.identifier(t)} x`)).rows[0];
  return out;
}

describe('günlük veritabanı yedeği', () => {
  let t: TestCtx;
  let dir: string;
  let file: string;
  const opened: Database[] = [];
  const empty = async () => {
    const d = await openDatabase({ inMemory: true });
    opened.push(d);
    return d.db;
  };

  beforeAll(async () => {
    t = await createTestApp(ENV);
    await seedDemo(t.app.deps.db, { storage: t.app.deps.storage, superAdmin: SUPER });
    const [s] = await t.app.deps.db.select({ id: schools.id }).from(schools);
    await t.app.deps.db.insert(storedFiles).values({ schoolId: s!.id, name: 'satir.png', contentType: 'image/png', data: Buffer.from([0, 10, 13, 255, 92, 34]) });
    // Parça sınırını aşan dosya
    await t.app.deps.db.insert(storedFiles).values({ schoolId: s!.id, name: 'buyuk.png', contentType: 'image/png', data: Buffer.alloc(5 * 1024 * 1024, 'okul\n') });
    dir = await mkdtemp(join(tmpdir(), 'yedek-test-'));
    file = join(dir, 'a.oyb');
  });
  afterAll(async () => {
    for (const d of opened) await d.close();
    await t.app.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('şifreli yazılır ve boş veritabanına birebir geri yüklenir', async () => {
    const { rows } = await writeBackup(t.app.deps.db, file, KEY);
    expect(rows).toBeGreaterThan(100);
    expect((await readFile(file)).includes(Buffer.from('okulyayin-veritabani'))).toBe(false);
    const db = await empty();
    expect((await restoreBackup(db, file, KEY)).rows).toBe(rows);
    const [a, b] = [await digest(t.app.deps.db), await digest(db)];
    for (const x of [a, b]) for (const skip of ['sessions', 'board_outbox']) delete x[skip];
    expect(b).toEqual(a);
    // Başvurular yeniden kurulmuş: okulu olmayan kayıt eklenemez
    await expect(db.insert(storedFiles).values({ schoolId: '00000000-0000-4000-8000-000000000000', name: 'x', contentType: 'x', data: Buffer.from('x') })).rejects.toThrow();
    // Dolu veritabanının üstüne yazılmaz
    await expect(restoreBackup(db, file, KEY)).rejects.toThrow(/boş değil/);
  });

  it('yanlış anahtar ve bozuk dosyada hiçbir şey değişmez', async () => {
    const db = await empty();
    const before = await digest(db);
    await expect(restoreBackup(db, file, `${KEY}x`)).rejects.toThrow();
    const broken = await readFile(file);
    broken[broken.length - 1]! ^= 1;
    await writeFile(join(dir, 'b.oyb'), broken);
    await expect(restoreBackup(db, join(dir, 'b.oyb'), KEY)).rejects.toThrow();
    expect(await digest(db)).toEqual(before);
    expect(await db.select().from(users).where(eq(users.email, SUPER.email))).toHaveLength(0);
  });

  it('günde bir gönderilir; depo hata verirse yeniden denenir', async () => {
    const { deps } = t.app;
    const calls: { url: string; auth: string; size: number }[] = [];
    let status = 500;
    vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
      calls.push({ url: String(url), auth: (init.headers as Record<string, string>).authorization!, size: (init.body as Blob).size });
      return new Response('', { status });
    });
    try {
      expect(await runDatabaseBackup(deps, new Date('2026-12-21T22:30:00Z'))).toBe(false); // Türkiye'de 01.30
      const now = new Date('2026-12-22T00:30:00Z'); // 03.30
      await expect(runDatabaseBackup(deps, now)).rejects.toThrow(/500/);
      status = 200;
      expect(await runDatabaseBackup(deps, now)).toBe(true);
      expect(await runDatabaseBackup(deps, new Date('2026-12-22T09:00:00Z'))).toBe(false);
      expect(calls).toHaveLength(2);
      expect(calls[1]!.url).toBe('https://depo.test/yedekler/okulyayin-gun-22.oyb');
      expect(calls[1]!.auth).toMatch(/^AWS4-HMAC-SHA256 Credential=erisim\/20261222\/auto\/s3\/aws4_request, .*Signature=[0-9a-f]{64}$/);
      expect(calls[1]!.size).toBeGreaterThan(1000);
      expect((await deps.db.select().from(platformSettings).where(eq(platformSettings.key, 'databaseBackup')))[0]!.value).toMatchObject({ day: '2026-12-22' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ayar yoksa yedek alınmaz; yarım ayarda eksikler bildirilir; sağlayıcı yasal sayfada yazar', async () => {
    const none = loadEnv(Object.fromEntries(Object.keys(ENV).map((k) => [k, ''])));
    expect(backupConfig(none)).toBeNull();
    expect(missingBackupEnv(none)).toEqual([]);
    expect(missingBackupEnv(loadEnv({ ...ENV, BACKUP_KEY: 'kısa', BACKUP_S3_ENDPOINT: 'http://depo.test' }))).toEqual(['BACKUP_KEY', 'BACKUP_S3_ENDPOINT']);
    expect((await t.app.inject('/gizlilik')).body).toContain('Örnek Bulut A.Ş. (Türkiye)');
  });
});
