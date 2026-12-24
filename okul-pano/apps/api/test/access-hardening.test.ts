import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/* Yetki, oturum ve veri denetimleri: destek ve tahtalar, toplu kilitleme, paket kilidi, istek sınırı, oturum yenileme, sorun fotoğrafı, geçmiş */

const mails: { to: string; text: string }[] = [];
vi.mock('../src/lib/mailer.ts', async (original) => ({
  ...(await original<typeof import('../src/lib/mailer.ts')>()),
  mailConfigured: () => true,
  trySendMail: async (_env: unknown, m: { to: string; text: string }) => (mails.push(m), true),
}));

const { client, createTestApp, expectStatus, login, multipartBody, PNG_1PX, SUPER } = await import('./helpers.ts');
const schema = await import('../src/db/schema.ts');
const { NOT_COPIED, SCHOOL_DATA } = await import('../src/lib/schoolTables.ts');
const { isTrustedProxy } = await import('../src/lib/clientIp.ts');
type Client = ReturnType<typeof client>;

const OWNER = { email: 'mudur@yetki.test', password: 'MudurYetki42-Kx7vq' };
const TEACHER = { email: 'ogretmen@yetki.test', password: 'OgretYetki42-Kx7vq' };
let t: Awaited<ReturnType<typeof createTestApp>>;
let root: Client;
let owner: Client;
let teacher: Client;
let teacherId: string;
let schoolId: string;
let s: string;
const db = () => t.database.db;

