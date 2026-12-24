import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/* Hesap güvenliği: var olan hesap onaysız eklenmez, şifresi okula verilmez; destek erişimi iz bırakamaz; müdür habersiz değişmez */

const mails: { to: string; subject: string; text: string }[] = [];
let mailWorks = true;
vi.mock('../src/lib/mailer.ts', async (original) => ({
  ...(await original<typeof import('../src/lib/mailer.ts')>()),
  mailConfigured: () => mailWorks,
  trySendMail: async (_env: unknown, m: { to: string; subject: string; text: string }) => {
    if (mailWorks) mails.push(m);
    return mailWorks;
  },
}));

const { client, createTestApp, expectStatus, login, SUPER } = await import('./helpers.ts');
const { memberships, notifications, ownerChanges, schools, users } = await import('../src/db/schema.ts');
const { OWNER_CHANGE_WAIT_MS, runOwnerChanges } = await import('../src/lib/ownerChange.ts');
type Client = ReturnType<typeof client>;

const PW = 'Kuvvetli-Sifre-91!';
let t: Awaited<ReturnType<typeof createTestApp>>;
let root: Client;
let a: Client;
let b: Client;
let A: string;
let B: string;
const lastToken = (to: string) => decodeURIComponent(/token=(\S+)/.exec(mails.findLast((m) => m.to === to)!.text)![1]!);
const post = (url: string, payload: object) => t.app.inject({ method: 'POST', url, payload });
const db = () => t.database.db;
const member = async (email: string, schoolId: string) =>
  (await db().select({ id: memberships.id, role: memberships.role }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(eq(users.email, email), eq(memberships.schoolId, schoolId))))[0];

