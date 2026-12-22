import { openDatabase } from './db/client.ts';
import { restoreBackup } from './lib/platformBackup.ts';

// Günlük veritabanı yedeğini BOŞ bir veritabanına geri yükler (docs/veritabani-yedegi.md):
//   DATABASE_URL=... BACKUP_KEY=... node dist/restore.js okulyayin-gun-21.oyb
const file = process.argv[2];
const { DATABASE_URL, BACKUP_KEY } = process.env;
if (!file || !DATABASE_URL || !BACKUP_KEY) {
  console.error('Kullanım: DATABASE_URL=<boş veritabanı> BACKUP_KEY=<yedek anahtarı> node dist/restore.js <yedek dosyası>');
  process.exit(1);
}
const database = await openDatabase({ databaseUrl: DATABASE_URL });
try {
  const { rows, at } = await restoreBackup(database.db, file, BACKUP_KEY);
  console.log(`Geri yükleme bitti: ${rows} kayıt (yedek tarihi: ${at}).`);
} catch (err) {
  console.error('Geri yüklenemedi, veritabanı değişmedi:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await database.close();
}