beforeAll(async () => {
  t = await createTestApp();
  root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const r = await root.post('/api/platform/schools', { name: 'Yetki', slug: 'yetki-okulu', plan: 'pro', ownerEmail: OWNER.email, ownerName: 'Yetki Müdürü', ownerPassword: OWNER.password });
  expectStatus(r, 201);
  schoolId = r.json().id;
  s = `/api/schools/${schoolId}`;
  owner = client(t.app, (await login(t.app, OWNER.email, OWNER.password)).token);
  teacherId = (await owner.post(`${s}/teachers`, { fullName: 'Nöbet Deneme' })).json().id;
  expectStatus(await owner.post(`${s}/members`, { email: TEACHER.email, fullName: 'Nöbet Deneme', password: TEACHER.password, role: 'editor', permissions: [], teacherId }), 201);
  teacher = client(t.app, (await login(t.app, TEACHER.email, TEACHER.password)).token);
  await db().insert(schema.boards).values(['9/A', '9/B', '9/C'].map((name) => ({ schoolId, name })));
});
afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('akıllı tahta yetkileri', () => {
  it('destek erişimi tahtaları yalnızca görür', async () => {
    await db().update(schema.schools).set({ supportAccessUntil: new Date(Date.now() + 3600_000) }).where(eq(schema.schools.id, schoolId));
    const [b] = await db().select().from(schema.boards).where(eq(schema.boards.schoolId, schoolId));
    expectStatus(await root.get(`${s}/boards`), 200);
    for (const p of ['lock-all', 'shutdown-all', 'jobs', 'update', 'notice', `${b!.id}/lock`, `${b!.id}/unlock`]) expectStatus(await root.post(`${s}/boards/${p}`, {}), 403);
    expectStatus(await root.del(`${s}/boards/${b!.id}`), 403);
    expectStatus(await root.patch(s, { settings: { boardVolumeMax: 10 } }), 403);
    await db().update(schema.schools).set({ supportAccessUntil: null }).where(eq(schema.schools.id, schoolId));
  });

  it('tek tahtayı açmış olmak bütün tahtaları kilitleme yetkisi vermez; o günün nöbetçisi kilitler', async () => {
    const [u] = await db().select().from(schema.users).where(eq(schema.users.email, TEACHER.email));
    await db().update(schema.boards).set({ unlockedBy: u!.id, unlockedUntil: new Date(Date.now() + 3600_000) }).where(eq(schema.boards.schoolId, schoolId));
    expectStatus(await teacher.post(`${s}/boards/lock-all`, {}), 403);
    const now = new Date();
    const local = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Istanbul' }));
    const month = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}`;
    expectStatus(await owner.post(`${s}/duties`, { month, weekday: ((local.getDay() + 6) % 7) + 1, area: 'Zemin Kat', teacherId, sortOrder: 0 }), 201);
    const r = await teacher.post(`${s}/boards/lock-all`, {});
    expectStatus(r, 200);
    expect(r.json().count).toBe(3);
  });

  it('paket kilidi adresin farklı yazılmasıyla aşılmaz', async () => {
    await db().update(schema.schools).set({ plan: 'basic' }).where(eq(schema.schools.id, schoolId));
    for (const p of ['boards', '%62oards', '%63onduct/criteria']) expect((await owner.get(`${s}/${p}`)).json().error, p).toBe('feature_locked');
    await db().update(schema.schools).set({ plan: 'pro' }).where(eq(schema.schools.id, schoolId));
  });
});

describe('istek sınırı', () => {
  it('başlığa eklenen sahte adres sayacı sıfırlamaz; farklı istemciler ayrı sayılır', async () => {
    const left = async (xff: string, remoteAddress = '10.1.2.3') =>
      Number((await t.app.inject({ url: '/api/board/pairings/00000000-0000-4000-8000-000000000000', remoteAddress, headers: { 'x-forwarded-for': xff } })).headers['x-ratelimit-remaining']);
    const first = await left('198.51.100.7, 172.70.1.1');
    expect(await left('1.1.1.9, 198.51.100.7, 172.70.1.1')).toBe(first - 1);
    expect(await left('203.0.113.5, 172.70.1.1')).toBe(first);
    // Önünde ara sunucu olmayan istemcinin başlığına hiç bakılmaz
    const direct = await left('9.9.9.1', '198.51.100.99');
    expect(await left('9.9.9.2', '198.51.100.99')).toBe(direct - 1);
    expect(isTrustedProxy('::ffff:10.0.0.1')).toBe(true);
    expect(isTrustedProxy('8.8.8.8')).toBe(false);
  });
});

describe('oturum yenileme', () => {
  const refresh = async (token: string) => {
    const r = await t.app.inject({ method: 'POST', url: '/api/auth/refresh', payload: { refreshToken: token } });
    return { status: r.statusCode, token: r.statusCode === 200 ? (r.json().refreshToken as string) : '' };
  };

  it('yanıt telefona ulaşmazsa eski anahtarla devam edilir; yeni anahtar kullanılınca eskisi geçersizdir', async () => {
    const first = (await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { ...TEACHER, client: 'mobile' } })).json().refreshToken as string;
    const lost = await refresh(first);
    expect(lost.status).toBe(200);
    // Yanıt kayboldu, telefon bir saat sonra eski anahtarı yeniden gönderir
    await db().update(schema.sessions).set({ createdAt: new Date(Date.now() - 3600_000) });
    const again = await refresh(first);
    expect(again.status).toBe(200);
    // Kaybolan anahtar artık işe yaramaz
    expect((await refresh(lost.token)).status).toBe(401);
    const next = await refresh(again.token);
    expect(next.status).toBe(200);
    expect((await refresh(first)).status).toBe(401);
    await t.app.inject({ method: 'POST', url: '/api/auth/logout', payload: { refreshToken: next.token } });
    expect((await refresh(next.token)).status).toBe(401);
  });

  it('aynı anda yenileyen iki sekmenin ikisi de açık kalır', async () => {
    const first = (await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { ...TEACHER, client: 'mobile' } })).json().refreshToken as string;
    const [a, b] = [await refresh(first), await refresh(first)];
    expect((await refresh(a.token)).status).toBe(200);
    expect((await refresh(b.token)).status).toBe(200);
  });
});

describe('okul verisi', () => {
  it('okul kimliği taşıyan her tablo ya listededir ya da nedeniyle dışarıda bırakılmıştır', () => {
    const all = (Object.values(schema) as unknown[]).filter((x): x is PgTable => x instanceof PgTable);
    const owned = all.filter((x) => getTableConfig(x).columns.some((c) => c.name === 'school_id'));
    const listed = new Set<PgTable>(SCHOOL_DATA.map((d) => d.table));
    // Oturum açma kayıtları ve kişi bağlantıları gibi okula ait olmayanlarda bu sütun yoktur
    expect(owned.filter((x) => !listed.has(x) && !NOT_COPIED.has(x)).map((x) => getTableConfig(x).name)).toEqual([]);
    expect(owned.filter((x) => listed.has(x) && NOT_COPIED.has(x))).toEqual([]);
  });

  it('dışa aktarılan dosyada tahtalar var, anahtarları yok', async () => {
    const data = (await owner.get(`${s}/export`)).json();
    expect(data.tahtalar).toHaveLength(3);
    for (const key of ['tokenHash', 'secret', 'grubHash', 'lastIp']) expect(data.tahtalar[0]).not.toHaveProperty(key);
    expect(data).toHaveProperty('isletmeler');
  });

  it('sorun fotoğrafı açık adresten verilmez, imzalı adresle açılır', async () => {
    const up = multipartBody('file', 'a.png', PNG_1PX, 'image/png');
    const token = (await login(t.app, TEACHER.email, TEACHER.password)).token;
    const { url } = (await t.app.inject({ method: 'POST', url: `${s}/issues/photo`, headers: { ...up.headers, authorization: `Bearer ${token}` }, payload: up.payload })).json() as { url: string };
    const plain = url.split('?')[0]!;
    const issue = { category: 'other', location: 'Koridor', description: 'Deneme sorunu', urgent: false };
    // İmzasız adres (ör. okulun logosu) sorun fotoğrafı yapılamaz
    expectStatus(await teacher.post(`${s}/issues`, { ...issue, photoUrl: plain }), 400);
    const made = await teacher.post(`${s}/issues`, { ...issue, photoUrl: url });
    expectStatus(made, 201);
    const { photoUrl } = (await owner.get(`${s}/issues/${made.json().id}`)).json() as { photoUrl: string };
    expect((await t.app.inject({ url: photoUrl })).rawPayload.equals(PNG_1PX)).toBe(true);
    expectStatus(await t.app.inject({ url: plain }), 404);
    expectStatus(await t.app.inject({ url: plain.replace('.png', '.%70ng') }), 404);
    expectStatus(await t.app.inject({ url: photoUrl.replace(/until=\d+/, 'until=99999999999999') }), 404);
  });
});

describe('etkinlik geçmişi ve platformun şifre işlemi', () => {
  it('geçmişi yalnızca müdür temizler; temizleme kaydı kalır', async () => {
    expectStatus(await teacher.del(`${s}/audit`), 403);
    expectStatus(await root.del(`${s}/audit`), 403);
    const r = await owner.del(`${s}/audit`);
    expectStatus(r, 200);
    expect(r.json().count).toBeGreaterThan(0);
    const rows = (await owner.get(`${s}/audit`)).json() as { entity: string }[];
    expect(rows.map((x) => x.entity)).toEqual(['Etkinlik geçmişi']);
  });

  it('platform şifre üretmez: bağlantı kişiye gider, şifre kişi belirleyince değişir', async () => {
    const acc = (await root.get(`/api/platform/accounts?email=${encodeURIComponent(TEACHER.email)}`)).json() as { id: string };
    const r = await root.post(`/api/platform/accounts/${acc.id}/password`, {});
    expectStatus(r, 200);
    expect(r.json()).toEqual({ linkSent: true, email: TEACHER.email });
    const mail = mails.findLast((m) => m.to === TEACHER.email)!;
    await login(t.app, TEACHER.email, TEACHER.password);
    const token = decodeURIComponent(/token=(\S+)/.exec(mail.text)![1]!);
    expectStatus(await t.app.inject({ method: 'POST', url: '/api/invites/accept', payload: { token, password: 'Kendi-Sifrem-77!' } }), 200);
    await login(t.app, TEACHER.email, 'Kendi-Sifrem-77!');
    expect(await db().select().from(schema.auditLogs).where(and(eq(schema.auditLogs.schoolId, schoolId), eq(schema.auditLogs.userId, acc.id)))).toBeDefined();
  });
});