async function school(n: string) {
  const r = await root.post('/api/platform/schools', { name: `Okul ${n}`, slug: `okul-${n}`, plan: 'pro', maxScreens: 3, ownerEmail: `mudur-${n}@test.local`, ownerName: `Müdür ${n}`, ownerPassword: PW });
  expectStatus(r, 201);
  return { id: r.json().id as string, c: client(t.app, (await login(t.app, `mudur-${n}@test.local`, PW)).token) };
}
beforeAll(async () => {
  t = await createTestApp();
  root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  ({ id: A, c: a } = await school('a'));
  ({ id: B, c: b } = await school('b'));
});
afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('var olan hesabı ekleme', () => {
  const add = { email: 'mudur-a@test.local', fullName: 'Başka Ad', role: 'editor', permissions: [] };

  it('onaysız eklenmez, bağlantı isteyene gösterilmez, reddedilirse üyelik açılmaz', async () => {
    const r = await b.post(`/api/schools/${B}/members`, add);
    expectStatus(r, 202);
    expect(r.body).not.toContain('token');
    expect(await member('mudur-a@test.local', B)).toBeUndefined();
    const token = lastToken('mudur-a@test.local');
    expect((await t.app.inject({ url: `/api/join/${token}` })).json()).toMatchObject({ kind: 'join', role: 'Editör' });
    expectStatus(await post('/api/join/answer', { token, accept: false }), 200);
    expect(await member('mudur-a@test.local', B)).toBeUndefined();
    expectStatus(await post('/api/join/answer', { token, accept: true }), 404);
  });

  it('onaylanınca eklenir; şifresini iki okul da belirleyemez, bağlantı kişiye gider', async () => {
    expectStatus(await b.post(`/api/schools/${B}/members`, add), 202);
    const token = lastToken('mudur-a@test.local');
    expect((await post('/api/join/answer', { token, accept: true })).json().setPassword).toBeNull();
    const m = (await member('mudur-a@test.local', B))!;
    expect(m.role).toBe('editor');
    const r = await b.post(`/api/schools/${B}/members/${m.id}/password`, { acceptsLink: true, password: 'Baska-Sifre-77!x' });
    expect(r.json()).toMatchObject({ password: null, linkSent: true });
    // Eski uygulama sürümü boş şifre göstermesin diye açıklamalı yanıt alır
    expectStatus(await b.post(`/api/schools/${B}/members/${m.id}/password`, {}), 409);
    await login(t.app, 'mudur-a@test.local', PW);
    // Kişi bağlantıyla kendi şifresini belirler
    const reset = lastToken('mudur-a@test.local');
    expectStatus(await post('/api/invites/accept', { token: reset, password: 'Yepyeni-Parola-55!' }), 200);
    a = client(t.app, (await login(t.app, 'mudur-a@test.local', 'Yepyeni-Parola-55!')).token);
  });

  it('kadrodan davet de onay ister; e-posta gitmiyorsa istek açılmaz', async () => {
    const teacher = (await a.post(`/api/schools/${A}/teachers`, { fullName: 'Deneme Öğretmen', email: 'mudur-b@test.local' })).json() as { id: string };
    mailWorks = false;
    expectStatus(await a.post(`/api/schools/${A}/enrollments/invite`, { teacherId: teacher.id }), 400);
    mailWorks = true;
    const r = await a.post(`/api/schools/${A}/enrollments/invite`, { teacherId: teacher.id });
    expect(r.json()).toMatchObject({ awaitingConsent: true, inviteUrl: null });
    expect(await member('mudur-b@test.local', A)).toBeUndefined();
  });

  it('okul kendi açtığı ve başka okula bağlı olmayan hesabın şifresini sıfırlar', async () => {
    const r = await a.post(`/api/schools/${A}/members`, { email: 'kendi@test.local', fullName: 'Kendi Üyesi', role: 'editor', permissions: [] });
    expectStatus(r, 201);
    expect((await a.post(`/api/schools/${A}/members/${r.json().id}/password`, {})).json().password).toBeTruthy();
    // Geçici şifresini değiştirmemiş kişi başka okulu onaylarken kendi şifresini belirler: ilk okul o şifreyi biliyordu
    expectStatus(await b.post(`/api/schools/${B}/members`, { email: 'kendi@test.local', fullName: 'X Y', role: 'editor', permissions: [] }), 202);
    expect((await post('/api/join/answer', { token: lastToken('kendi@test.local'), accept: true })).json().setPassword).toBeTruthy();
  });

  it('ilk okulun elindeki eski davet bağlantısı, kişi ikinci okulu onaylayınca geçersiz olur', async () => {
    const r = await a.post(`/api/schools/${A}/members`, { email: 'davetli@test.local', fullName: 'Davetli Kişi', role: 'editor', permissions: [], invite: true });
    const known = new URL(r.json().invite.inviteUrl).searchParams.get('token')!;
    expectStatus(await b.post(`/api/schools/${B}/members`, { email: 'davetli@test.local', fullName: 'X Y', role: 'editor', permissions: [], invite: true }), 202);
    expectStatus(await post('/api/join/answer', { token: lastToken('davetli@test.local'), accept: true }), 200);
    expectStatus(await post('/api/invites/accept', { token: known, password: 'Saldirgan-Sifre-1!' }), 404);
    // Davet yenilenince de bağlantı okula gösterilmez
    expect((await a.post(`/api/schools/${A}/members/${r.json().id}/invite`, {})).json().inviteUrl).toBeNull();
  });

  it('müdürlük başka okulun müdürüne ancak onun onayıyla geçer', async () => {
    const c = await school('c');
    const r = await c.c.post(`/api/schools/${c.id}/transfer-ownership`, { email: 'mudur-b@test.local', fullName: 'Müdür b' });
    expect(r.json()).toMatchObject({ awaitingConsent: true, invite: null });
    expect((await member('mudur-c@test.local', c.id))!.role).toBe('owner');
    expectStatus(await post('/api/join/answer', { token: lastToken('mudur-b@test.local'), accept: true }), 200);
    expect((await member('mudur-b@test.local', c.id))!.role).toBe('owner');
    expect((await member('mudur-c@test.local', c.id))!.role).toBe('admin');
  });
});

