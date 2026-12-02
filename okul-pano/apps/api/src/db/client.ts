import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema.ts';

export type DB = NodePgDatabase<typeof schema>;

export interface Database {
  db: DB;
  driver: 'postgres' | 'pglite';
  close(): Promise<void>;
}

function migrationsFolder(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // Kaynak: src/db/client.ts -> ../../drizzle, derlenmiş: dist/index.js -> ../drizzle
  const candidates = [resolve(here, '../../drizzle'), resolve(here, '../drizzle')];
  const found = candidates.find((c) => existsSync(resolve(c, 'meta/_journal.json')));
  if (!found) throw new Error('Veritabanı göç (migration) klasörü bulunamadı.');
  return found;
}

/**
 * Supabase gibi barındırmalarda veritabanının yanında herkese açık bir REST adresi (Data API) bulunur ve
 * `anon` / `authenticated` rolleriyle public şemadaki tablolara erişir. Uygulama bu adresi hiç kullanmaz
 * (veritabanına doğrudan bağlanır), bu yüzden açılışta bu roller tablolardan tamamen çıkarılır ve
 * uygulamanın sahibi olduğu tablolarda satır güvenliği (RLS) açılır. Tablonun sahibi RLS'ye takılmaz;
 * sahibi olmadığımız tablolarda RLS açılmaz (uygulama kendini kilitlemesin). Bu roller yoksa hiçbir şey yapılmaz.
 */
export const HARDEN_PUBLIC_API_SQL = `
DO $$
DECLARE r record;
DECLARE roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles FROM pg_roles WHERE rolname IN ('anon', 'authenticated');
  IF roles IS NULL THEN RETURN; END IF;
  FOR r IN SELECT tablename, tableowner FROM pg_tables WHERE schemaname = 'public' LOOP
    IF r.tableowner = current_user THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
    END IF;
  END LOOP;
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %s', roles);
  EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %s', roles);
  EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %s', roles);
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %s', roles);
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %s', roles);
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %s', roles);
END $$;`;

/**
 * DATABASE_URL verilirse PostgreSQL'e bağlanır; verilmezse gömülü PGlite kullanılır
 * (kurulum gerektirmeyen gerçek Postgres). Açılışta göçler otomatik uygulanır.
 */
export async function openDatabase(opts: { databaseUrl?: string; pgliteDir?: string; inMemory?: boolean }): Promise<Database> {
  const folder = migrationsFolder();

  if (opts.databaseUrl) {
    const pg = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    const pool = new pg.default.Pool({ connectionString: opts.databaseUrl, max: 10 });
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: folder });
    try {
      await pool.query(HARDEN_PUBLIC_API_SQL);
    } catch (e) {
      console.error('Herkese açık veritabanı erişimi kapatılamadı:', e);
    }
    return { db, driver: 'postgres', close: () => pool.end() };
  }

  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const { migrate } = await import('drizzle-orm/pglite/migrator');
  let client: InstanceType<typeof PGlite>;
  if (opts.inMemory) {
    client = new PGlite();
  } else {
    const dir = resolve(opts.pgliteDir ?? './data/pglite');
    mkdirSync(dir, { recursive: true });
    client = new PGlite(dir);
  }
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: folder });
  return { db: db as unknown as DB, driver: 'pglite', close: () => client.close() };
}
