import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schools, teachers, users } from '../src/db/schema.ts';
import { runSchoolPurge, setPurgeMailer } from '../src/lib/schoolPurge.ts';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

/* Üyeliği biten okulun verileri: haber, 30 gün, hatırlatma, silme; yanlış okulun silinmemesi */
const DAY = 86400_000;
let t: TestCtx;
let root: ReturnType<typeof client>;
let mails: { to: string; subject: string; text: string }[] = [];
let mailWorks = true;
let n = 0;

async function newSchool(plan: 'trial' | 'basic' = 'basic') {
  const slug = `silme-${++n}`;
  const res = await root.post('/api/platform/schools', { name: `Örnek ${n}`, slug, plan, maxScreens: 2, ownerEmail: `${slug}@ornek.test`, ownerName: 'Deniz Örnek', ownerPassword: 'GuvenliSifre9-Kx7vq' });
  expectStatus(res, 201);
  return { id: res.json().id as string, email: `${slug}@ornek.test` };
}
const row = async (id: string) => (await t.database.db.select().from(schools).where(eq(schools.id, id)))[0];
const run = (days = 0) => runSchoolPurge(t.app.deps, Date.now() + days * DAY);

beforeAll(async () => {
  t = await createTestApp();
  root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  setPurgeMailer(async (_deps, msg) => {
    if (mailWorks) mails.push(msg);
    return mailWorks;
  });
});
beforeEach(() => {
  mails = [];
  mailWorks = true;
});
afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('üyeliği biten okul', () => {
  it('kapatılan abonelik: haber gider, 7 gün kala hatırlatılır, 30 gün sonra verisi ve hesabı silinir', async () => {
    const s = await newSchool();
    const other = await newSchool();
    await t.database.db.insert(teachers).values({ schoolId: s.id, fullName: 'Ada Örnek' });
    await run();
    expect(mails).toHaveLength(0);
    expectStatus(await root.patch(`/api/platform/schools/${s.id}`, { isActive: false }), 200);
    await run();
    expect(mails.map((m) => m.to)).toEqual([s.email]);
    expect(mails[0]!.text).toMatch(/tarihinde kalıcı olarak silinecek/);
    await run(20);
    expect(mails).toHaveLength(1);
    await run(23.1);
    expect(mails).toHaveLength(2);
    await run(29);
    expect(await row(s.id)).toBeTruthy();
    expect((await run(30.2)).deleted).toBe(1);
    expect(await row(s.id)).toBeUndefined();
    expect(await t.database.db.select().from(teachers).where(eq(teachers.schoolId, s.id))).toHaveLength(0);
    expect(await t.database.db.select().from(users).where(eq(users.email, s.email))).toHaveLength(0);
    // Üyeliği süren okul durur
    expect(await row(other.id)).toBeTruthy();
  });

  it('süresi çoktan dolmuş deneme hemen silinmez; 30 gün haber gittiği an başlar', async () => {
    const s = await newSchool('trial');
    await t.database.db.update(schools).set({ trialEndsAt: new Date(Date.now() - 200 * DAY) }).where(eq(schools.id, s.id));
    expect((await run()).deleted).toBe(0);
    expect((await row(s.id))!.purgeAt!.getTime()).toBeGreaterThan(Date.now() + 29 * DAY);
    // Süre uzatılınca silme tarihi hemen kalkar
    expectStatus(await root.patch(`/api/platform/schools/${s.id}`, { extendTrialDays: 90 }), 200);
    expect((await row(s.id))!.purgeAt).toBeNull();
    await run(40);
    expect(await row(s.id)).toBeTruthy();
  });

  it('e-posta gitmezse süre başlamaz; hatırlatma gitmezse silinmez, gidince 7 gün daha beklenir', async () => {
    const s = await newSchool();
    await root.patch(`/api/platform/schools/${s.id}`, { isActive: false });
    mailWorks = false;
    await run();
    expect((await row(s.id))!.purgeAt).toBeNull();
    mailWorks = true;
    await run();
    mailWorks = false;
    await run(60);
    expect(await row(s.id)).toBeTruthy();
    mailWorks = true;
    await run(60);
    await run(66);
    expect(await row(s.id)).toBeTruthy();
    await run(67.1);
    expect(await row(s.id)).toBeUndefined();
  });

  it('yeniden açılan abonelik ve onay bekleyen yeni okul silinmez', async () => {
    const s = await newSchool();
    await root.patch(`/api/platform/schools/${s.id}`, { isActive: false });
    await run();
    await root.patch(`/api/platform/schools/${s.id}`, { isActive: true });
    expect(await row(s.id)).toMatchObject({ purgeAt: null, closedAt: null });
    const waiting = await newSchool('trial');
    await t.database.db.update(schools).set({ isActive: false, trialEndsAt: new Date(Date.now() - DAY) }).where(eq(schools.id, waiting.id));
    mails = [];
    await run(100);
    expect(mails.filter((m) => m.to === waiting.email || m.to === s.email)).toHaveLength(0);
    expect(await row(s.id)).toBeTruthy();
    expect(await row(waiting.id)).toBeTruthy();
  });
});
