/*
 * Giriş sayfasının sol tarafındaki pano ve telefon görsellerini yeniden üretir.
 * Pano ya da mobil "Bugün" ekranının görünümü değişince çalıştırılır.
 *
 * Yalnızca örnek (uydurma) verilerle çalışır: boş PGlite veritabanıyla açılan geliştirme sunucusu
 * "Örnek Anadolu Lisesi"ni kendisi oluşturur. Gerçek okul verisiyle çalıştırılmaz.
 *
 * Gerekenler (ayrı terminallerde):
 *   PGLITE_DIR=$(mktemp -d) npm run dev -w @okulpano/api      (boş veritabanı: örnek okul kurulur)
 *   npm run dev -w @okulpano/display                          (pano, 5174)
 *   cd mobile && npm run export:web                            (telefon ekranı /app altında sunulur)
 * Sonra:
 *   NODE_PATH=$(npm root -g) node scripts/giris-gorselleri.mjs
 * Çıktı: apps/admin/src/assets/giris/*.webp (Playwright ve ImageMagick "convert" gerekir)
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Playwright projede bağımlılık değil; genel kurulumdan (NODE_PATH) yüklenir
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const __dirname = dirname(fileURLToPath(import.meta.url));

const API = process.env.API_URL ?? 'http://localhost:3000';
const PANO = process.env.PANO_URL ?? 'http://localhost:5174/display/';
const OUT = resolve(__dirname, '../apps/admin/src/assets/giris');
// Görseldeki saat: okul günü, ders sırasında
const AT = '2026-12-15T11:16:00+03:00';

async function json(path, init = {}) {
  const res = await fetch(API + path, { ...init, headers: { 'content-type': 'application/json', ...init.headers } });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

(async () => {
  // Örnek okulun müdür hesabıyla görsele özel bir pano anahtarı alınır
  const { accessToken } = await json('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'mudur@okulpano.local', password: 'Mudur2026!' }) });
  const auth = { authorization: `Bearer ${accessToken}` };
  const me = await json('/api/me', { headers: auth });
  const schoolId = me.schools[0].id;
  const { token } = await json(`/api/schools/${schoolId}/screens`, { method: 'POST', headers: auth, body: JSON.stringify({ name: 'Giriş sayfası görseli' }) });

  const tmp = mkdtempSync(join(tmpdir(), 'giris-'));
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();

  // Pano: mevsime uymayan örnek duyuru ve kayan yazı çıkarılır, hava durumu örnek değerle doldurulur
  const tv = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, timezoneId: 'Europe/Istanbul' })).newPage();
  await tv.addInitScript((t) => localStorage.setItem('okulpano.deviceToken', t), token);
  await tv.route('**/api/display/weather*', (r) =>
    r.fulfill({ json: { temperature: 8, weatherCode: 2, isDay: true, high: 11, low: 3, city: 'Ankara', updatedAt: new Date(AT).toISOString(), alerts: [] } }),
  );
  await tv.route('**/api/display/state*', async (route) => {
    const res = await route.fetch();
    const data = await res.json();
    data.announcements = data.announcements.filter((a) => !/29 Ekim/.test(a.title));
    data.ticker = data.ticker.filter((t) => !/Cumhuriyet/.test(t.text));
    await route.fulfill({ response: res, json: data });
  });
  await tv.goto(`${PANO}?at=${encodeURIComponent(AT)}`);
  await tv.waitForTimeout(9000);
  await tv.screenshot({ path: join(tmp, 'pano.png') });

  // Telefon: öğretmenin "Bugün" ekranı, açık ve koyu tema
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 2, colorScheme: scheme, timezoneId: 'Europe/Istanbul' });
    const m = await ctx.newPage();
    await m.goto(`${API}/app/`);
    await m.waitForTimeout(3000);
    await m.locator('input').first().fill('ogretmen@okulpano.local');
    await m.locator('input[type=password]').first().fill('Ogretmen2026!');
    await m.keyboard.press('Enter');
    await m.waitForTimeout(6000);
    // "Android uygulaması" şeridi yalnızca web sürümünde çıkar; uygulamada yoktur
    await m
      .getByText('Android uygulaması', { exact: true })
      .evaluate((el) => {
        let n = el;
        while (n && !n.innerText.includes('İndir')) n = n.parentElement;
        if (n && n.offsetHeight < 200) n.style.display = 'none';
      })
      .catch(() => {});
    await m.waitForTimeout(500);
    await m.screenshot({ path: join(tmp, `telefon-${scheme}.png`) });
    await ctx.close();
  }
  await browser.close();

  const webp = (src, dst, width) =>
    execFileSync('convert', [join(tmp, src), '-resize', `${width}x`, '-quality', '86', '-define', 'webp:method=6', join(OUT, dst)]);
  webp('pano.png', 'pano.webp', 1600);
  webp('telefon-light.png', 'telefon-acik.webp', 660);
  webp('telefon-dark.png', 'telefon-koyu.webp', 660);
  console.log(`Görseller yazıldı: ${OUT}`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
