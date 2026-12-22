import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, openAsBlob } from 'node:fs';
import { appendFile, mkdtemp, open, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { eq, sql } from 'drizzle-orm';
import type { AppDeps } from '../context.ts';
import type { DB } from '../db/client.ts';
import { platformSettings } from '../db/schema.ts';
import type { Env } from '../env.ts';

/*
 * Günlük veritabanı yedeği: bütün tablolar tek dosyada sıkıştırılır, sunucudan çıkmadan AES-256-GCM ile şifrelenir ve
 * S3 uyumlu bir depoya gönderilir. Depo sağlayıcısı içeriği okuyamaz; anahtar (BACKUP_KEY) yalnızca sunucu ayarındadır.
 *
 * Dosya: "OKYB1\n" + 12 bayt iv + şifreli gzip + 16 bayt etiket. İçi satır satır JSON: önce başlık, sonra her tablo için
 * bir tanım satırı ve kayıtları ('[' ile), dosya sütunları kaydın ardından parça parça ('+' ile). Ayın gününe göre 31 ad döner; yenisi eskisinin üstüne yazılır, 31 günden eski yedek kalmaz.
 */
const MAGIC = Buffer.from('OKYB1\n');
const IV = 12;
const TAG = 16;
const SETTING = 'databaseBackup';
/** Yedeğe girmeyenler: açık oturumlar (geri yüklenince eski anahtarlar canlanmasın), bir günlük dosyalar */
const SKIP = new Set(['sessions', 'board_outbox']);
/** Yedek saati (Türkiye saatiyle bu saatten sonraki ilk saatlik denetimde alınır) */
const FROM_HOUR = 3;
const RESTORE_BATCH_BYTES = 1024 * 1024;
/** Dosya sütunları bu boyda parçalarla okunur: küçük sunucuda 50 MB'lık dosya belleği taşırmasın */
const PIECE = 2 * 1024 * 1024;

export interface BackupConfig {
  endpoint: string;
  bucket: string;
  region: string;
  accessKey: string;
  secretKey: string;
  key: string;
  provider: string;
}

const REQUIRED = ['BACKUP_KEY', 'BACKUP_S3_ENDPOINT', 'BACKUP_S3_BUCKET', 'BACKUP_S3_ACCESS_KEY', 'BACKUP_S3_SECRET_KEY', 'BACKUP_PROVIDER'] as const;

/** Anahtar en az 32 karakter, adres https olmalı */
const valid = (env: Env, k: (typeof REQUIRED)[number]) => {
  const v = env[k];
  if (!v) return false;
  if (k === 'BACKUP_KEY') return v.length >= 32;
  return k !== 'BACKUP_S3_ENDPOINT' || (v.startsWith('https://') && URL.canParse(v));
};

/** Ayarların hepsi varsa yapılandırma; yoksa null (yarım ayarda eksikler `missingBackupEnv` ile bildirilir) */
export function backupConfig(env: Env): BackupConfig | null {
  if (REQUIRED.some((k) => !valid(env, k))) return null;
  return {
    endpoint: env.BACKUP_S3_ENDPOINT!.replace(/\/$/, ''),
    bucket: env.BACKUP_S3_BUCKET!,
    region: env.BACKUP_S3_REGION,
    accessKey: env.BACKUP_S3_ACCESS_KEY!,
    secretKey: env.BACKUP_S3_SECRET_KEY!,
    key: env.BACKUP_KEY!,
    provider: env.BACKUP_PROVIDER!,
  };
}

export function missingBackupEnv(env: Env): string[] {
  return REQUIRED.every((k) => !env[k]) ? [] : REQUIRED.filter((k) => !valid(env, k));
}

const fileKey = (key: string) => createHash('sha256').update(`okulyayin:yedek:${key}`).digest();
type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type Exec = Pick<Tx, 'execute'>;
const rowsOf = async <T>(db: Exec, q: Parameters<Tx['execute']>[0]) => (await db.execute(q)).rows as T[];

const tablesOf = async (db: Exec) =>
  (await rowsOf<{ name: string }>(db, sql`select tablename as name from pg_tables where schemaname = 'public' order by tablename`)).map((r) => r.name);
const columnsOf = (db: Exec) =>
  rowsOf<{ table: string; column: string; type: string }>(
    db,
    sql`select table_name as "table", column_name as "column", data_type as "type" from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position`,
  );
const migrationOf = async (db: Exec) => (await rowsOf<{ at: string }>(db, sql`select max(created_at)::text as at from drizzle.__drizzle_migrations`))[0]?.at ?? '';

/** Bütün veritabanını şifreli dosyaya yazar (tek anlık görüntü; bellekte aynı anda az sayıda kayıt durur) */
export async function writeBackup(db: DB, path: string, key: string, now = new Date()): Promise<{ rows: number; bytes: number }> {
  const iv = randomBytes(IV);
  const cipher = createCipheriv('aes-256-gcm', fileKey(key), iv);
  let rows = 0;
  await writeFile(path, Buffer.concat([MAGIC, iv]), { mode: 0o600 });
  await db.transaction(
    async (tx) => {
      async function* lines() {
        const columns = await columnsOf(tx);
        yield `${JSON.stringify({ format: 'okulyayin-veritabani', at: now.toISOString(), migration: await migrationOf(tx) })}\n`;
        for (const table of await tablesOf(tx)) {
          if (SKIP.has(table)) continue;
          const cols = columns.filter((c) => c.table === table);
          yield `${JSON.stringify({ table, columns: cols.map((c) => c.column) })}\n`;
          const files = cols.filter((c) => c.type === 'bytea').map((c) => c.column);
          const step = files.length ? 1 : 500;
          const fields = sql.join(
            cols.map((c) => (files.includes(c.column) ? sql`case when ${sql.identifier(c.column)} is null then null else ''::bytea end as ${sql.identifier(c.column)}` : sql.identifier(c.column))),
            sql`, `,
          );
          await tx.execute(sql`declare yedek no scroll cursor for select t.ctid::text as tid, (select row_to_json(x)::text from (select ${fields}) x) as j from ${sql.identifier(table)} t`);
          for (;;) {
            const part = await rowsOf<{ tid: string; j: string }>(tx, sql.raw(`fetch ${step} from yedek`));
            for (const r of part) {
              yield `[${r.j}]\n`;
              for (const column of files) {
                for (let from = 1; ; from += PIECE) {
                  const [p] = await rowsOf<{ hex: string | null }>(
                    tx,
                    sql`select encode(substring(${sql.identifier(column)} from ${from}::int for ${PIECE}::int), 'hex') as hex from ${sql.identifier(table)} where ctid = ${r.tid}::tid`,
                  );
                  if (p?.hex) yield `+${JSON.stringify({ column, hex: p.hex })}\n`;
                  if ((p?.hex?.length ?? 0) < PIECE * 2) break;
                }
              }
            }
            rows += part.length;
            if (part.length < step) break;
          }
          await tx.execute(sql`close yedek`);
        }
      }
      await pipeline(lines(), createGzip(), cipher, createWriteStream(path, { flags: 'a' }));
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
  await appendFile(path, cipher.getAuthTag());
  return { rows, bytes: (await stat(path)).size };
}

/**
 * Yedeği boş bir veritabanına geri yükler. Hepsi tek işlemde yapılır: dosya bozuksa, anahtar yanlışsa ya da bir kayıt
 * yüklenemezse hiçbir şey değişmez. Veritabanı, yedeği alan sürümle aynı göçte olmalıdır.
 */
export async function restoreBackup(db: DB, path: string, key: string): Promise<{ rows: number; at: string }> {
  const size = (await stat(path)).size;
  if (size <= MAGIC.length + IV + TAG) throw new Error('Dosya bir Okul Yayın veritabanı yedeği değil.');
  const head = Buffer.alloc(MAGIC.length + IV);
  const tag = Buffer.alloc(TAG);
  const fh = await open(path, 'r');
  try {
    await fh.read(head, 0, head.length, 0);
    await fh.read(tag, 0, TAG, size - TAG);
  } finally {
    await fh.close();
  }
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Dosya bir Okul Yayın veritabanı yedeği değil.');
  const decipher = createDecipheriv('aes-256-gcm', fileKey(key), head.subarray(MAGIC.length));
  decipher.setAuthTag(tag);

  return db.transaction(async (tx) => {
    const [used] = await rowsOf<{ n: number }>(tx, sql`select count(*)::int as n from users`);
    if (used!.n > 0) throw new Error('Veritabanı boş değil. Yedek yalnızca boş bir veritabanına yüklenir.');
    const existing = new Set(await tablesOf(tx));
    // Başvurular yükleme bitince yeniden kurulur; böylece tabloların sırası önemli olmaz ve bütünlük en sonda denetlenir
    const fks = await rowsOf<{ t: string; c: string; def: string }>(
      tx,
      sql`select conrelid::regclass::text as t, quote_ident(conname) as c, pg_get_constraintdef(oid) as def from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`,
    );
    for (const f of fks) await tx.execute(sql.raw(`alter table ${f.t} drop constraint ${f.c}`));
    for (const t of existing) await tx.execute(sql`delete from ${sql.identifier(t)}`);

    let at = '';
    let rows = 0;
    let table = '';
    let columns: string[] = [];
    let batch: string[] = [];
    let bytes = 0;
    /** Son eklenen kaydın yeri: dosya parçaları buna eklenir */
    let tid = '';
    const flush = async () => {
      if (!batch.length) return;
      const cols = sql.join(columns.map((c) => sql.identifier(c)), sql`, `);
      const added = await rowsOf<{ tid: string }>(
        tx,
        sql`insert into ${sql.identifier(table)} (${cols}) select ${cols} from json_populate_recordset(null::${sql.identifier(table)}, ${`[${batch.join(',')}]`}::json) returning ctid::text as tid`,
      );
      tid = added.at(-1)!.tid;
      rows += batch.length;
      batch = [];
      bytes = 0;
    };
    const line = async (text: string) => {
      if (text.startsWith('[')) {
        batch.push(text.slice(1, -1));
        bytes += text.length;
        if (bytes > RESTORE_BATCH_BYTES) await flush();
        return;
      }
      await flush();
      if (text.startsWith('+')) {
        const p = JSON.parse(text.slice(1)) as { column: string; hex: string };
        const col = sql.identifier(p.column);
        [{ tid }] = (await rowsOf<{ tid: string }>(tx, sql`update ${sql.identifier(table)} set ${col} = ${col} || decode(${p.hex}, 'hex') where ctid = ${tid}::tid returning ctid::text as tid`)) as [{ tid: string }];
        return;
      }
      const o = JSON.parse(text) as { format?: string; at: string; migration: string; table: string; columns: string[] };
      if (o.format) {
        if (o.migration !== (await migrationOf(tx))) throw new Error('Yedek başka bir uygulama sürümüyle alınmış. Yedeğin alındığı tarihteki sürümle geri yükleyin.');
        at = o.at;
        return;
      }
      if (!existing.has(o.table)) throw new Error(`Yedekteki tablo bu sürümde yok: ${o.table}`);
      table = o.table;
      columns = o.columns;
    };
    await pipeline(createReadStream(path, { start: head.length, end: size - TAG - 1 }), decipher, createGunzip(), async (source: AsyncIterable<Buffer>) => {
      let rest: Buffer[] = [];
      for await (const chunk of source) {
        let from = 0;
        for (let i = chunk.indexOf(10); i >= 0; i = chunk.indexOf(10, from)) {
          await line(Buffer.concat([...rest, chunk.subarray(from, i)]).toString('utf8'));
          rest = [];
          from = i + 1;
        }
        if (from < chunk.length) rest.push(chunk.subarray(from));
      }
      if (rest.length || !at) throw new Error('Yedek dosyası eksik.');
      await flush();
    });
    for (const f of fks) await tx.execute(sql.raw(`alter table ${f.t} add constraint ${f.c} ${f.def}`));
    return { rows, at };
  });
}

/** S3 uyumlu depoya tek PUT (AWS imzası, sürüm 4). İçerik HTTPS ile gider ve zaten şifrelidir. */
export async function uploadBackup(cfg: BackupConfig, name: string, path: string, now = new Date()): Promise<void> {
  const url = new URL(`${cfg.endpoint}/${encodeURIComponent(cfg.bucket)}/${encodeURIComponent(name)}`);
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = stamp.slice(0, 8);
  const signed = 'host;x-amz-content-sha256;x-amz-date';
  const request = ['PUT', url.pathname, '', `host:${url.host}`, 'x-amz-content-sha256:UNSIGNED-PAYLOAD', `x-amz-date:${stamp}`, '', signed, 'UNSIGNED-PAYLOAD'].join('\n');
  const scope = `${day}/${cfg.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, createHash('sha256').update(request).digest('hex')].join('\n');
  const hmac = (k: string | Buffer, v: string) => createHmac('sha256', k).update(v).digest();
  const key = hmac(hmac(hmac(hmac(`AWS4${cfg.secretKey}`, day), cfg.region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  const res = await fetch(url, {
    method: 'PUT',
    body: await openAsBlob(path),
    headers: {
      'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
      'x-amz-date': stamp,
      authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKey}/${scope}, SignedHeaders=${signed}, Signature=${signature}`,
    },
    signal: AbortSignal.timeout(15 * 60_000),
  });
  if (!res.ok) throw new Error(`Yedek deposu ${res.status} yanıtı verdi: ${(await res.text()).slice(0, 300)}`);
}