describe('destek erişimi', () => {
  it('yedek, dışa aktarma, kişi ve yetki işlemleri kapalı; okuma açık', async () => {
    await db().update(schools).set({ supportAccessUntil: new Date(Date.now() + 3600_000) }).where(eq(schools.id, A));
    const s = `/api/schools/${A}`;
    const m = (await member('kendi@test.local', A))!;
    for (const p of ['backup.zip', 'export', 'students/export', 'teachers/export', 'duties/export', 'boards/report.xlsx', 'conduct/report.xlsx']) expectStatus(await root.get(`${s}/${p}`), 403);
    // Rota, yazılışı değiştirilerek de aşılamaz
    expectStatus(await root.get(`${s}/%65xport`), 403);
    expectStatus(await root.post(`${s}/%6dembers`, { email: 'kalici@test.local', fullName: 'Kalıcı Kişi', role: 'admin' }), 403);
    expectStatus(await root.post(`${s}/members`, { email: 'kalici@test.local', fullName: 'Kalıcı Kişi', role: 'admin' }), 403);
    expectStatus(await root.post(`${s}/members/${m.id}/password`, {}), 403);
    expectStatus(await root.patch(`${s}/members/${m.id}`, { role: 'admin' }), 403);
    expectStatus(await root.del(`${s}/members/${m.id}`), 403);
    expectStatus(await root.post(`${s}/enrollments/meeting`, {}), 403);
    expectStatus(await root.patch(s, { settings: { boardFaultContacts: ['00000000-0000-4000-8000-000000000001'] } }), 403);
    expect((await root.get(`${s}/backup`)).json().allowed).toBe(false);
    expectStatus(await root.get(`${s}/members`), 200);
    expectStatus(await a.get(`${s}/export`), 200);
    await db().update(schools).set({ supportAccessUntil: null }).where(eq(schools.id, A));
  });
});

describe('platformun müdür değişikliği', () => {
  const change = (id: string, email: string) => root.put(`/api/platform/schools/${id}/owner`, { email, fullName: 'Yeni Müdür', keep: 'leave' });

  it('müdüre bildirilir, 48 saat bekler; itiraz edilince değişmez', async () => {
    const d = await school('d');
    const r = await change(d.id, 'yeni-d@test.local');
    expectStatus(r, 200);
    expect(new Date(r.json().effectiveAt).getTime()).toBeGreaterThan(Date.now() + OWNER_CHANGE_WAIT_MS - 60_000);
    expect(mails.at(-1)!.to).toBe('mudur-d@test.local');
    const [u] = await db().select().from(users).where(eq(users.email, 'mudur-d@test.local'));
    expect((await db().select().from(notifications).where(and(eq(notifications.userId, u!.id), eq(notifications.kind, 'owner')))).length).toBe(1);
    expect(await runOwnerChanges(t.app.deps)).toBe(0);
    // Şerit yalnızca müdürde görünür; askıya alınan okulun müdürü de e-postadaki bağlantıyla itiraz edebilir
    expect((await d.c.get(`/api/schools/${d.id}/owner-change`)).json().change.newOwner).toBe('Yeni Müdür');
    await db().update(schools).set({ isActive: false }).where(eq(schools.id, d.id));
    expectStatus(await post('/api/join/object', { token: lastToken('mudur-d@test.local') }), 200);
    expect(await runOwnerChanges(t.app.deps, new Date(Date.now() + 2 * OWNER_CHANGE_WAIT_MS))).toBe(0);
    expect((await member('mudur-d@test.local', d.id))!.role).toBe('owner');
    const row = ((await root.get('/api/platform/schools')).json() as { id: string; ownerChange: { objected: boolean } }[]).find((x) => x.id === d.id)!;
    expect(row.ownerChange.objected).toBe(true);
  });

  it('itiraz gelmezse süre dolunca geçerli olur; eski müdürün hesabı silinmez', async () => {
    const e = await school('e');
    expectStatus(await change(e.id, 'yeni-e@test.local'), 200);
    expect(await runOwnerChanges(t.app.deps, new Date(Date.now() + OWNER_CHANGE_WAIT_MS + 1000))).toBe(1);
    expect((await member('yeni-e@test.local', e.id))!.role).toBe('owner');
    expect(await member('mudur-e@test.local', e.id)).toBeUndefined();
    expect((await db().select().from(users).where(eq(users.email, 'mudur-e@test.local'))).length).toBe(1);
    expect((await db().select().from(ownerChanges).where(eq(ownerChanges.schoolId, e.id))).length).toBe(0);
  });

  it('müdür kendisi devrederse platformun bekleyen isteği düşer', async () => {
    const f = await school('f');
    expectStatus(await change(f.id, 'yeni-f@test.local'), 200);
    expectStatus(await f.c.post(`/api/schools/${f.id}/transfer-ownership`, { email: 'secilen@test.local', fullName: 'Seçilen Müdür' }), 200);
    expect(await runOwnerChanges(t.app.deps, new Date(Date.now() + 2 * OWNER_CHANGE_WAIT_MS))).toBe(0);
    expect((await member('secilen@test.local', f.id))!.role).toBe('owner');
  });
});
