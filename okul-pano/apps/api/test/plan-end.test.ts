import { planEndFor, planStatus, purgeDateFor } from '@okulpano/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { academicCalendars, boards, schools } from '../src/db/schema.ts';
import { sha256 } from '../src/lib/crypto.ts';
import { currentPlanYear, runPlanEnds } from '../src/lib/planEnd.ts';
import { runSchoolPurge, setPurgeMailer } from '../src/lib/schoolPurge.ts';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

/* Ücretli paketin bitişi (çalışma takviminden) ve üyeliği biten okulda tahta kilidi */
let t: TestCtx;
let root: ReturnType<typeof client>;
let owner: ReturnType<typeof client>;
let id = '';
let year = 0;
const TOKEN = 'obt_plan-bitis-denemesi';
const PASS = 'GuvenliSifre9-Kx7vq';
const mails: string[] = [];
const row = async () => (await t.database.db.select().from(schools).where(eq(schools.id, id)))[0]!;
const setCalendar = async (y: number, lessonsEnd: string) => {
  const data = { lessonsStart: `${y}-09-07`, term1End: `${y + 1}-01-22`, term2Start: `${y + 1}-02-08`, lessonsEnd, breaks: [] };
  await t.database.db.insert(academicCalendars).values({ startYear: y, data, source: 'manual', status: 'confirmed' }).onConflictDoUpdate({ target: academicCalendars.startYear, set: { data } });
};
const boardPlan = async () => {
  const r = await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${TOKEN}` } });
  expect(r.statusCode).toBe(200);
  return r.json();
};

beforeAll(async () => {
  t = await createTestApp();
  root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  setPurgeMailer(async (_d, m) => mails.push(m.subject + m.text) > 0);
  year = await currentPlanYear(t.database.db);
  await t.database.db.delete(academicCalendars);
  const res = await root.post('/api/platform/schools', { name: 'Örnek Bitiş', slug: 'ornek-bitis', plan: 'pro', maxScreens: 2, ownerEmail: 'bitis@ornek.test', ownerName: 'Deniz Örnek', ownerPassword: PASS });
  expectStatus(res, 201);
  id = res.json().id;
  owner = client(t.app, (await login(t.app, 'bitis@ornek.test', PASS)).token);
  await t.database.db.insert(boards).values({ schoolId: id, name: 'Örnek tahta', tokenHash: sha256(TOKEN) });
});
afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('ücretli paketin bitişi', () => {
  it('son ders gününden sonraki ilk pazartesinin sonudur; kalan gün takvim günüyle sayılır', () => {
    expect(planEndFor('2027-06-25').toISOString()).toBe('2027-06-28T20:59:59.000Z');
    expect(planEndFor('2027-06-27').toISOString()).toBe('2027-06-28T20:59:59.000Z');
    expect(planEndFor('2027-06-28').toISOString()).toBe('2027-07-05T20:59:59.000Z');
    const s = { plan: 'basic', planEndsAt: planEndFor('2027-06-25') };
    expect(planStatus(s, Date.parse('2027-06-21T00:30:00+03:00'))!.daysLeft).toBe(7);
    expect(planStatus(s, Date.parse('2027-06-28T10:00:00+03:00'))).toMatchObject({ daysLeft: 0, expired: false });
    expect(planStatus(s, Date.parse('2027-06-29T00:00:00+03:00'))!.expired).toBe(true);
    expect(planStatus({ ...s, plan: 'trial' })).toBeNull();
  });

  it('ücretli paketi dolan okulun verisi 31 Ekim\'de, diğerlerinde 30 gün sonra silinir', () => {
    const s = { plan: 'basic', planEndsAt: planEndFor('2027-06-25') };
    const day = (x: typeof s | { plan: string }, at: string) => purgeDateFor(x, Date.parse(at)).toISOString().slice(0, 10);
    expect(day(s, '2027-06-29T01:00:00+03:00')).toBe('2027-10-31');
    // Haber geç giderse okula yine en az 30 gün kalır
    expect(day(s, '2027-10-20T10:00:00Z')).toBe('2027-11-19');
    // Süresi dolmadan kapatılan abonelik ve deneme
    expect(day(s, '2027-03-01T10:00:00Z')).toBe('2027-03-31');
    expect(day({ plan: 'trial' }, '2027-03-01T10:00:00Z')).toBe('2027-03-31');
  });

  it('takvim yoksa paket sürer; takvim girilince ve değişince bitiş düzelir', async () => {
    expect(await row()).toMatchObject({ planYear: year, planEndsAt: null });
    await setCalendar(year, `${year + 1}-06-25`);
    expect(await runPlanEnds(t.app.deps)).toBe(1);
    expect((await row()).planEndsAt).toEqual(planEndFor(`${year + 1}-06-25`));
    await setCalendar(year, `${year + 1}-06-18`);
    await runPlanEnds(t.app.deps);
    expect((await row()).planEndsAt).toEqual(planEndFor(`${year + 1}-06-18`));
    // Yılı yazılmamış eski ücretli okul da tamamlanır
    await t.database.db.update(schools).set({ planYear: null, planEndsAt: null }).where(eq(schools.id, id));
    await runPlanEnds(t.app.deps);
    expect(await row()).toMatchObject({ planYear: year, planEndsAt: planEndFor(`${year + 1}-06-18`) });
  });

  it('dersler bitince alınan paket gelecek eğitim yılınadır', async () => {
    expect(await currentPlanYear(t.database.db, Date.parse(`${year + 1}-06-18T12:00:00Z`))).toBe(year);
    expect(await currentPlanYear(t.database.db, Date.parse(`${year + 1}-06-20T12:00:00Z`))).toBe(year + 1);
  });

  it('süre dolunca panel salt okunur, tahta kilitsiz, okula haber gider; yenilenince hepsi geri döner', async () => {
    expect((await boardPlan()).lockOff).toBe(false);
    await t.database.db.update(schools).set({ planEndsAt: new Date(Date.now() - 60_000) }).where(eq(schools.id, id));
    // Bitmiş paketin tarihini saatlik iş geri açmaz
    await runPlanEnds(t.app.deps);
    const locked = await owner.patch(`/api/schools/${id}`, { settings: {} });
    expect(locked.statusCode).toBe(403);
    expect(locked.json().message ?? locked.json().error).toMatch(/Abonelik süreniz doldu/);
    expect((await boardPlan()).lockOff).toBe(true);
    const [b] = await t.database.db.select({ id: boards.id }).from(boards).where(eq(boards.schoolId, id));
    expectStatus(await owner.post(`/api/schools/${id}/boards/${b!.id}/remove`, {}), 200);
    expect((await runSchoolPurge(t.app.deps)).scheduled).toBe(1);
    expect(mails.join()).toMatch(/abonelik süreniz doldu/);
    expectStatus(await root.patch(`/api/platform/schools/${id}`, { renewPlan: true }), 200);
    expect(await row()).toMatchObject({ planYear: year + 1, planEndsAt: null, purgeAt: null });
    expect((await boardPlan()).lockOff).toBe(false);
  });

  it('kapatılan okulda ve süresi dolan denemede de tahta kilitsizdir', async () => {
    expectStatus(await root.patch(`/api/platform/schools/${id}`, { isActive: false }), 200);
    expect((await boardPlan()).lockOff).toBe(true);
    expectStatus(await root.patch(`/api/platform/schools/${id}`, { isActive: true, plan: 'trial' }), 200);
    expect(await row()).toMatchObject({ planYear: null, planEndsAt: null });
    expect((await boardPlan()).lockOff).toBe(false);
    await t.database.db.update(schools).set({ trialEndsAt: new Date(Date.now() - 1000) }).where(eq(schools.id, id));
    expect((await boardPlan()).lockOff).toBe(true);
  });
});