let running = false;

/** Saatte bir çağrılır: bugünün yedeği alınmadıysa alır. Depoya ulaşılamazsa bir sonraki saatte yeniden dener. */
export async function runDatabaseBackup(deps: AppDeps, now = new Date()): Promise<boolean> {
  const cfg = backupConfig(deps.env);
  if (!cfg || running) return false;
  // Türkiye saati (UTC+3, yaz saati yok)
  const local = new Date(now.getTime() + 3 * 3600_000).toISOString();
  const day = local.slice(0, 10);
  if (Number(local.slice(11, 13)) < FROM_HOUR) return false;
  const [last] = await deps.db.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, SETTING));
  if (last?.value.day === day) return false;
  running = true;
  const dir = await mkdtemp(join(tmpdir(), 'okulyayin-yedek-'));
  try {
    const path = join(dir, 'yedek');
    const { rows, bytes } = await writeBackup(deps.db, path, cfg.key, now);
    await uploadBackup(cfg, `okulyayin-gun-${day.slice(8)}.oyb`, path, now);
    const value = { day, at: now.toISOString(), rows, bytes };
    await deps.db.insert(platformSettings).values({ key: SETTING, value }).onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedAt: now } });
    console.info(`Veritabanı yedeği alındı: ${rows} kayıt, ${Math.round(bytes / 1024)} KB.`);
    return true;
  } finally {
    running = false;
    await rm(dir, { recursive: true, force: true });
  }
}
