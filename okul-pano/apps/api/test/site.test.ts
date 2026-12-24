import { DPA_VERSION } from '@okulpano/shared';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contactRequests } from '../src/db/schema.ts';
import { createTestApp, login, SUPER, type TestCtx } from './helpers.ts';

/* Tanıtım sitesi: kök adreste tanıtım sayfası, yasal sayfalar, iletişim formu ve platform listesi */

let t: TestCtx;
beforeAll(async () => {
  t = await createTestApp({ SELLER_NAME: 'Deneme Satıcı', CONTACT_EMAIL: 'iletisim@ornek.test', SITE_HOME: 'on' });
});
afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

const valid = {
  topic: 'demo',
  name: 'Ayşe Örnek',
  role: 'Müdür',
  school: 'Örnek Anadolu Lisesi',
  city: 'Ankara / Çankaya',
  email: 'ayse@ornek.test',
  phone: '',
  time: 'Hafta içi sabah',
  message: 'Okulumuzda iki pano olacak.',
  consent: true,
  website: '',
};

describe('tanıtım sayfası kapalı (varsayılan)', () => {
  it('kök adres girişe gider; iletişim ve yasal sayfalar açık kalır', async () => {
    const off = await createTestApp();
    try {
      const r = await off.app.inject({ method: 'GET', url: '/' });
      expect(r.statusCode).toBe(302);
      expect(r.headers.location).toBe('/admin/');
      for (const url of ['/iletisim', '/kvkk', '/gizlilik']) expect((await off.app.inject({ method: 'GET', url })).statusCode, url).toBe(200);
    } finally {
      await off.app.close();
      await off.database.close();
    }
  });
});

describe('kısa giriş adresi', () => {
  it('/giris panelin giriş ekranına gider; sorgu korunur', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'admin-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>panel</title>');
    const t2 = await createTestApp({ ADMIN_DIST: dir });
    try {
      const r = await t2.app.inject({ method: 'GET', url: '/giris' });
      expect(r.statusCode).toBe(302);
      expect(r.headers.location).toBe('/admin/giris');
      expect((await t2.app.inject({ method: 'GET', url: '/giris?e=1' })).headers.location).toBe('/admin/giris?e=1');
      // Panelin kendi giriş rotası index.html'e düşer
      expect((await t2.app.inject({ method: 'GET', url: '/admin/giris' })).statusCode).toBe(200);
    } finally {
      await t2.app.close();
      await t2.database.close();
    }
  });
});

describe('tanıtım sitesi', () => {
  it('kök adres tanıtım sayfasını, satıcı bilgisini ve CSP başlığını verir; boş bilgi yer tutucu olur', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/' });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/html');
    expect(r.headers['content-security-policy']).toContain("script-src 'self'");
    expect(r.body).toContain('Sabah ilk iş');
    expect(r.body).toContain('Deneme Satıcı');
    // Satış yok: fiyat yerine teklif, satış sözleşmesi bağlantısı yok
    expect(r.body).toContain('Profesyonel');
    expect(r.body).not.toContain('mesafeli-satis');
    expect(r.body).not.toMatch(/<script>(?!<\/script>)/);
  });

  it('iletişim ve yasal sayfalar açılır; stil dosyası sunulur', async () => {
    for (const url of ['/iletisim', '/kvkk', '/gizlilik', '/kullanim-kosullari', '/veri-isleme-sozlesmesi', '/hesap-sil']) {
      expect((await t.app.inject({ method: 'GET', url })).statusCode, url).toBe(200);
    }
    // Satış başlayana kadar satış sözleşmeleri yayında değil
    for (const url of ['/mesafeli-satis', '/on-bilgilendirme']) expect((await t.app.inject({ method: 'GET', url })).statusCode, url).toBe(404);
    const dpa = await t.app.inject({ method: 'GET', url: '/veri-isleme-sozlesmesi' });
    expect(dpa.body).toContain(`Sürüm ${DPA_VERSION}`);
    expect(dpa.body).toContain('Render Services');
    const css = await t.app.inject({ method: 'GET', url: '/site/site.css' });
    expect(css.statusCode).toBe(200);
  });

  it('iletişim formu: eksik onay reddedilir, geçerli talep kaydedilir, bot tuzağı kaydetmez', async () => {
    const bad = await t.app.inject({ method: 'POST', url: '/api/contact', payload: { ...valid, consent: false } });
    expect(bad.statusCode).toBe(400);
    const ok = await t.app.inject({ method: 'POST', url: '/api/contact', payload: valid });
    expect(ok.statusCode).toBe(201);
    const bot = await t.app.inject({ method: 'POST', url: '/api/contact', payload: { ...valid, website: 'http://spam.test' } });
    expect(bot.statusCode).toBe(202);
    const rows = await t.database.db.select().from(contactRequests);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ topic: 'demo', phone: null, preferredTime: 'Hafta içi sabah', status: 'new' });
  });

  it('talepleri yalnızca platform yöneticisi görür ve yanıtlandı işaretler', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/platform/contact' })).statusCode).toBe(401);
    const { token } = await login(t.app, SUPER.email, SUPER.password);
    const auth = { authorization: `Bearer ${token}` };
    const list = await t.app.inject({ method: 'GET', url: '/api/platform/contact', headers: auth });
    expect(list.statusCode).toBe(200);
    const id = list.json()[0].id as string;
    const done = await t.app.inject({ method: 'PATCH', url: `/api/platform/contact/${id}`, headers: auth, payload: { status: 'done' } });
    expect(done.json()).toMatchObject({ status: 'done' });
    expect((await t.app.inject({ method: 'DELETE', url: `/api/platform/contact/${id}`, headers: auth })).statusCode).toBe(204);
  });
});
