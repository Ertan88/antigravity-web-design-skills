import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { HARDEN_PUBLIC_API_SQL } from '../src/db/client.ts';

// Supabase'teki herkese açık REST rolleri (anon, authenticated) tablolara erişemez; tablonun sahibi erişmeye devam eder
describe('herkese açık veritabanı erişimi kapatılır', () => {
  it('rol yoksa hiçbir şey yapmaz', async () => {
    const db = new PGlite();
    await db.exec('CREATE TABLE public.users (id int, email text)');
    await db.exec(HARDEN_PUBLIC_API_SQL);
    const rls = await db.query<{ relrowsecurity: boolean }>("SELECT relrowsecurity FROM pg_class WHERE relname = 'users'");
    expect(rls.rows[0]?.relrowsecurity).toBe(false);
    await db.close();
  });

  it('anon ve authenticated okuyamaz, sahibi okur, sonradan açılan tablo da kapalıdır', async () => {
    const db = new PGlite();
    await db.exec(`
      CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE app LOGIN;
      GRANT USAGE, CREATE ON SCHEMA public TO app, anon, authenticated;
      SET ROLE app;
      CREATE TABLE public.users (id int, email text);
      INSERT INTO public.users VALUES (1, 'deneme@ornek.test');
      GRANT ALL ON public.users TO anon, authenticated;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated;
    `);
    await db.exec(HARDEN_PUBLIC_API_SQL);
    // Sahibi (uygulama) RLS'ye takılmaz
    expect((await db.query('SELECT * FROM public.users')).rows).toHaveLength(1);
    await db.exec('CREATE TABLE public.later (id int)');
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`RESET ROLE; SET ROLE ${role}`);
      await expect(db.query('SELECT * FROM public.users')).rejects.toThrow(/permission denied/);
      await expect(db.query('SELECT * FROM public.later')).rejects.toThrow(/permission denied/);
    }
    await db.exec('RESET ROLE');
    const rls = await db.query<{ relrowsecurity: boolean }>("SELECT relrowsecurity FROM pg_class WHERE relname = 'users'");
    expect(rls.rows[0]?.relrowsecurity).toBe(true);
    await db.close();
  });
});
