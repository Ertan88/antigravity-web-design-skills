import { EMPTY_PLAN_MS, NUDGE_EVERY_MS, emptyPlanFor, runBoardUpdateNudge } from '../src/lib/boardUpdateNudge.ts';
import { eq } from 'drizzle-orm';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { boardJobResults, boards } from '../src/db/schema.ts';
import { runBoardUsage } from '../src/lib/boardUsage.ts';
import { boardCondition, boardHub } from '../src/lib/boards.ts';
import { boardLink } from '../src/routes/boards.ts';
import { latestCache } from '../src/routes/boards/common.ts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { offlineCode, signQr } from '../src/lib/boards.ts';
import { client, createTestApp, expectStatus, login, multipartBody, SUPER, type TestCtx } from './helpers.ts';

/*
 * Akıllı tahta kilidi (sentetik okul). Çarşamba 2 Aralık 2026, saatler İstanbul:
 * 1. ders 08:30–09:10, 2. ders 09:30–10:10, 3. ders 10:30–11:10. 10-A'da 2. ders Ayşe (Matematik).
 * Burak o gün nöbetçi; Cem'in 10-A'da dersi yok.
 */
let t: TestCtx;
let owner: ReturnType<typeof client>;
let schoolId: string;
const T: Record<string, string> = {};
const tokens: Record<string, string> = {};
let classId: string;
let boardId: string;
let boardToken: string;
let boardSecret: string;
const path = (p: string) => `/api/schools/${schoolId}/${p}`;
const LESSON = '2026-12-02T09:45:00+03:00';
const BREAK = '2026-12-02T10:15:00+03:00';

const as = (who: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, now: string, payload?: object) =>
  t.app.inject({ method, url, headers: { authorization: `Bearer ${tokens[who]}`, 'x-test-now': now }, ...(payload ? { payload } : {}) });

const qrText = (now: string, nonce = `n${Math.random().toString(36).slice(2, 12)}`) => {
  const exp = Math.floor(Date.parse(now) / 1000) + 30;
  return `https://okul.example/tahta#${boardId}.${nonce}.${exp}.${signQr(boardSecret, boardId, nonce, exp)}`;
};

beforeAll(async () => {
  t = await createTestApp();
  const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Tahta Okulu', slug: 'tahta-okulu', ownerEmail: 'mudur@tahta.test', ownerName: 'Müdür', ownerPassword: 'MudurTH123!' });
  expectStatus(res, 201);
  schoolId = res.json().id;
  tokens.owner = (await login(t.app, 'mudur@tahta.test', 'MudurTH123!')).token;
  owner = client(t.app, tokens.owner);
  const periods = [1, 2, 3, 4].map((no) => ({ no, start: `0${7 + no}:30`.slice(-5), end: `0${8 + no}:10`.slice(-5) }));
  expectStatus(await owner.post(path('bell-schedules'), { name: 'Hafta içi', weekdays: [1, 2, 3, 4, 5], periods }), 201);
  for (const name of ['Ayşe Yılmaz', 'Burak Demir', 'Cem Kaya']) T[name.split(' ')[0]!] = (await owner.post(path('teachers'), { fullName: name })).json().id;
  classId = (await owner.post(path('classes'), { name: '10-A' })).json().id;
  expectStatus(await owner.put(path('timetable/cell'), { weekday: 3, periodNo: 2, classGroupId: classId, teacherId: T.Ayşe, subject: 'Matematik' }), 200);
  // 3. ve 4. derste Cem: sınıfın günü 4 ders (zil sınıfın ders sayısına göre kesilir)
  for (const periodNo of [3, 4]) expectStatus(await owner.put(path('timetable/cell'), { weekday: 3, periodNo, classGroupId: classId, teacherId: T.Cem, subject: 'Fizik' }), 200);
  expectStatus(await owner.post(path('duties'), { month: '2026-12', weekday: 3, area: 'Bahçe', teacherId: T.Burak }), 201);
  for (const [who, email] of [['Ayşe', 'ayse'], ['Burak', 'burak'], ['Cem', 'cem']] as const) {
    expectStatus(await owner.post(path('members'), { email: `${email}@tahta.test`, fullName: who, password: 'GizliSifre42', role: 'editor', permissions: [], teacherId: T[who] }), 201);
    tokens[who] = (await login(t.app, `${email}@tahta.test`, 'GizliSifre42')).token;
  }
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('akıllı tahta', () => {
  it('tahta kodla eşleşir; anahtar ve karekod sırrını bir kez alır', async () => {
    const p = await t.app.inject({ method: 'POST', url: '/api/board/pairings' });
    expectStatus(p, 201);
    const { id, code, pollSecret } = p.json();
    const poll = () => t.app.inject({ method: 'GET', url: `/api/board/pairings/${id}`, headers: { 'x-poll-secret': pollSecret } });
    expect((await poll()).json()).toEqual({ status: 'pending' });
    // Öğretmen eşleştiremez (Ekranlar yetkisi gerekir)
    expectStatus(await as('Ayşe', 'POST', path('boards/pair'), LESSON, { code, name: '10-A tahtası' }), 403);
    const pair = await owner.post(path('boards/pair'), { code, name: '10-A tahtası', classGroupId: classId });
    expectStatus(pair, 201);
    boardId = pair.json().id;
    const got = (await poll()).json();
    expect(got).toMatchObject({ status: 'paired', boardId });
    boardToken = got.token;
    boardSecret = got.secret;
    expectStatus(await poll(), 404);
  });

  it('ilk kurulum listesi: güvenlik adımları Sonra olabilir, denemeler yapılmadan bitmez', async () => {
    const one = async () => (await owner.get(path('boards'))).json().find((b: { id: string }) => b.id === boardId);
    expect((await one()).setup).toMatchObject({ done: false, legacy: false, items: { place: 'ok', net: 'bad', unlock: 'todo', sound: 'todo' } });
    // Öğretmen işaretleyemez; denemeler sonraya bırakılamaz
    expectStatus(await as('Ayşe', 'PUT', path(`boards/${boardId}/setup`), LESSON, { item: 'bios', value: 'ok' }), 403);
    expectStatus(await owner.put(path(`boards/${boardId}/setup`), { item: 'sound', value: 'later' }), 400);
    const online = vi.spyOn(boardHub, 'isOnline').mockReturnValue(true);
    const sent = vi.spyOn(boardHub, 'send');
    try {
      expectStatus(await owner.post(path(`boards/${boardId}/setup/sound`)), 200);
      expect(sent).toHaveBeenCalledWith(boardId, expect.objectContaining({ type: 'notice', beep: true, seconds: 20, voice: expect.stringMatching(/\.wav$/) }));
      // Ses kayıt olarak gider: anonsu çalabilen eski tahta sürümleri de çalar
      const voice = (sent.mock.calls.at(-1)![1] as { voice: string }).voice;
      const wav = await t.app.inject({ method: 'GET', url: `/api/board/voice/${voice}`, headers: { authorization: `Bearer ${boardToken}` } });
      expectStatus(wav, 200);
      expect(wav.rawPayload.subarray(0, 4).toString()).toBe('RIFF');
      expect((await owner.post(path(`boards/${boardId}/setup/finish`))).json().message).toMatch(/Güvenlik adımlarını/);
      for (const item of ['bios', 'source']) expectStatus(await owner.put(path(`boards/${boardId}/setup`), { item, value: 'ok' }), 200);
      expectStatus(await owner.put(path(`boards/${boardId}/setup`), { item: 'admin', value: 'later' }), 200);
      expect((await owner.post(path(`boards/${boardId}/setup/finish`))).json().message).toMatch(/açıp kilitleme/);
      for (const item of ['unlock', 'sound']) expectStatus(await owner.put(path(`boards/${boardId}/setup`), { item, value: 'ok' }), 200);
      const done = await owner.post(path(`boards/${boardId}/setup/finish`));
      expectStatus(done, 200);
      expect(done.json().setup).toMatchObject({ done: true, required: 0, items: { admin: 'later' } });
      expect(done.json().setup.later).toBeGreaterThan(0);
    } finally {
      online.mockRestore();
      sent.mockRestore();
    }
    // Öğretmen yalnızca kurulup kurulmadığını görür
    const forTeacher = (await as('Ayşe', 'GET', path('boards'), LESSON)).json();
    const mine = (Array.isArray(forTeacher) ? forTeacher : forTeacher.boards ?? []).find((b: { id: string }) => b.id === boardId);
    if (mine) expect(mine.setup).toEqual({ done: true });
  });

  it('açılış menüsü şifresi isteğe bağlı: okul belirleyince bütün tahtalara gider, yoksa eksik sayılmaz', async () => {
    const db = t.app.deps.db;
    const one = async () => (await owner.get(path('boards'))).json().find((b: { id: string }) => b.id === boardId);
    const planGrub = async () => (await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': LESSON } })).json().grub;
    const HASH = /^grub\.pbkdf2\.sha512\.10000\.[0-9A-F]{128}\.[0-9A-F]{128}$/;
    expect((await one()).setup.items.grub).toBe('off');
    expect(await planGrub()).toBeNull();
    // Sihirbazda atlanır: eksik sayılmaz
    const skipped = await owner.put(path(`boards/${boardId}/grub`), { skip: true });
    expectStatus(skipped, 200);
    expect(skipped.json().setup.items.grub).toBe('skip');
    // Tahtaya özel şifre: GRUB ekranında yazılamayan harfler kabul edilmez; öğretmen koyamaz
    expectStatus(await owner.put(path(`boards/${boardId}/grub`), { password: 'şifre1234' }), 400);
    expectStatus(await owner.put(path(`boards/${boardId}/grub`), { password: 'kilit1234' }), 400);
    expectStatus(await as('Ayşe', 'PUT', path(`boards/${boardId}/grub`), LESSON, { password: 'okulyayin2' }), 403);
    expectStatus(await owner.put(path(`boards/${boardId}/grub`), { password: 'Tahta2026' }), 200);
    const own = await planGrub();
    expect(own).toMatch(HASH);
    expect((await one()).setup.items.grub).toBe('unknown');
    await db.update(boards).set({ health: { grubPassword: false } }).where(eq(boards.id, boardId));
    expect((await one()).setup.items.grub).toBe('bad');
    // Okulun şifresi bütün tahtalara gider (tahtaya özel olanın yerine); şifrenin kendisi geri okunamaz
    expect((await owner.get(path('boards/grub'))).json()).toEqual({ set: false });
    expectStatus(await as('Ayşe', 'PUT', path('boards/grub'), LESSON, { password: 'Okul2026x' }), 403);
    expectStatus(await owner.put(path('boards/grub'), { password: 'Okul2026x' }), 200);
    expect((await owner.get(path('boards/grub'))).json()).toEqual({ set: true });
    const school = await planGrub();
    expect(school).toMatch(HASH);
    expect(school).not.toBe(own);
    await db.update(boards).set({ health: { grubPassword: true } }).where(eq(boards.id, boardId));
    expect((await one()).setup.items.grub).toBe('ok');
    // Kullanma: tahtaya özel şifre kalır; atlanınca o da kalkar
    expectStatus(await owner.put(path('boards/grub'), { password: null }), 200);
    expect(await planGrub()).toBe(own);
    expectStatus(await owner.put(path(`boards/${boardId}/grub`), { skip: true }), 200);
    expect(await planGrub()).toBeNull();
    await db.update(boards).set({ health: {} }).where(eq(boards.id, boardId));
    expect((await one()).setup.items.grub).toBe('skip');
  });

  it('günün planı: zil, sınıfın dersleri, nöbetçi', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': LESSON } });
    expectStatus(r, 200);
    const plan = r.json();
    expect(plan.board).toMatchObject({ name: '10-A', className: '10-A' });
    expect(plan.periods).toHaveLength(4);
    expect(plan.lessons.find((l: { no: number }) => l.no === 2)).toEqual({ no: 2, subject: 'Matematik', teachers: ['Ayşe Yılmaz'] });
    expect(plan.duty).toEqual([{ area: 'Bahçe', teacherName: 'Burak Demir' }]);
    expect(plan.lock).toBeNull();
    expect(plan.utcOffsetMin).toBe(180);
    expect(plan.panelKeysLock).toBe(true);
    expect(plan.update.manifestUrl).toMatch(/okul-pano-tahta\/tahta\.json$/);
    expectStatus(await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: 'Bearer obt_yanlis' } }), 401);
  });

  it('derste dersin öğretmeni okutarak açar; tahta çevrimdışıysa internetsiz kod döner', async () => {
    const r = await as('Ayşe', 'POST', path('boards/scan'), LESSON, { text: qrText(LESSON) });
    expectStatus(r, 200);
    expect(r.json()).toMatchObject({ ok: true, as: 'lesson', lessonEnd: '10:10', online: false });
    expect(r.json().until).toBe(new Date('2026-12-02T10:10:00+03:00').toISOString());
    expect(r.json().offlineCode).toBe(offlineCode(boardSecret, 'lesson', Date.parse(LESSON)));
  });

  it('aynı karekod ikinci kez, süresi geçmiş ya da sahte karekod kabul edilmez', async () => {
    const text = qrText(LESSON, 'tekkullanimlik1');
    expectStatus(await as('Ayşe', 'POST', path('boards/scan'), LESSON, { text }), 200);
    const again = await as('Ayşe', 'POST', path('boards/scan'), LESSON, { text });
    expectStatus(again, 400);
    expect(again.json().message).toMatch(/zaten kullanıldı/);
    const late = await as('Ayşe', 'POST', path('boards/scan'), '2026-12-02T09:50:00+03:00', { text: qrText(LESSON) });
    expect(late.json().message).toMatch(/süresi doldu/);
    const fake = qrText(LESSON).replace(/\.[^.]+$/, '.AAAAAAAAAAAAAAAAAAAAAA');
    expect((await as('Ayşe', 'POST', path('boards/scan'), LESSON, { text: fake })).json().message).toMatch(/geçersiz/);
  });

  it('kilit ekranındaki sayıyla açılır; sayı bir kez kullanılır, yanlış sayı kabul edilmez', async () => {
    const code = offlineCode(boardSecret, 'scan', Date.parse(LESSON));
    const r = await as('Ayşe', 'POST', path('boards/scan-code'), LESSON, { code });
    expectStatus(r, 200);
    expect(r.json()).toMatchObject({ ok: true, as: 'lesson', boardId });
    const again = await as('Ayşe', 'POST', path('boards/scan-code'), LESSON, { code });
    expect(again.json().message).toMatch(/zaten kullanıldı/);
    // Tahtaya yazılan internetsiz ders kodu bu yolla geçmez
    const lessonCode = offlineCode(boardSecret, 'lesson', Date.parse(LESSON));
    if (lessonCode !== code) expect((await as('Ayşe', 'POST', path('boards/scan-code'), LESSON, { code: lessonCode })).json().message).toMatch(/yanlış/);
    const late = await as('Ayşe', 'POST', path('boards/scan-code'), '2026-12-02T09:47:00+03:00', { code });
    expect(late.json().message).toMatch(/yanlış ya da süresi geçti/);
  });

  it('dersi olmayan öğretmen: varsayılanda karekodla açar, uzaktan açamaz; "yalnızca dersin öğretmeni" seçilince açamaz', async () => {
    expect((await as('Cem', 'POST', path('boards/scan'), LESSON, { text: qrText(LESSON) })).json()).toMatchObject({ ok: true, as: 'teacher' });
    expect((await as('Cem', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true })).json()).toMatchObject({ ok: false, phase: 'lesson' });
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardOpeners: 'lesson' } }), 200);
    const no = await as('Cem', 'POST', path('boards/scan'), LESSON, { text: qrText(LESSON) });
    expectStatus(no, 200);
    expect(no.json()).toMatchObject({ ok: false, phase: 'lesson' });
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardOpeners: 'all' } }), 200);
  });

  it('bağlı olmayan tahta uzaktan açılmaz, "açık" kaydedilmez; internetsiz kod ayrıca istenir', async () => {
    expectStatus(await as('owner', 'POST', path(`boards/${boardId}/lock`), LESSON), 200);
    const r = (await as('owner', 'POST', path(`boards/${boardId}/unlock`), LESSON)).json();
    expect(r).toMatchObject({ ok: false, offline: true, canCode: true });
    expect(r.offlineCode).toBeUndefined();
    const card = (await owner.get(path('boards'))).json().find((b: { id: string }) => b.id === boardId);
    expect(card.unlocked).toBeNull();
    const [row] = await t.app.deps.db.select({ until: boards.unlockedUntil }).from(boards).where(eq(boards.id, boardId));
    expect(row!.until).toBeNull();
    const c = (await as('owner', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true })).json();
    expect(c).toMatchObject({ ok: true, online: false, confirmed: false });
    expect(c.offlineCode).toBeTruthy();
    expectStatus(await as('owner', 'POST', path(`boards/${boardId}/lock`), LESSON), 200);
  });

  it('bağlı tahtada "açıldı" yalnızca tahta açıldığını bildirince; bildirmezse confirmed: false', async () => {
    const online = vi.spyOn(boardHub, 'isOnline').mockReturnValue(true);
    const prev = process.env.BOARD_ACK_MS;
    process.env.BOARD_ACK_MS = '3000';
    const status = (locked: boolean) => t.app.inject({ method: 'POST', url: '/api/board/status', headers: { authorization: `Bearer ${boardToken}` }, payload: { version: '0.29.0', locked } });
    try {
      expectStatus(await status(true), 200);
      const pending = as('owner', 'POST', path(`boards/${boardId}/unlock`), LESSON);
      await new Promise((r) => setTimeout(r, 300));
      expectStatus(await status(false), 200);
      expect((await pending).json()).toMatchObject({ ok: true, online: true, confirmed: true });
      // Kilitle: tahta kilitlendiğini bildirir
      const lock = as('owner', 'POST', path(`boards/${boardId}/lock`), LESSON);
      await new Promise((r) => setTimeout(r, 300));
      expectStatus(await status(true), 200);
      expect((await lock).json()).toMatchObject({ delivered: true, confirmed: true });
      // Tahta yanıt vermezse: komut gitti, doğrulanmadı
      process.env.BOARD_ACK_MS = '50';
      expect((await as('owner', 'POST', path(`boards/${boardId}/unlock`), LESSON)).json()).toMatchObject({ ok: true, online: true, confirmed: false });
      expectStatus(await as('owner', 'POST', path(`boards/${boardId}/lock`), LESSON), 200);
    } finally {
      process.env.BOARD_ACK_MS = prev;
      online.mockRestore();
    }
  });

  it('uzaktan kapatma: "kapandı" yalnızca tahta bildirince; öğretmen yalnızca kendi açtığını; toplu kapatmada sayı yazılır', async () => {
    const prev = process.env.BOARD_ACK_MS;
    process.env.BOARD_ACK_MS = '3000';
    const status = (version: string, locked: boolean, events: { action: string; at: string; note?: string }[] = []) =>
      t.app.inject({ method: 'POST', url: '/api/board/status', headers: { authorization: `Bearer ${boardToken}` }, payload: { version, locked, events } });
    const ev = (action: string, note?: string) => [{ action, at: new Date().toISOString(), ...(note ? { note } : {}) }];
    // Bağlı olmayan tahta kapatılamaz
    expect((await as('owner', 'POST', path(`boards/${boardId}/shutdown`), LESSON)).json().message).toMatch(/bağlı değil; kapatılamadı/);
    const online = vi.spyOn(boardHub, 'isOnline').mockReturnValue(true);
    try {
      expectStatus(await status('0.29.0', true), 200);
      expect((await as('owner', 'POST', path(`boards/${boardId}/shutdown`), LESSON)).json().message).toMatch(/programını güncelleyin/);
      expect((await as('owner', 'POST', path('boards/shutdown-all'), LESSON, { preview: true })).json()).toMatchObject({ count: 0, old: 1 });
      expectStatus(await status('0.30.0', true), 200);
      // Öğretmen açmadığı tahtayı kapatamaz
      expectStatus(await as('Cem', 'POST', path(`boards/${boardId}/shutdown`), LESSON), 403);
      const one = as('owner', 'POST', path(`boards/${boardId}/shutdown`), LESSON);
      await new Promise((r) => setTimeout(r, 300));
      expectStatus(await status('0.30.0', true, ev('remote-off', 'Müdür')), 200);
      expect((await one).json()).toMatchObject({ ok: true, confirmed: true, refused: false });
      // Toplu: önce sayı, yazılan sayı tutmazsa kapatılmaz
      expect((await as('owner', 'POST', path('boards/shutdown-all'), LESSON, { preview: true })).json()).toMatchObject({ count: 1, open: 0 });
      expect((await as('owner', 'POST', path('boards/shutdown-all'), LESSON, { count: 2 })).json().message).toMatch(/sayısı değişti/);
      expectStatus(await as('Ayşe', 'POST', path('boards/shutdown-all'), LESSON, { count: 1 }), 403);
      const all = as('owner', 'POST', path('boards/shutdown-all'), LESSON, { count: 1 });
      await new Promise((r) => setTimeout(r, 300));
      expectStatus(await status('0.30.0', true, ev('remote-off-refused', 'güncelleme kuruluyor')), 200);
      expect((await all).json()).toMatchObject({ sent: 1, off: 0, refused: 1, refusedReasons: { 'güncelleme kuruluyor': 1 } });
      // Dersin öğretmeni açtığı tahtayı ders sürerken kapatır; açık tahta toplu kapatmada atlanır
      process.env.BOARD_ACK_MS = '50';
      expect((await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), LESSON)).json()).toMatchObject({ ok: true });
      expect((await as('owner', 'POST', path('boards/shutdown-all'), LESSON, { preview: true })).json()).toMatchObject({ count: 0, open: 1 });
      // Tahta bildirmezse: komut gitti, "kapandı" yazılmaz
      expect((await as('Ayşe', 'POST', path(`boards/${boardId}/shutdown`), LESSON)).json()).toMatchObject({ ok: true, delivered: true, confirmed: false });
      expectStatus(await as('owner', 'POST', path(`boards/${boardId}/lock`), LESSON), 200);
      expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/shutdown`), LESSON), 403);
    } finally {
      await status('0.29.0', true);
      process.env.BOARD_ACK_MS = prev;
      online.mockRestore();
    }
  });

  it('nöbetçi ve idare uzaktan açar', async () => {
    expect((await as('Burak', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true })).json()).toMatchObject({ ok: true, as: 'duty' });
    expect((await as('owner', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true })).json()).toMatchObject({ ok: true, as: 'admin' });
  });

  it('teneffüste öğretmen, nöbetçi ve idare açar; sıradaki ders bitince kilitlenir', async () => {
    const r = await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), BREAK, { code: true });
    expectStatus(r, 200);
    expect(r.json()).toMatchObject({ ok: true, lessonEnd: null });
    expect(r.json().until).toBe(new Date('2026-12-02T11:10:00+03:00').toISOString());
    expect((await as('Burak', 'POST', path(`boards/${boardId}/unlock`), BREAK, { code: true })).json().ok).toBe(true);
    const adm = await as('owner', 'POST', path(`boards/${boardId}/unlock`), BREAK, { code: true });
    expect(adm.json()).toMatchObject({ ok: true, as: 'admin' });
    expect(adm.json().until).toBe(new Date('2026-12-02T11:10:00+03:00').toISOString());
    expect(adm.json().offlineCode).toBe(offlineCode(boardSecret, 'admin', Date.parse(BREAK)));
    expectStatus(await as('owner', 'POST', path(`boards/${boardId}/lock`), BREAK), 200);
  });

  it('uzat: 2 dakika, dersin bitişinden en çok 10 dakika sonrasına kadar; kilitle: öğretmen ve nöbetçi', async () => {
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true }), 200);
    // Kilitlenmeye 1 dakikadan çok varken uzatılamaz
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/extend`), LESSON), 400);
    const e1 = await as('Ayşe', 'POST', path(`boards/${boardId}/extend`), '2026-12-02T10:09:30+03:00');
    expect(e1.json().until).toBe(new Date('2026-12-02T10:12:00+03:00').toISOString());
    // Her seferinde son dakikada: 10:14, 10:16, 10:18, 10:20 ve sınırda kalır
    let until = Date.parse(e1.json().until);
    for (let i = 0; i < 5; i++) until = Date.parse((await as('Ayşe', 'POST', path(`boards/${boardId}/extend`), new Date(until - 30_000).toISOString())).json().until);
    expect(new Date(until).toISOString()).toBe(new Date('2026-12-02T10:20:00+03:00').toISOString());
    // Teneffüste de tahtayı açabilen her öğretmen kilitleyebilir
    expectStatus(await as('Cem', 'POST', path(`boards/${boardId}/lock`), BREAK), 200);
    expectStatus(await as('Burak', 'POST', path(`boards/${boardId}/lock`), BREAK), 200);
    const list = (await as('Ayşe', 'GET', path('boards'), LESSON)).json();
    expect(list[0]).toMatchObject({ name: '10-A', unlocked: null, paired: true });
  });

  it('karekod telefonun kamerasıyla okutulunca açma sayfası gelir', async () => {
    for (const url of ['/tahta', '/tahta-bagla']) {
      const r = await t.app.inject({ method: 'GET', url });
      expectStatus(r, 200);
      expect(r.headers['content-type']).toContain('text/html');
      expect(r.body).toContain('Uygulamada aç');
      // Satır içi betik CSP'ye takılır: betik ayrı dosyadan gelir
      expect(r.body).toContain('<script src="/tahta-sayfa.js"></script>');
      expect(r.body).not.toMatch(/<script>/);
    }
    const js = await t.app.inject({ method: 'GET', url: '/tahta-sayfa.js' });
    expectStatus(js, 200);
    expect(js.headers['content-type']).toContain('javascript');
    expect(js.body).toContain('/app/tahta/ac?');
    expect(js.body).toContain('\\d{9,11}');
  });

  it('tahtadan +2 dk ve şimdi kilitle; dersler bitince öğretmen karekodla açar', async () => {
    const board = (m: 'GET' | 'POST', url: string, now: string) => t.app.inject({ method: m, url, headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': now }, ...(m === 'POST' ? { payload: {} } : {}) });
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true }), 200);
    expect((await board('POST', '/api/board/extend', LESSON)).json()).toMatchObject({ ok: false });
    const ext = (await board('POST', '/api/board/extend', '2026-12-02T10:09:20+03:00')).json();
    expect(ext.ok).toBe(true);
    expectStatus(await board('POST', '/api/board/lock', LESSON), 204);
    expect((await board('GET', '/api/board/plan', LESSON)).json().lock).toBeNull();
    const AFTER = '2026-12-02T17:30:00+03:00';
    const after = (await as('Cem', 'POST', path('boards/scan'), AFTER, { text: qrText(AFTER) })).json();
    expect(after).toMatchObject({ ok: true, as: 'teacher', lessonEnd: null });
    expect(Date.parse(after.until) - Date.parse(AFTER)).toBe(30 * 60_000);
    // Ders sonrası açılan tahta uzatılamaz
    expect((await board('POST', '/api/board/extend', AFTER)).statusCode).toBe(400);
    expect((await board('GET', '/api/board/plan', AFTER)).json().afterHours).toMatchObject({ minutes: 30, shutdown: true });
    expectStatus(await board('POST', '/api/board/lock', AFTER), 204);
  });

  it('tahta durumu: kapalı tahta ders dışında sorun değil; kilit ekranı ve kilitlenmeme sorun, idareye bildirilir', async () => {
    const now = new Date('2026-12-02T10:15:00+03:00');
    const fresh = { at: now.toISOString() };
    expect(boardCondition({ online: false, health: null, unlockedUntil: null, examActive: false }, now, false)).toBe('off');
    expect(boardCondition({ online: false, health: null, unlockedUntil: null, examActive: false }, now, true)).toBe('offline');
    expect(boardCondition({ online: true, health: { ...fresh, uiAlive: false }, unlockedUntil: null, examActive: false }, now, true)).toBe('ui');
    expect(boardCondition({ online: true, health: { ...fresh, uiAlive: true, locked: false }, unlockedUntil: new Date(now.getTime() - 5 * 60_000), examActive: false }, now, true)).toBe('unlocked');
    expect(boardCondition({ online: true, health: { ...fresh, uiAlive: true, locked: false }, unlockedUntil: new Date(now.getTime() + 60_000), examActive: false }, now, true)).toBe('ok');
    // Panelden kilitlendi; tahtanın son bildirimi kilitlenmeden önceydi: sorun sayılmaz (eski bildirim)
    const before = { at: new Date(now.getTime() - 60_000).toISOString(), uiAlive: true, locked: false };
    expect(boardCondition({ online: true, health: { ...before, lockedAt: new Date(now.getTime() - 30_000).toISOString() }, unlockedUntil: null, examActive: false }, now, true)).toBe('ok');
    // Kilitlendikten sonra hâlâ "açığım" diyorsa sorun
    expect(boardCondition({ online: true, health: { ...fresh, uiAlive: true, locked: false, lockedAt: new Date(now.getTime() - 5 * 60_000).toISOString() }, unlockedUntil: null, examActive: false }, now, true)).toBe('unlocked');
    // İnternetsiz kodla açılan tahta kendi süresini bildirir (0.28.2): süre bitmeden sorun sayılmaz, bitince sayılır
    const own = (min: number) => ({ ...fresh, uiAlive: true, locked: false, until: new Date(now.getTime() + min * 60_000).toISOString() });
    expect(boardCondition({ online: true, health: own(20), unlockedUntil: null, examActive: false }, now, true)).toBe('ok');
    expect(boardCondition({ online: true, health: own(-5), unlockedUntil: null, examActive: false }, now, true)).toBe('unlocked');
    // Tahta "kilit ekranı çalışmıyor" bildirince idareye bir kez bildirim
    const post = () => t.app.inject({ method: 'POST', url: '/api/board/status', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': BREAK }, payload: { version: '0.7.0', locked: true, health: { uiAlive: false } } });
    expectStatus(await post(), 200);
    expectStatus(await post(), 200);
    const inbox = (await owner.get(path('inbox'))).json();
    const list = Array.isArray(inbox) ? inbox : (inbox.items ?? inbox.notifications ?? []);
    expect(list.filter((n: { kind: string }) => n.kind === 'board-problem')).toHaveLength(1);
    expectStatus(await t.app.inject({ method: 'POST', url: '/api/board/status', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': BREAK }, payload: { version: '0.7.0', locked: true, health: { uiAlive: true } } }), 200);
  });

  it('kapanış nedeni: kapatıldı, yeniden başlıyor, hizmet durduruldu; hizmetin durdurulması ve bekçi idareye bildirilir', async () => {
    const status = (events: { action: string; at: string; note?: string }[]) =>
      t.app.inject({ method: 'POST', url: '/api/board/status', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': BREAK }, payload: { version: '0.19.0', locked: true, health: { uiAlive: true }, events } });
    const at = (min: number) => new Date(Date.parse(BREAK) + min * 60_000).toISOString();
    const stopOf = async () => (await owner.get(path('boards'))).json().find((b: { id: string }) => b.id === boardId).stop;
    // Hizmet elle durduruldu (tahta kapanırken son olay): hap kırmızı, idareye kurcalama bildirimi
    expectStatus(await status([{ action: 'service-stop', at: at(0), note: 'tahta kilitliyken' }]), 200);
    expect(await stopOf()).toEqual({ kind: 'service', at: at(0) });
    const inbox = (await owner.get(path('inbox'))).json();
    const list = Array.isArray(inbox) ? inbox : (inbox.items ?? inbox.notifications ?? []);
    expect(list.some((n: { body: string }) => n.body.includes('kilit hizmeti durduruldu (tahta kilitliyken)'))).toBe(true);
    // Bekçi yeniden açtı, tahta bağlandı: kapanış nedeni silinir; olaylar kayıtlarda
    expectStatus(await status([{ action: 'watchdog', at: at(1), note: 'durdurulan kilit hizmetini yeniden açtı' }]), 200);
    expect(await stopOf()).toBeNull();
    // Yeniden başlatma ve kapatma
    expectStatus(await status([{ action: 'power-off', at: at(0), note: 'yeniden başlatıldı' }]), 200);
    expect((await stopOf()).kind).toBe('reboot');
    expectStatus(await status([{ action: 'power-off', at: at(-1) }]), 200);
    expect((await stopOf()).kind).toBe('off');
    // Bağlantı geri gelince gelen eski olaylar (dün kapanmış, bugün açılmış) hapı değiştirmez
    expectStatus(await status([{ action: 'power-off', at: at(-1200) }, { action: 'power-on', at: at(-30) }, { action: 'power-lost', at: at(-60) }]), 200);
    expect(await stopOf()).toBeNull();
    // Bilinmeyen olay türü kabul edilmez
    expectStatus(await status([{ action: 'bilinmeyen', at: at(0) }]), 400);
    const ev = (await owner.get(path(`boards/events?boardId=${boardId}`))).json() as { action: string }[];
    for (const a of ['service-stop', 'watchdog', 'power-off', 'power-on', 'power-lost']) expect(ev.some((e) => e.action === a)).toBe(true);
  });

  it('kullanım raporu: ders dakikası ve açık dakika sayılır, açılma sayısı artar; ses sınırı ve kat yeri kaydedilir', async () => {
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true }), 200);
    expect(await runBoardUsage(t.app.deps, new Date(LESSON))).toBe(1);
    expect(await runBoardUsage(t.app.deps, new Date(LESSON))).toBe(0);
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/lock`), LESSON), 200);
    await runBoardUsage(t.app.deps, new Date(Date.parse(LESSON) + 60_000));
    const r = (await owner.get(path('boards/report?from=2026-12-01&to=2026-12-03'))).json();
    expect(r.boards[0]).toMatchObject({ lessonMin: 2, openMin: 1, share: 50 });
    expect(r.opens).toBeGreaterThanOrEqual(1);
    expect(r.heat.find((h: { weekday: number; periodNo: number }) => h.weekday === 3 && h.periodNo === 2).share).toBe(50);
    expectStatus(await owner.get(path('boards/report.xlsx?from=2026-12-01&to=2026-12-03')), 200);
    // Ses sınırı tahtaya özel; kat planı yeri
    const cur = (await owner.get(path('boards'))).json()[0];
    expectStatus(await owner.put(path(`boards/${boardId}`), { name: cur.name, volumeMax: 60 }), 200);
    expect((await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': LESSON } })).json().volumeMax).toBe(60);
    // Güncelleme kanalı okul ayarıdır: değişince bütün tahtalar onu izler
    const planUpdate = async () => (await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': LESSON } })).json().update;
    expect((await planUpdate()).channel).toBe('stable');
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardChannel: 'beta' } }), 200);
    expect(await planUpdate()).toMatchObject({ channel: 'beta', manifestUrl: expect.stringMatching(/okul-pano-tahta-beta\/tahta\.json$/) });
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardChannel: 'stable' } }), 200);
    expect((await planUpdate()).channel).toBe('stable');
    // Kat planı (krokiden): yer adı okulda tek; alan eklenir, tahta yerleşir; alan silinince tahta plandan çıkar
    expectStatus(await owner.put(path(`boards/${boardId}`), { name: cur.name, placeName: ' A-Kat1-02 ' }), 200);
    expect((await owner.get(path('boards'))).json()[0].placeName).toBe('A-Kat1-02');
    const planBody = (imageUrl: string | null = null) => ({
      areas: [{ key: 'yeni-1', name: 'Ana Bina · Kat 1', building: 'Ana Bina', color: 'indigo', doors: [{ x: 0, y: 50, vertical: true }, { x: 50, y: 100, vertical: false, size: 15 }], imageUrl }],
      boards: [{ id: boardId, area: 'yeni-1', x: 27, y: 22, vertical: false }],
    });
    expectStatus(await owner.put(path('boards/plan'), planBody('/uploads/00000000-0000-0000-0000-000000000000/00000000-0000-0000-0000-000000000000.png')), 400);
    expectStatus(await owner.put(path('boards/plan'), { ...planBody(), areas: [{ ...planBody().areas[0], color: 'green' }] }), 400);
    expectStatus(await as('Ayşe', 'PUT', path('boards/plan'), LESSON, planBody()), 403);
    expectStatus(await owner.put(path('boards/plan'), planBody()), 200);
    const areas = (await owner.get(path('boards/plan'))).json();
    expect(areas).toEqual([expect.objectContaining({ name: 'Ana Bina · Kat 1', building: 'Ana Bina', color: 'indigo', doors: [{ x: 0, y: 50, vertical: true }, { x: 50, y: 100, vertical: false, size: 15 }] })]);
    expect((await owner.get(path('boards'))).json()[0].plan).toEqual({ areaId: areas[0].id, x: 27, y: 22, vertical: false });
    // Var olan alan kimliğiyle güncellenir (yeni alan açılmaz)
    expectStatus(await owner.put(path('boards/plan'), { areas: [{ ...planBody().areas[0], key: areas[0].id, name: 'Ana Bina · Zemin' }], boards: [{ id: boardId, area: areas[0].id, x: 50, y: 80, vertical: true }] }), 200);
    const again = (await owner.get(path('boards/plan'))).json();
    expect(again.map((a: { id: string; name: string }) => [a.id, a.name])).toEqual([[areas[0].id, 'Ana Bina · Zemin']]);
    expect(again[0].items).toEqual([]);
    // Çizim öğeleri (oda, koridor…): alanla kaydedilir, boş ad null olur; bir alanda en çok 80 öğe
    const item = (i: number) => ({ id: `o${i}`, type: 'room', x: 10, y: 10, w: 18, h: 26, name: i ? null : ' 9-A ' });
    expectStatus(await owner.put(path('boards/plan'), { areas: [{ ...planBody().areas[0], key: areas[0].id, name: 'Ana Bina · Zemin', items: [item(0), { ...item(1), type: 'exit', name: '' }] }], boards: [] }), 200);
    expect((await owner.get(path('boards/plan'))).json()[0].items).toEqual([{ ...item(0), name: '9-A' }, { ...item(1), type: 'exit', name: null }]);
    expectStatus(await owner.put(path('boards/plan'), { areas: [{ ...planBody().areas[0], key: areas[0].id, items: [{ ...item(0), type: 'kapi' }] }], boards: [] }), 400);
    expectStatus(await owner.put(path('boards/plan'), { areas: [{ ...planBody().areas[0], key: areas[0].id, items: Array.from({ length: 81 }, (_, i) => item(i)) }], boards: [] }), 400);
    expectStatus(await owner.put(path('boards/plan'), { areas: [{ ...planBody().areas[0], key: areas[0].id, name: 'Ana Bina · Zemin' }], boards: [{ id: boardId, area: areas[0].id, x: 50, y: 80, vertical: true }] }), 200);
    // Atölyenin alanı: elle kurulmuş planda bu adla alan açılır, tahta boş bir yere dizilir; yazım farkı yeni alan açmaz
    // Görünen ad: atölyede atölye/laboratuvar adı zorunlu; sınıf tahtasında sınıfın adı (gönderilen yok sayılır)
    expectStatus(await owner.put(path(`boards/${boardId}`), { name: ' ', kind: 'workshop', roomClassIds: [classId], roomSubjects: [] }), 400);
    expectStatus(await owner.put(path(`boards/${boardId}`), { name: 'Bilişim  Atölyesi', kind: 'workshop', roomClassIds: [classId], roomSubjects: [], zone: ' Atölye  binası ' }), 200);
    expect((await owner.get(path('boards'))).json()[0].name).toBe('Bilişim Atölyesi');
    const zoned = (await owner.get(path('boards'))).json()[0];
    expect(zoned.zone).toBe('Atölye binası');
    const withZone = (await owner.get(path('boards/plan'))).json() as { id: string; name: string; color: string }[];
    expect(withZone.map((a) => a.name)).toEqual(['Ana Bina · Zemin', 'Atölye binası']);
    expect(zoned.plan).toEqual({ areaId: withZone[1]!.id, x: 17, y: 22, vertical: false });
    expectStatus(await owner.put(path(`boards/${boardId}`), { name: cur.name, zone: 'atölye BİNASI' }), 200);
    expect((await owner.get(path('boards'))).json()[0].zone).toBe('Atölye binası');
    expect((await owner.get(path('boards/plan'))).json()).toHaveLength(2);
    expect((await owner.get(path(`boards/options`))).json().zones).toEqual(['Atölye binası']);
    // Planda alanın adı değişince atölyenin alanı da değişir (tahta listesindeki başlık planla aynı kalır)
    const renamed = withZone.map((a) => ({ ...planBody().areas[0], key: a.id, name: a.name === 'Atölye binası' ? 'B Blok atölyeler' : a.name }));
    expectStatus(await owner.put(path('boards/plan'), { areas: renamed, boards: [{ id: boardId, area: withZone[1]!.id, x: 17, y: 22, vertical: false }] }), 200);
    expect((await owner.get(path('boards'))).json()[0].zone).toBe('B Blok atölyeler');
    expectStatus(await owner.put(path('boards/plan'), { areas: withZone.map((a) => ({ ...planBody().areas[0], key: a.id, name: a.name })), boards: [{ id: boardId, area: withZone[1]!.id, x: 17, y: 22, vertical: false }] }), 200);
    expect((await owner.get(path('boards'))).json()[0].zone).toBe('Atölye binası');
    // Alanın adı alandan değişir: tahtalar ve plandaki alan birlikte; var olan adla iki alan birleşir
    expectStatus(await as('Ayşe', 'POST', path('boards/zones/rename'), LESSON, { from: 'Atölye binası', to: 'B Blok' }), 403);
    expectStatus(await owner.post(path('boards/zones/rename'), { from: 'Yok', to: 'B Blok' }), 400);
    expect((await owner.post(path('boards/zones/rename'), { from: 'atölye BİNASI', to: ' B  Blok ' })).json()).toEqual({ boards: 1, name: 'B Blok', merged: false });
    expect((await owner.get(path('boards'))).json()[0]).toMatchObject({ zone: 'B Blok', plan: { areaId: withZone[1]!.id } });
    expect(((await owner.get(path('boards/plan'))).json() as { name: string }[]).map((a) => a.name)).toEqual(['Ana Bina · Zemin', 'B Blok']);
    expect((await owner.post(path('boards/zones/rename'), { from: 'B Blok', to: 'ana bina · zemin' })).json()).toMatchObject({ name: 'Ana Bina · Zemin', merged: true });
    expect((await owner.get(path('boards'))).json()[0]).toMatchObject({ zone: 'Ana Bina · Zemin', plan: { areaId: withZone[0]!.id } });
    expect(((await owner.get(path('boards/plan'))).json() as { name: string }[]).map((a) => a.name)).toEqual(['Ana Bina · Zemin']);
    // Sınıfa dönünce alan silinir; katının adında alan yoksa tahta plandan çıkar ("Yerleştirilmemiş")
    expectStatus(await owner.put(path(`boards/${boardId}`), { name: 'Başka ad', kind: 'class', classGroupId: classId }), 200);
    expect((await owner.get(path('boards'))).json()[0]).toMatchObject({ name: '10-A', zone: null, plan: null });
    expectStatus(await owner.put(path('boards/plan'), { areas: [], boards: [] }), 200);
    expect((await owner.get(path('boards/plan'))).json()).toEqual([]);
    // Kendiliğinden dizilmiş alan ilk kez kaydedilirken adı değiştiyse tahtanın katı da yeni adı alır (telefondaki liste)
    const auto = (id: string, from: string, name: string) => ({ areas: [{ ...planBody().areas[0], key: 'yeni-a', name, origin: { id, name: from } }], boards: [] });
    const floorBefore = (await owner.get(path('boards'))).json()[0].floor as string | null;
    expectStatus(await owner.put(path(`boards/${boardId}`), { floor: null }), 200);
    expectStatus(await owner.put(path('boards/plan'), auto('auto:none', 'Katı seçilmemiş', 'Katı seçilmemiş')), 200);
    expect((await owner.get(path('boards'))).json()[0].floor).toBeNull();
    expectStatus(await owner.put(path('boards/plan'), { areas: [], boards: [] }), 200);
    expectStatus(await owner.put(path('boards/plan'), auto('auto:none', 'Katı seçilmemiş', 'Zemin kat')), 200);
    expect((await owner.get(path('boards'))).json()[0].floor).toBe('Zemin kat');
    expectStatus(await owner.put(path('boards/plan'), { areas: [], boards: [] }), 200);
    expectStatus(await owner.put(path('boards/plan'), auto('auto:floor:zemin KAT', 'Zemin kat', 'Giriş katı')), 200);
    expect((await owner.get(path('boards'))).json()[0].floor).toBe('Giriş katı');
    expectStatus(await owner.put(path('boards/plan'), { areas: [], boards: [] }), 200);
    expectStatus(await owner.put(path(`boards/${boardId}`), { floor: floorBefore }), 200);
    expect((await owner.get(path('boards'))).json()[0].plan).toBeNull();
    expectStatus(await owner.put(path(`boards/${boardId}`), { name: cur.name, placeName: null }), 200);
    // Gürültü uyarısı: varsayılan kapalı; okul açınca tahtaya gider, tahtanın ayarından kapatılır
    const plan = async () => (await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': LESSON } })).json().noise;
    expect(await plan()).toEqual({ on: false, level: 'mid' });
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardNoise: true, boardNoiseLevel: 'high' } }), 200);
    expect(await plan()).toEqual({ on: true, level: 'high' });
    expectStatus(await owner.put(path(`boards/${boardId}`), { name: cur.name, noiseOff: true }), 200);
    expect(await plan()).toEqual({ on: false, level: 'high' });
    expect((await owner.get(path('boards'))).json()[0].noiseOff).toBe(true);
    expectStatus(await owner.put(path(`boards/${boardId}`), { name: cur.name, noiseOff: false }), 200);
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardNoise: false, boardNoiseLevel: 'mid' } }), 200);
  });

  it('arıza bildirimi: öğretmen bildirir, sorumluya gider; kartta görünür, giderilince kapanır', async () => {
    const report = (who: string, body: object) => as(who, 'POST', path(`boards/${boardId}/faults`), LESSON, body);
    expect((await report('Ayşe', { category: 'yok' })).statusCode).toBe(400);
    // Sorumlu seçilmediyse idareye gider
    expect((await report('Ayşe', { category: 'sound', note: 'Hoparlörden ses gelmiyor.' })).json()).toEqual({ ok: true, duplicate: false, tested: false });
    const inbox = (await owner.get(path('inbox'))).json();
    const items = (Array.isArray(inbox) ? inbox : (inbox.items ?? inbox.notifications ?? [])) as { title: string; body: string }[];
    expect(items.some((n) => n.title.includes('ses yok') && n.body.includes('Hoparlörden ses gelmiyor.'))).toBe(true);
    // Aynı türden açık arıza ikinci kez açılmaz
    expect((await report('Burak', { category: 'sound' })).json().duplicate).toBe(true);
    expect((await owner.get(path('boards'))).json()[0].openFaults).toEqual(['sound']);
    // Öğretmen listeyi göremez; sorumlu seçilince görür ve giderildi der
    expect((await as('Cem', 'GET', path('boards/faults'), LESSON)).statusCode).toBe(403);
    const members = (await owner.get(path('members'))).json() as { email: string; userId: string }[];
    const cem = members.find((m) => m.email === 'cem@tahta.test')!.userId;
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardFaultContacts: [cem] } }), 200);
    const list = (await as('Cem', 'GET', path('boards/faults'), LESSON)).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ category: 'sound', reportedBy: 'Ayşe Yılmaz', resolvedAt: null });
    expectStatus(await as('Cem', 'POST', path(`boards/faults/${list[0].id}/resolve`), LESSON), 200);
    expect((await as('Cem', 'POST', path(`boards/faults/${list[0].id}/resolve`), LESSON)).statusCode).toBe(404);
    expect((await owner.get(path('boards'))).json()[0].openFaults).toEqual([]);
    expect((await owner.get(path('boards/faults'))).json()[0].resolvedBy).toBe('Cem Kaya');
    // Oturum temizliği varsayılan açık; açan kişinin izi tahtaya gider
    expect((await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': LESSON } })).json().cleanSessions).toBe(true);
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardFaultContacts: [] } }), 200);
  });

  it('arızada tahta kendini test eder: olası neden ve servis bilgisi; yeniden başlatma yalnızca kilitliyken', async () => {
    const online = vi.spyOn(boardHub, 'isOnline').mockReturnValue(true);
    const sent = vi.spyOn(boardHub, 'send');
    try {
      const r = (await as('Ayşe', 'POST', path(`boards/${boardId}/faults`), LESSON, { category: 'pen' })).json();
      expect(r.tested).toBe(true);
      const cmd = sent.mock.calls.find(([id, m]) => id === boardId && m.type === 'diagnose')![1] as { faultId: string };
      const diag = (faultId: string) =>
        t.app.inject({
          method: 'POST',
          url: '/api/board/diagnosis',
          headers: { authorization: `Bearer ${boardToken}` },
          payload: { faultId, checks: { touch: 0, displays: 1, audio: 1, muted: false, latencyMs: 90, diskFreePct: 3, clockOffsetSec: 1, uptimeSec: 100, panelKeys: 1, panelKeysPressed: 4, panelKeyDevices: 'Video Bus' }, device: { model: 'Örnek Tahta 75', serial: 'SN-0001', os: 'Pardus 23', version: '0.9.0' } },
        });
      expectStatus(await diag(cmd.faultId), 204);
      const [f] = (await owner.get(path('boards/faults'))).json();
      expect(f.diagnosis.cause.hardware).toBe(true);
      expect(f.diagnosis.cause.text).toContain('dokunmatik çerçeveyi görmüyor');
      expect(f.diagnosis.cause.text).toContain('%3 boş');
      expect(f.diagnosis.checks).toMatchObject({ panelKeys: 1, panelKeysPressed: 4, panelKeyDevices: 'Video Bus' });
      expect(f.diagnosis.device).toEqual({ model: 'Örnek Tahta 75', serial: 'SN-0001', os: 'Pardus 23', version: '0.9.0' });
      // İkinci sonuç ilkini değiştirmez
      expectStatus(await diag(cmd.faultId), 204);
      // Yeniden başlatma: öğretmen yapamaz; idare kilitliyken yapar
      expect((await as('Ayşe', 'POST', path(`boards/${boardId}/restart`), LESSON)).statusCode).toBe(403);
      expectStatus(await owner.post(path(`boards/${boardId}/restart`), {}), 200);
      expect(sent.mock.calls.some(([id, m]) => id === boardId && m.type === 'restart')).toBe(true);
      expectStatus(await owner.post(path(`boards/faults/${f.id}/resolve`), {}), 200);
    } finally {
      online.mockRestore();
      sent.mockRestore();
    }
  });

  it('sınıfa çağrı: tahtada ad yok, öğretmene ad bildirim kutusunda; Gördüm ve Görülmedi', async () => {
    expectStatus(await owner.post(path('students'), { schoolNo: '1234', fullName: 'Deniz Örnek', birthDate: '2010-05-04', classGroupId: classId }), 201);
    const send = (who: string, body: object) => as(who, 'POST', path('boards/calls'), LESSON, body);
    expect((await send('Ayşe', { kind: 'note', classGroupId: classId, note: 'Deneme' })).statusCode).toBe(403);
    expect((await send('owner', { kind: 'student', classGroupId: classId, schoolNo: '9999', place: 'müdür yardımcısı odasına' })).statusCode).toBe(400);
    // Tahta kilitli: tahtaya gitmez, görülmedi
    const locked = (await send('owner', { kind: 'student', classGroupId: classId, schoolNo: '1234', place: 'müdür yardımcısı odasına' })).json();
    expect(locked.delivered).toBe(false);
    const online = vi.spyOn(boardHub, 'isOnline').mockReturnValue(true);
    const sent = vi.spyOn(boardHub, 'send');
    try {
      // Dersin öğretmeni açar, idare çağırır
      expect((await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true })).json()).toMatchObject({ ok: true });
      const r = (await send('owner', { kind: 'student', classGroupId: classId, schoolNo: '1234', place: 'müdür yardımcısı odasına' })).json();
      expect(r.delivered).toBe(true);
      const msg = sent.mock.calls.find(([id, m]) => id === boardId && m.type === 'call')![1] as { id: string; text: string };
      expect(msg.text).toBe('1234 numaralı öğrenci müdür yardımcısı odasına');
      expect(msg.text).not.toContain('Deniz');
      const inbox = (await as('Ayşe', 'GET', path('inbox'), LESSON)).json();
      const items = (Array.isArray(inbox) ? inbox : (inbox.items ?? inbox.notifications ?? [])) as { body: string }[];
      expect(items.some((n) => n.body.includes('Deniz Örnek (1234)'))).toBe(true);
      expectStatus(await t.app.inject({ method: 'POST', url: `/api/board/calls/${msg.id}/seen`, headers: { authorization: `Bearer ${boardToken}` } }), 204);
      const list = (await owner.get(path('boards/calls'))).json() as { id: string; status: string }[];
      expect(list.find((c) => c.id === msg.id)!.status).toBe('seen');
      expect(list.find((c) => c.id === locked.id)!.status).toBe('missed');
      expectStatus(await owner.post(path(`boards/${boardId}/lock`), {}), 200);
    } finally {
      online.mockRestore();
      sent.mockRestore();
    }
  });

  it('dersi önceden hazırlama: kendi dersine eklenir; dersin öğretmeni açınca tahtaya bir kez gider', async () => {
    const date = '2026-12-02';
    const lessons = (await as('Ayşe', 'GET', path(`boards/preps?date=${date}`), LESSON)).json() as { periodNo: number; classGroupId: string; items: unknown[] }[];
    expect(lessons.map((l) => l.periodNo)).toEqual([2]);
    const target = { date, periodNo: 2, classGroupId: classId };
    expect((await as('Ayşe', 'POST', path('boards/preps/link'), LESSON, { ...target, periodNo: 3, url: 'geogebra.org/m/abc' })).statusCode).toBe(400);
    expect((await as('Ayşe', 'POST', path('boards/preps/link'), LESSON, { ...target, date: '2026-11-30', url: 'geogebra.org/m/abc' })).statusCode).toBe(400);
    expectStatus(await as('Ayşe', 'POST', path('boards/preps/link'), LESSON, { ...target, url: 'geogebra.org/m/abc' }), 201);
    const m = multipartBody('file', 'Üslü sayılar.pdf', Buffer.from('%PDF-1.4'), 'application/pdf');
    expectStatus(await t.app.inject({ method: 'POST', url: `${path('boards/preps/file')}?date=${date}&periodNo=2&classGroupId=${classId}`, headers: { ...m.headers, authorization: `Bearer ${tokens['Ayşe']}`, 'x-test-now': LESSON }, payload: m.payload }), 201);
    const items = (await as('Ayşe', 'GET', path(`boards/preps?date=${date}`), LESSON)).json()[0].items as { name: string; kind: string }[];
    expect(items.map((i) => i.kind).sort()).toEqual(['file', 'link']);
    // Başka öğretmen göremez
    expect((await as('Cem', 'GET', path(`boards/preps?date=${date}`), LESSON)).json().flatMap((l: { items: unknown[] }) => l.items)).toEqual([]);
    // Aynı sınıfta aynı dersin iki saati (Fizik 3. ve 4. ders) tek satırdır; 4. derse eklenen içerik o satırda görünür
    const cem = (await as('Cem', 'GET', path(`boards/preps?date=${date}`), LESSON)).json() as { periodNo: number; periodNos: number[] }[];
    expect(cem.map((l) => [l.periodNo, l.periodNos])).toEqual([[3, [3, 4]]]);
    expectStatus(await as('Cem', 'POST', path('boards/preps/link'), LESSON, { date, periodNo: 4, classGroupId: classId, url: 'phet.colorado.edu' }), 201);
    expect((await as('Cem', 'GET', path(`boards/preps?date=${date}`), LESSON)).json()[0].items).toHaveLength(1);
    // Bir derse en çok 10 içerik (bütün saatleri birlikte)
    for (let i = 2; i <= 10; i++) expectStatus(await as('Cem', 'POST', path('boards/preps/link'), LESSON, { date, periodNo: 3, classGroupId: classId, url: `phet.colorado.edu/${i}` }), 201);
    const full = await as('Cem', 'POST', path('boards/preps/link'), LESSON, { date, periodNo: 4, classGroupId: classId, url: 'phet.colorado.edu/11' });
    expect(full.statusCode).toBe(400);
    expect(full.json().message).toContain('en çok 10');
    const sent = vi.spyOn(boardHub, 'send');
    try {
      expect((await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true })).json()).toMatchObject({ ok: true, as: 'lesson' });
      const prep = sent.mock.calls.filter(([id, msg]) => id === boardId && msg.type === 'prep');
      expect(prep).toHaveLength(1);
      expect(prep[0]![1]).toMatchObject({ folder: 'Matematik', files: [{ name: 'Üslü sayılar.pdf' }], links: [{ url: 'https://geogebra.org/m/abc' }] });
      sent.mockClear();
      expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true }), 200);
      expect(sent.mock.calls.some(([, msg]) => msg.type === 'prep')).toBe(false);
      // Ders sırasında eklenen içerik: tahta açıkken hemen gider
      expect((await as('Ayşe', 'POST', path('boards/preps/link'), LESSON, { ...target, url: 'eba.gov.tr/ders' })).json()).toMatchObject({ sent: true });
      const late = sent.mock.calls.filter(([id, msg]) => id === boardId && msg.type === 'prep');
      expect(late).toHaveLength(1);
      expect(late[0]![1]).toMatchObject({ folder: 'Matematik', files: [], links: [{ url: 'https://eba.gov.tr/ders' }] });
      // Canlı bağlantı mesajı kaçırsa da tahta dakikalık durum bildiriminde açık dersin içeriğini yeniden alır
      const st = await t.app.inject({ method: 'POST', url: '/api/board/status', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': LESSON }, payload: { version: '0.29.0', locked: false, health: { uiAlive: true } } });
      expectStatus(st, 200);
      expect(st.json().files).toBe(1);
      expect(st.json().prep.files.map((f: { name: string }) => f.name)).toEqual(['Üslü sayılar.pdf']);
      expect(st.json().prep.links.map((l: { url: string }) => l.url).sort()).toEqual(['https://eba.gov.tr/ders', 'https://geogebra.org/m/abc']);
      // Eklenenlerin hepsi tek listede (gitmiş olanlar da), buradan kaldırılır
      const all = (await as('Ayşe', 'GET', path('boards/preps/all'), LESSON)).json() as { id: string; subject: string; sent: boolean }[];
      expect(all).toHaveLength(3);
      expect(all.every((x) => x.subject === 'Matematik' && x.sent)).toBe(true);
      expectStatus(await as('Ayşe', 'DELETE', path(`boards/preps/${all[2]!.id}`), LESSON), 204);
      expect((await as('Ayşe', 'GET', path('boards/preps/all'), LESSON)).json()).toHaveLength(2);
      expectStatus(await as('owner', 'POST', path(`boards/${boardId}/lock`), LESSON), 200);
    } finally {
      sent.mockRestore();
    }
  });

  it('toplu kurulum: katalogdan seçilir, tahta bekleyeni alır ve sonucu bildirir; Wi-Fi şifresi sonra silinir', async () => {
    const board = (method: 'GET' | 'POST', url: string, payload?: object) => t.app.inject({ method, url, headers: { authorization: `Bearer ${boardToken}` }, ...(payload ? { payload } : {}) });
    expect((await owner.post(path('boards/jobs'), { kind: 'app', app: 'rm -rf' })).statusCode).toBe(400);
    expect((await as('Ayşe', 'POST', path('boards/jobs'), LESSON, { kind: 'app', app: 'geogebra' })).statusCode).toBe(403);
    expect((await owner.post(path('boards/jobs'), { kind: 'wifi', ssid: 'Okul', password: 'kisa' })).statusCode).toBe(400);
    expectStatus(await owner.post(path('boards/jobs'), { kind: 'app', app: 'geogebra' }), 201);
    expectStatus(await owner.post(path('boards/jobs'), { kind: 'wifi', ssid: 'Okul-Ag', password: 'gizli-sifre-1' }), 201);
    const pending = (await board('GET', '/api/board/jobs')).json() as { id: string; kind: string; params: Record<string, string> }[];
    expect(pending.map((j) => j.kind)).toEqual(['app', 'wifi']);
    expect(pending[1]!.params).toEqual({ ssid: 'Okul-Ag', password: 'gizli-sifre-1' });
    // Panel şifreyi görmez
    const list = (await owner.get(path('boards/jobs'))).json() as { id: string; kind: string; pending: number; failed: number }[];
    expect(JSON.stringify(list)).not.toContain('gizli-sifre-1');
    expectStatus(await board('POST', `/api/board/jobs/${pending[0]!.id}/result`, { ok: true }), 204);
    expectStatus(await board('POST', `/api/board/jobs/${pending[1]!.id}/result`, { ok: false, error: 'Ağ bulunamadı.' }), 204);
    const after = (await owner.get(path('boards/jobs'))).json() as { kind: string; failed: number; boards: { error: string | null }[] }[];
    // Biten kurulum Toplu işler'de kalmaz, Geçmiş'te görünür; hata veren Toplu işler'de kalır, Geçmiş'e yazılmaz
    expect(after.find((j) => j.kind === 'app')).toBeUndefined();
    const hist = (g: string) => owner.get(path(`boards/jobs/history?group=${g}`)).then((x) => x.json() as { id: string; kind: string; boards: { name: string }[] }[]);
    expect((await hist('other')).map((j) => [j.kind, j.boards.length])).toEqual([['app', 1]]);
    expect(await hist('os')).toEqual([]);
    expect((await owner.get(path('boards/jobs/history?group=baska'))).statusCode).toBe(400);
    expect((await as('Ayşe', 'GET', path('boards/jobs/history?group=os'), LESSON)).statusCode).toBe(403);
    expect(after.find((j) => j.kind === 'wifi')!.boards[0]!.error).toBe('Ağ bulunamadı.');
    expect((await board('GET', '/api/board/jobs')).json()).toEqual([]);
    // Bütün tahtalar bitirdi: şifre silindi, yeniden denenemez
    expect((await owner.post(path(`boards/jobs/${pending[1]!.id}/retry`), {})).statusCode).toBe(400);
    expectStatus(await owner.post(path(`boards/jobs/${pending[0]!.id}/retry`), {}), 200);
    expectStatus(await owner.del(path(`boards/jobs/${pending[0]!.id}`)), 204);
    expectStatus(await owner.del(path(`boards/jobs/${pending[1]!.id}`)), 204);
    // Kaldır yalnızca bitmeyeni siler: biten kurulum Geçmiş'te kalır
    expect((await hist('other')).map((j) => j.kind)).toEqual(['app']);
    expect((await owner.get(path('boards/jobs'))).json()).toEqual([]);
    // 1 yıldan eski kayıt silinir
    await t.database.db.update(boardJobResults).set({ updatedAt: new Date(Date.now() - 366 * 86400_000) }).where(eq(boardJobResults.jobId, pending[0]!.id));
    expect(await hist('other')).toEqual([]);
  });

  it('paketle kurma ve kaldırma: yalnızca idare; önce tahtada denenir, ad doğrulanır', async () => {
    const board = (method: 'GET' | 'POST', url: string, payload?: object) => t.app.inject({ method, url, headers: { authorization: `Bearer ${boardToken}` }, ...(payload ? { payload } : {}) });
    for (const pkg of ['-o', 'vlc; rm -rf /', '--allow-remove-essential', 'okulyayin-tahta', 'a']) {
      expect((await owner.post(path('boards/jobs'), { kind: 'package', pkg })).statusCode).toBe(400);
    }
    // Sorumlu olmayan öğretmen paket adıyla kuramaz
    expect((await as('Ayşe', 'POST', path('boards/jobs'), LESSON, { kind: 'package', pkg: 'inkscape' })).statusCode).toBe(403);
    // Eski sürümlü tahtada deneme yapılmaz
    expectStatus(await board('POST', '/api/board/status', { version: '0.16.0', locked: true }), 200);
    const online = vi.spyOn(boardHub, 'isOnline').mockReturnValue(true);
    const sent = vi.spyOn(boardHub, 'send');
    try {
      expect((await owner.post(path('boards/jobs/check'), { pkg: 'inkscape', action: 'install' })).json()).toEqual({ id: null, boardName: null });
      expectStatus(await board('POST', '/api/board/status', { version: '0.17.0', locked: true }), 200);
      const c = (await owner.post(path('boards/jobs/check'), { pkg: 'Inkscape', action: 'install' })).json() as { id: string; boardName: string };
      expect(c.id).toBeTruthy();
      expect(sent.mock.calls.find(([, m]) => m.type === 'pkgcheck')![1]).toEqual({ type: 'pkgcheck', id: c.id, pkg: 'inkscape', action: 'install' });
      expect((await owner.get(path(`boards/jobs/check/${c.id}`))).json()).toMatchObject({ status: 'waiting' });
      const result = { ok: true, packages: ['inkscape'], installed: false, count: 12, sizeMb: 85, removes: [], summary: 'vector-based drawing program' };
      expectStatus(await board('POST', `/api/board/pkgcheck/${c.id}`, result), 204);
      // İkinci kez yazılamaz
      expect((await board('POST', `/api/board/pkgcheck/${c.id}`, result)).statusCode).toBe(404);
      expect((await owner.get(path(`boards/jobs/check/${c.id}`))).json()).toMatchObject({ status: 'done', result: { count: 12, sizeMb: 85 } });
    } finally {
      online.mockRestore();
      sent.mockRestore();
    }
    expectStatus(await owner.post(path('boards/jobs'), { kind: 'package', pkg: 'inkscape' }), 201);
    expectStatus(await owner.post(path('boards/jobs'), { kind: 'remove', pkg: 'vlc' }), 201);
    const pending = (await board('GET', '/api/board/jobs')).json() as { id: string; kind: string; params: Record<string, string> }[];
    expect(pending.map((j) => [j.kind, j.params])).toEqual([
      ['package', { pkg: 'inkscape' }],
      ['remove', { pkg: 'vlc' }],
    ]);
    for (const j of pending) {
      expectStatus(await board('POST', `/api/board/jobs/${j.id}/result`, { ok: true }), 204);
      expectStatus(await owner.del(path(`boards/jobs/${j.id}`)), 204);
    }
  });

  it('.deb dosyası: okul yükler, önce bir tahtada denenir ve kurulur, sonra bütün tahtalara; platformun listesi doğrudan kurulur', async () => {
    const board = (method: 'GET' | 'POST', url: string, payload?: object) => t.app.inject({ method, url, headers: { authorization: `Bearer ${boardToken}` }, ...(payload ? { payload } : {}) });
    const deb = Buffer.concat([Buffer.from('!<arch>\ndebian-binary   1700000000  0     0     100644  4         `\n2.0\n'), Buffer.alloc(2_500_000, 7)]);
    const upload = (who: string, name: string, data: Buffer) => {
      const m = multipartBody('file', name, data, 'application/vnd.debian.binary-package');
      return t.app.inject({ method: 'POST', url: path('boards/debs'), headers: { ...m.headers, authorization: `Bearer ${tokens[who]}` }, payload: m.payload });
    };
    // Öğretmen (sorumlu değil) yükleyemez; .deb olmayan dosya reddedilir
    expect((await upload('Ayşe', 'program.deb', deb)).statusCode).toBe(403);
    expect((await upload('owner', 'program.deb', Buffer.from('MZ not a deb file at all, really not'))).statusCode).toBe(400);
    expect((await upload('owner', 'program.exe', deb)).statusCode).toBe(400);
    const up = (await upload('owner', 'ornek-program_1.2_amd64.deb', deb)).json() as { id: string; sha256: string; size: number };
    expect(up.size).toBe(deb.length);
    // Denenmeden gönderilemez
    expect((await owner.post(path('boards/jobs'), { kind: 'deb', debId: up.id, boardId })).statusCode).toBe(400);
    expectStatus(await board('POST', '/api/board/status', { version: '0.18.0', locked: true }), 200);
    const online = vi.spyOn(boardHub, 'isOnline').mockReturnValue(true);
    const sent = vi.spyOn(boardHub, 'send');
    try {
      const c = (await owner.post(path('boards/jobs/check'), { debId: up.id, boardId })).json() as { id: string };
      expect(sent.mock.calls.find(([, m]) => m.type === 'pkgcheck')![1]).toEqual({ type: 'pkgcheck', id: c.id, pkg: '', action: 'deb', debId: up.id, sha256: up.sha256 });
      const result = { ok: true, packages: ['ornek-program'], installed: false, count: 3, sizeMb: 40, removes: [], summary: 'Örnek program', version: '1.2', maintainer: 'Örnek Yazılım', scripts: ['postinst'], addsRepo: true };
      expectStatus(await board('POST', `/api/board/pkgcheck/${c.id}`, result), 204);
    } finally {
      online.mockRestore();
      sent.mockRestore();
    }
    // Bir tahtaya kurulup denenmeden bütün tahtalara gönderilemez
    expect((await owner.post(path('boards/jobs'), { kind: 'deb', debId: up.id })).statusCode).toBe(400);
    expectStatus(await owner.post(path('boards/jobs'), { kind: 'deb', debId: up.id, boardId }), 201);
    const pilot = (await board('GET', '/api/board/jobs')).json() as { id: string; kind: string; params: Record<string, string> }[];
    expect(pilot[0]).toMatchObject({ kind: 'deb', params: { debId: up.id, sha256: up.sha256 } });
    const file = await board('GET', `/api/board/debs/${up.id}`);
    expect(file.statusCode).toBe(200);
    expect(file.headers['x-sha256']).toBe(up.sha256);
    expect(file.rawPayload.equals(deb)).toBe(true);
    expectStatus(await board('POST', `/api/board/jobs/${pilot[0]!.id}/result`, { ok: true }), 204);
    const list = (await owner.get(path('boards/jobs'))).json() as { kind: string; label: string; pilot: string | null; debId: string | null }[];
    expect(list.find((j) => j.kind === 'deb')).toMatchObject({ label: 'ornek-program 1.2', debId: up.id, pilot: expect.any(String), offer: true, boards: [] });
    // Deneme kurulumu bitti, dosya duruyor; bütün tahtalara gönderilir ve bitince sunucudan silinir
    expectStatus(await owner.post(path('boards/jobs'), { kind: 'deb', debId: up.id }), 201);
    const all = (await board('GET', '/api/board/jobs')).json() as { id: string }[];
    // Hata veren tahta varken dosya durur: yeniden denenebilir
    expectStatus(await board('POST', `/api/board/jobs/${all[0]!.id}/result`, { ok: false, error: 'İnternet kesildi.' }), 204);
    expect((await owner.get(path('boards/jobs'))).json()).toMatchObject([{ id: all[0]!.id, failed: 1, pending: 0, offer: false }]);
    expect((await owner.post(path(`boards/jobs/${all[0]!.id}/retry`), {})).json()).toMatchObject({ count: 1 });
    expectStatus(await board('POST', `/api/board/jobs/${all[0]!.id}/result`, { ok: true }), 204);
    expect((await owner.get(path('boards/jobs'))).json()).toEqual([]);
    expect(((await owner.get(path('boards/jobs/history?group=deb'))).json() as { pilot: string | null }[]).map((j) => Boolean(j.pilot))).toEqual([false, true]);
    expect((await board('GET', `/api/board/debs/${up.id}`)).statusCode).toBe(404);

    // Platformun doğruladığı program: okul göremez yükleyemez; listeden doğrudan kurulur
    expect((await owner.get('/api/platform/board-debs')).statusCode).toBe(403);
    const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
    const m = multipartBody('file', 'zoom_amd64.deb', deb, 'application/vnd.debian.binary-package');
    const pub = await t.app.inject({ method: 'POST', url: '/api/platform/board-debs?name=Zoom&hint=G%C3%B6r%C3%BCnt%C3%BCl%C3%BC%20g%C3%B6r%C3%BC%C5%9Fme&pkg=zoom&version=6.0', headers: { ...m.headers, authorization: `Bearer ${(await login(t.app, SUPER.email, SUPER.password)).token}` }, payload: m.payload });
    expectStatus(pub, 201);
    const cat = (await owner.get(path('boards/debs/catalog'))).json() as { id: string; name: string; hint: string }[];
    expect(cat).toEqual([expect.objectContaining({ name: 'Zoom', hint: 'Görüntülü görüşme', pkg: 'zoom' })]);
    expectStatus(await owner.post(path('boards/jobs'), { kind: 'deb', debId: cat[0]!.id }), 201);
    const job = (await board('GET', '/api/board/jobs')).json() as { id: string }[];
    expect((await board('GET', `/api/board/debs/${cat[0]!.id}`)).statusCode).toBe(200);
    expectStatus(await board('POST', `/api/board/jobs/${job[0]!.id}/result`, { ok: true }), 204);
    // Platformun dosyası kurulumdan sonra da durur
    expect((await root.get('/api/platform/board-debs')).json()).toHaveLength(1);
    expectStatus(await root.del(`/api/platform/board-debs/${cat[0]!.id}`), 204);
    for (const j of (await owner.get(path('boards/jobs'))).json() as { id: string }[]) expectStatus(await owner.del(path(`boards/jobs/${j.id}`)), 204);
  });

  it('Pardus güncellemeleri: bekleyen sayısı kartta; önce bir tahtada denenir, sonra bütün tahtalara; eski sürüm atlanır', async () => {
    const board = (method: 'GET' | 'POST', url: string, payload?: object) => t.app.inject({ method, url, headers: { authorization: `Bearer ${boardToken}` }, ...(payload ? { payload } : {}) });
    // Eski tahta programı: deneme gönderilemez, bütün tahtalara da gönderilemez (denenmedi)
    expectStatus(await board('POST', '/api/board/status', { version: '0.24.7', locked: true }), 200);
    expect((await owner.post(path('boards/jobs'), { kind: 'osupdate', boardId })).statusCode).toBe(400);
    expect((await owner.post(path('boards/jobs'), { kind: 'osupdate' })).statusCode).toBe(400);
    // Öğretmen (sorumlu değil) gönderemez
    expect((await as('Ayşe', 'POST', path('boards/jobs'), LESSON, { kind: 'osupdate', boardId })).statusCode).toBe(403);
    // Tahta bekleyen güncellemeleri bildirir; sonraki bildirimde göndermezse önceki sayı kalır
    expectStatus(await board('POST', '/api/board/status', { version: '0.25.0', locked: true, health: { uiAlive: true }, osUpdates: { pending: 143, checkedAt: '2026-12-14T08:00:00Z', reboot: false } }), 200);
    expectStatus(await board('POST', '/api/board/status', { version: '0.25.0', locked: true, health: { uiAlive: true } }), 200);
    const card = ((await owner.get(path('boards'))).json() as { id: string; health: { osUpdates?: { pending: number } } }[]).find((b) => b.id === boardId)!;
    expect(card.health.osUpdates).toMatchObject({ pending: 143, reboot: false });
    expectStatus(await owner.post(path('boards/jobs'), { kind: 'osupdate', boardId }), 201);
    const pilot = (await board('GET', '/api/board/jobs')).json() as { id: string; kind: string }[];
    expect(pilot[0]).toMatchObject({ kind: 'osupdate', params: { pilot: expect.any(String) } });
    expectStatus(await board('POST', `/api/board/jobs/${pilot[0]!.id}/result`, { ok: true, detail: { count: 143, minutes: 12, reboot: true } }), 204);
    const list = (await owner.get(path('boards/jobs'))).json() as { kind: string; pilot: string | null; offer: boolean; boards: unknown[] }[];
    const row = list.find((j) => j.kind === 'osupdate')!;
    expect(row.pilot).not.toBeNull();
    expect(row).toMatchObject({ offer: true, boards: [] });
    const past = (await owner.get(path('boards/jobs/history?group=os'))).json() as { boards: { note: string | null; upToDate: boolean }[] }[];
    expect(past[0]!.boards[0]).toMatchObject({ note: '143 paket güncellendi · 12 dk', upToDate: false });
    // Deneme sorunsuz bitti: bütün tahtalara gönderilir
    const r = await owner.post(path('boards/jobs'), { kind: 'osupdate' });
    expectStatus(r, 201);
    expect(r.json().count).toBeGreaterThan(0);
    for (const j of (await owner.get(path('boards/jobs'))).json() as { id: string }[]) expectStatus(await owner.del(path(`boards/jobs/${j.id}`)), 204);
  });

  it('tahta sorumlusu: tahtaları yönetir, tahta ayarlarını değiştirir; okulun diğer ayarlarını ve sorumluları değiştiremez', async () => {
    const members = (await owner.get(path('members'))).json() as { email: string; userId: string }[];
    const cem = members.find((m) => m.email === 'cem@tahta.test')!.userId;
    const patch = (who: string, payload: object) =>
      t.app.inject({ method: 'PATCH', url: `/api/schools/${schoolId}`, headers: { authorization: `Bearer ${tokens[who]}` }, payload });
    // Sorumlu değilken: kayıtlar, rapor ve tahta ayarı yok
    expect((await as('Cem', 'GET', path('boards/events'), LESSON)).statusCode).toBe(403);
    expect((await as('Cem', 'GET', path('boards/report'), LESSON)).statusCode).toBe(403);
    expect((await patch('Cem', { settings: { boardUsb: 'always' } })).statusCode).toBe(403);
    // Birden çok sorumlu: öğretmen ve idare birlikte
    const owners = members.filter((m) => m.email === 'mudur@tahta.test').map((m) => m.userId);
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardFaultContacts: [cem, ...owners] } }), 200);
    expectStatus(await as('Cem', 'GET', path('boards/events'), LESSON), 200);
    // Panel ve telefon menüsü /api/me'deki işarete bakar
    const meCem = (await t.app.inject({ method: 'GET', url: '/api/me', headers: { authorization: `Bearer ${tokens.Cem}` } })).json() as { schools: { id: string; boardManager: boolean }[] };
    expect(meCem.schools.find((x) => x.id === schoolId)?.boardManager).toBe(true);
    // Sürüm hapı için kanalın son sürümü listede (testte ağa çıkılmaz; bilinmiyorsa null)
    const list = (await as('Cem', 'GET', path('boards'), LESSON)).json() as { latestVersion: string | null }[];
    expect(list.every((x) => 'latestVersion' in x)).toBe(true);
    // 1. derste (sonraki sınamalar 2. derste açılır)
    const FIRST = '2026-12-02T08:45:00+03:00';
    expectStatus(await as('Cem', 'POST', path(`boards/${boardId}/unlock`), FIRST, { code: true }), 200);
    expectStatus(await as('Cem', 'POST', path(`boards/${boardId}/lock`), FIRST), 200);
    expect((await as('Cem', 'GET', path('boards/report'), LESSON)).statusCode).toBe(200);
    expectStatus(await patch('Cem', { settings: { boardUsb: 'always', boardVolumeMax: 60 } }), 200);
    // Okulun diğer ayarları, pano görünümü ve sorumlu listesi idarede kalır
    expect((await patch('Cem', { settings: { theme: 'light' } })).statusCode).toBe(403);
    expect((await patch('Cem', { settings: { boardStyle: 'vivid' } })).statusCode).toBe(403);
    expect((await patch('Cem', { settings: { boardFaultContacts: [cem] } })).statusCode).toBe(403);
    expect((await patch('Cem', { name: 'Başka Okul' })).statusCode).toBe(403);
    // Ayşe sorumlu değil: tahta ayarını değiştiremez
    expect((await patch('Ayşe', { settings: { boardUsb: 'off' } })).statusCode).toBe(403);
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardFaultContacts: [], boardUsb: 'locked', boardVolumeMax: 100 } }), 200);
    expect((await as('Cem', 'GET', path('boards/events'), LESSON)).statusCode).toBe(403);
  });

  it('tahtadan telefona dosya: yalnızca açan öğretmene gider; kilitliyken gönderilemez', async () => {
    const send = (name: string) => {
      const m = multipartBody('file', name, Buffer.from('%PDF-ders-notu'), 'application/pdf');
      return t.app.inject({ method: 'POST', url: '/api/board/outbox', headers: { ...m.headers, authorization: `Bearer ${boardToken}`, 'x-test-now': LESSON }, payload: m.payload });
    };
    expect((await send('Ders notu.pdf')).statusCode).toBe(409);
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true }), 200);
    expectStatus(await send('Ders notu.pdf'), 200);
    expect((await send('zararli.sh')).statusCode).toBe(400);
    const mine = (await as('Ayşe', 'GET', path('boards/outbox'), LESSON)).json();
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ name: 'Ders notu.pdf', size: 14 });
    const got = await as('Ayşe', 'GET', path(`boards/outbox/${mine[0].id}`), LESSON);
    expect(got.statusCode).toBe(200);
    expect(got.body).toBe('%PDF-ders-notu');
    expect((await as('Burak', 'GET', path('boards/outbox'), LESSON)).json()).toHaveLength(0);
    expect((await as('Burak', 'GET', path(`boards/outbox/${mine[0].id}`), LESSON)).statusCode).toBe(404);
    // Silme: başkası silemez; sahibi tek tek ya da hepsini siler
    expect((await as('Burak', 'DELETE', path(`boards/outbox/${mine[0].id}`), LESSON)).statusCode).toBe(404);
    expectStatus(await as('Ayşe', 'DELETE', path(`boards/outbox/${mine[0].id}`), LESSON), 204);
    expect((await as('Ayşe', 'GET', path('boards/outbox'), LESSON)).json()).toHaveLength(mine.length - 1);
    expectStatus(await as('Ayşe', 'DELETE', path('boards/outbox/all'), LESSON), 204);
    expect((await as('Ayşe', 'GET', path('boards/outbox'), LESSON)).json()).toHaveLength(0);
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/lock`), LESSON), 200);
  });

  it('sesli anons: idare kaydı gönderir, tahta indirir; öğretmen gönderemez', async () => {
    const m = multipartBody('file', 'anons.m4a', Buffer.from('ses-verisi'), 'audio/mp4');
    const sendAs = (token: string) => t.app.inject({ method: 'POST', url: path('boards/voice'), headers: { ...m.headers, authorization: `Bearer ${token}` }, payload: m.payload });
    expect((await sendAs(tokens.Ayşe!)).statusCode).toBe(403);
    const res = await sendAs(tokens.owner!);
    expectStatus(res, 200);
    expect(res.json().count).toBeGreaterThanOrEqual(1);
  });

  it('sınav sayacı: dersin öğretmeni başlatır; başkası bitiremez; planda görünür, süre ayarlanır, biter', async () => {
    expectStatus(await owner.post(path('exam-schedule'), { date: '2026-12-02', periodNo: 2, classGroupId: classId, subject: 'Matematik', kind: 'written' }), 201);
    const opts = (await as('Ayşe', 'GET', path(`boards/${boardId}/exam`), LESSON)).json();
    expect(opts).toMatchObject({ exam: null, lessonEnd: '10:10', options: ['Matematik · Yazılı'] });
    // Dersi olmayan öğretmen (karekodla açmadan) başlatamaz
    expectStatus(await as('Cem', 'POST', path(`boards/${boardId}/exam`), LESSON, { minutes: 20 }), 403);
    const r = await as('Ayşe', 'POST', path(`boards/${boardId}/exam`), LESSON, { toBell: true, title: 'Matematik · Yazılı' });
    expectStatus(r, 200);
    expect(r.json().exam).toMatchObject({ title: 'Matematik · Yazılı', until: new Date('2026-12-02T10:10:00+03:00').toISOString(), by: 'Ayşe Yılmaz' });
    const plan = await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': LESSON } });
    expect(plan.json().exam).toMatchObject({ title: 'Matematik · Yazılı' });
    // Teneffüse taşsa da sürer (10:15'te süre doldu ama 15 dakika "Süre doldu" görünür)
    expect((await as('Ayşe', 'GET', path(`boards/${boardId}/exam`), BREAK)).json().exam).not.toBeNull();
    expectStatus(await as('Cem', 'POST', path(`boards/${boardId}/exam/stop`), LESSON), 403);
    const adj = await as('Ayşe', 'POST', path(`boards/${boardId}/exam/adjust`), LESSON, { deltaMin: 5 });
    expect(adj.json().exam.until).toBe(new Date('2026-12-02T10:15:00+03:00').toISOString());
    // Nöbetçi bitirir
    expectStatus(await as('Burak', 'POST', path(`boards/${boardId}/exam/stop`), LESSON), 200);
    expect((await as('Ayşe', 'GET', path(`boards/${boardId}/exam`), LESSON)).json().exam).toBeNull();
    const ev = (await owner.get(path('boards/events'))).json() as { action: string }[];
    expect(ev.map((e) => e.action)).toEqual(expect.arrayContaining(['exam-start', 'exam-stop']));
  });

  it('kilit ekranında panodaki duyurular ve acil durum; idareden anons (tam ekran yalnızca idare)', async () => {
    const plan = () => t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': LESSON } }).then((r) => r.json());
    expectStatus(await owner.post(path('announcements'), { kind: 'text', title: 'Veli toplantısı Cuma', body: 'Konferans salonunda.' }), 201);
    expect((await plan()).announcements).toEqual([{ title: 'Veli toplantısı Cuma', body: 'Konferans salonunda.', imageUrl: null }]);
    expect((await plan()).emergency).toBeNull();
    expectStatus(await owner.post(path('emergency'), { type: 'earthquake', sound: false }), 200);
    expect((await plan()).emergency).toMatchObject({ title: 'DEPREM' });
    expectStatus(await owner.del(path('emergency')), 200);
    expectStatus(await as('Ayşe', 'POST', path('boards/notice'), LESSON, { text: 'Toplantı var' }), 403);
    const n = await owner.post(path('boards/notice'), { text: '6. ders erken bitecek', full: true });
    expectStatus(n, 200);
    expect(n.json()).toMatchObject({ ok: true, count: 1 });
  });

  it('dosya gönderme: dersin öğretmeni gönderir, türü denetlenir; tahta indirir, indirince sunucudan silinir', async () => {
    const send = (who: string, name: string, data = Buffer.from('%PDF-1.4 deneme')) => {
      const m = multipartBody('file', name, data, 'application/octet-stream');
      return t.app.inject({ method: 'POST', url: path(`boards/${boardId}/files`), headers: { ...m.headers, authorization: `Bearer ${tokens[who]}`, 'x-test-now': LESSON }, payload: m.payload });
    };
    expectStatus(await send('Cem', 'odev.pdf'), 403);
    expect((await send('Ayşe', 'virus.sh')).json().message).toMatch(/türü gönderilemez/);
    expect((await send('Ayşe', '../../etc/x.desktop')).statusCode).toBe(400);
    // Adı değiştirilmiş program: uzantı izinli olsa da içerik uyuşmaz
    expect((await send('Ayşe', 'odev.pdf', Buffer.from('MZ program'))).json().message).toMatch(/içeriği adındaki türle uyuşmuyor/);
    const ok = await send('Ayşe', 'Üçgenler çalışma.pdf');
    expectStatus(ok, 200);
    expect(ok.json()).toMatchObject({ ok: true, name: 'Üçgenler çalışma.pdf', count: 1 });
    const board = (url: string, method: 'GET' | 'POST' = 'GET') => t.app.inject({ method, url, headers: { authorization: `Bearer ${boardToken}` } });
    const list = (await board('/api/board/files')).json();
    expect(list).toMatchObject([{ name: 'Üçgenler çalışma.pdf', by: 'Ayşe Yılmaz' }]);
    // Gönderenin tahtaya özgü izi (açılıştaki "who" ile aynı biçim); kimlik bilgisi tahtaya gitmez
    expect(list[0].who).toMatch(/^[0-9a-f]{16}$/);
    expect(list[0].userId).toBeUndefined();
    const file = await board(`/api/board/files/${list[0].id}`);
    expect(file.body).toBe('%PDF-1.4 deneme');
    expectStatus(await board(`/api/board/files/${list[0].id}/received`, 'POST'), 204);
    expect((await board('/api/board/files')).json()).toEqual([]);
    expectStatus(await board(`/api/board/files/${list[0].id}`), 404);
    // İdare bütün okula; "Şimdi güncelle"
    const m = multipartBody('file', 'tören.jpg', Buffer.from([0xff, 0xd8, 0xff, 0x00]), 'image/jpeg');
    const all = await t.app.inject({ method: 'POST', url: path('boards/files'), headers: { ...m.headers, authorization: `Bearer ${tokens.owner}` }, payload: m.payload });
    expect(all.json()).toMatchObject({ ok: true, count: 1 });
    // Toplu gönderim taslağı: önce yüklenir, tahtaya gitmez; "Gönder" ile gider, ikinci kez gönderilmez
    const d = multipartBody('file', 'tatbikat.pdf', Buffer.from('%PDF-1.4'), 'application/pdf');
    const draft = await t.app.inject({ method: 'POST', url: `${path('boards/files')}?draft=1`, headers: { ...d.headers, authorization: `Bearer ${tokens.owner}` }, payload: d.payload });
    expect(draft.json()).toMatchObject({ ok: true, count: 0 });
    const draftId = draft.json().id as string;
    const pending = async () => (await t.app.inject({ method: 'GET', url: '/api/board/files', headers: { authorization: `Bearer ${boardToken}` } })).json().map((f: { name: string }) => f.name);
    expect(await pending()).not.toContain('tatbikat.pdf');
    expect((await owner.post(path('boards/files/send'), { ids: [draftId], floor: null })).json()).toMatchObject({ ok: true, files: 1, count: 1 });
    expect(await pending()).toContain('tatbikat.pdf');
    expectStatus(await owner.post(path('boards/files/send'), { ids: [draftId], floor: null }), 400);
    expectStatus(await as('Ayşe', 'POST', path('boards/files/send'), LESSON, { ids: [draftId] }), 403);
    expect((await owner.post(path('boards/update'), {})).json()).toMatchObject({ ok: true, count: 1 });
    expectStatus(await as('Ayşe', 'POST', path('boards/update'), LESSON, {}), 403);
    // Son sürüm bilinirse güncel tahtaya istek gitmez; tek tahtada ad ve sürüm döner
    const rel = 'https://github.com/Ertan88/antigravity-web-design-skills/releases/download';
    for (const u of [`${rel}/okul-pano-tahta/tahta.json`, `${rel}/okul-pano-tahta-beta/tahta.json`]) latestCache.set(u, { version: '0.30.1', at: Date.now() });
    try {
      expectStatus(await t.app.inject({ method: 'POST', url: '/api/board/status', headers: { authorization: `Bearer ${boardToken}` }, payload: { version: '0.30.1', locked: true } }), 200);
      const one = (await owner.post(path('boards/update'), { boardId })).json();
      expect(one).toMatchObject({ ok: true, count: 1, upToDate: 1, sent: 0, offline: 0, version: '0.30.1' });
      expect(typeof one.name).toBe('string');
      expect((await owner.post(path('boards/update'), {})).json()).toMatchObject({ count: 1, upToDate: 1, sent: 0 });
      // Eski sürüm: bağlı değilse çevrimdışı sayılır, "güncel" denmez
      expectStatus(await t.app.inject({ method: 'POST', url: '/api/board/status', headers: { authorization: `Bearer ${boardToken}` }, payload: { version: '0.29.0', locked: true } }), 200);
      expect((await owner.post(path('boards/update'), { boardId })).json()).toMatchObject({ upToDate: 0, sent: 0, offline: 1 });
    } finally {
      latestCache.clear();
    }
    expectStatus(await owner.post(path('boards/update'), { boardId: '00000000-0000-4000-8000-000000000000' }), 404);
  });

  it('kayıtlar yalnızca idarede; tahta internetsiz açılışı bildirir', async () => {
    expectStatus(await as('Ayşe', 'GET', path('boards/events'), LESSON), 403);
    const st = await t.app.inject({
      method: 'POST',
      url: '/api/board/status',
      headers: { authorization: `Bearer ${boardToken}` },
      payload: { version: '0.1.0', os: 'Pardus ETAP 23', health: { diskFreeGb: 120 }, events: [{ action: 'offline-unlock', at: LESSON, note: 'ders kodu' }] },
    });
    expectStatus(st, 200);
    const ev = (await owner.get(path('boards/events'))).json() as { action: string; via: string | null; userName: string | null }[];
    expect(ev.some((e) => e.action === 'offline-unlock')).toBe(true);
    expect(ev.filter((e) => e.action === 'unlock').map((e) => `${e.via}|${e.userName}`)).toContain('lesson|Ayşe Yılmaz');
    expect((await owner.get(path('boards'))).json()[0]).toMatchObject({ agentVersion: '0.1.0', health: { diskFreeGb: 120, os: 'Pardus ETAP 23' } });
    // Eski sürüm internetsiz kodla açıldı, internet gelince "açığım" diyor: kendi saatiyle kilitlenir, "kilitlenmedi" denmez
    const problems = async () => {
      const inbox = (await owner.get(path('inbox'))).json();
      const list = Array.isArray(inbox) ? inbox : (inbox.items ?? inbox.notifications ?? []);
      return list.filter((n: { kind: string; body?: string }) => n.kind === 'board-problem' && n.body?.includes('kilitlenmedi')).length;
    };
    const before = await problems();
    const offline = await t.app.inject({
      method: 'POST',
      url: '/api/board/status',
      headers: { authorization: `Bearer ${boardToken}` },
      payload: { version: '0.28.1', locked: false, health: { uiAlive: true }, events: [{ action: 'offline-unlock', at: new Date().toISOString(), note: 'ders kodu' }] },
    });
    expectStatus(offline, 200);
    expect(await problems()).toBe(before);
  });

  it('atölye: kullanan sınıfların atölye dersi tahtada görünür; meslek öğretmeni düzenler, kültür öğretmeni düzenleyemez', async () => {
    const p = await t.app.inject({ method: 'POST', url: '/api/board/pairings' });
    const { id, code, pollSecret } = p.json();
    const pair = await owner.post(path('boards/pair'), { code, name: 'Elektrik Atölyesi', kind: 'workshop', roomClassIds: [classId], roomSubjects: ['Fizik'], floor: 'Bahçe' });
    expectStatus(pair, 201);
    expect(pair.json()).toMatchObject({ kind: 'workshop', classGroupId: null, roomClassIds: [classId] });
    // Yer adı okulda tek (büyük-küçük harf ayrımı yok)
    const first = (await owner.get(path('boards'))).json().find((x: { id: string }) => x.id !== pair.json().id);
    expectStatus(await owner.put(path(`boards/${first.id}`), { name: first.name, placeName: 'Elk-01' }), 200);
    const dup = await owner.put(path(`boards/${pair.json().id}`), { name: 'Elektrik Atölyesi', placeName: 'ELK-01' });
    expectStatus(dup, 400);
    expect(dup.json().message).toContain('başka bir tahtada');
    expectStatus(await owner.put(path(`boards/${first.id}`), { name: first.name, placeName: null }), 200);
    const got = (await t.app.inject({ method: 'GET', url: `/api/board/pairings/${id}`, headers: { 'x-poll-secret': pollSecret } })).json();
    const plan = (await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${got.token}`, 'x-test-now': LESSON } })).json();
    // 10-A'nın Fizik dersi 3. ve 4. saatte; 2. saatteki Matematik atölye dersi sayılmaz
    expect(plan.lessons.map((l: { no: number; subject: string; className?: string }) => `${l.no}|${l.className}|${l.subject}`)).toEqual(['3|10-A|Fizik', '4|10-A|Fizik']);
    expect(plan.board).toMatchObject({ kind: 'workshop' });
    // Sınıfa çağrı: sınıf o saatte atölyede dersteyse çağrı atölyenin tahtasına, değilse kendi dersliğine gider
    const online = vi.spyOn(boardHub, 'isOnline');
    try {
      const call = (at: string) => as('owner', 'POST', path('boards/calls'), at, { kind: 'note', classGroupId: classId, note: 'Deneme' });
      expectStatus(await call('2026-12-02T10:45:00+03:00'), 201);
      expect(online).toHaveBeenLastCalledWith(pair.json().id);
      expectStatus(await call(LESSON), 201);
      expect(online).not.toHaveBeenLastCalledWith(pair.json().id);
    } finally {
      online.mockRestore();
    }
    // Parmak iziyle açma: ders atölyede işleniyorsa sınıfın dersliği değil atölyenin tahtası bulunur
    expect((await as('Cem', 'GET', path('boards/my-lesson'), '2026-12-02T10:45:00+03:00')).json().board).toMatchObject({ id: pair.json().id, kind: 'workshop', periodNo: 3 });
    // Kat listesi nöbet yerlerinden; bina dışı işaretlenince çıkmaz
    expect((await owner.get(path('boards/options'))).json()).toMatchObject({ floors: ['Bahçe'], canEditRoom: true });
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardOutdoorAreas: ['Bahçe'] } }), 200);
    expect((await owner.get(path('boards/options'))).json()).toMatchObject({ areas: ['Bahçe'], floors: [] });
    const room = (who: string) => t.app.inject({ method: 'PUT', url: path(`boards/${pair.json().id}/room`), headers: { authorization: `Bearer ${tokens[who]}` }, payload: { roomClassIds: [classId], roomSubjects: [] } });
    expectStatus(await room('Cem'), 403);
    const br = (await owner.post(path('teacher-branches'), { name: 'Elektrik-Elektronik Teknolojisi' })).json();
    expectStatus(await owner.put(path(`teachers/${T.Cem}`), { fullName: 'Cem Kaya', branchId: br.id }), 200);
    expectStatus(await room('Cem'), 200);
    // Uzaktan kaldırma ve kaldırma kodu yalnızca idare
    expectStatus(await as('Cem', 'POST', path(`boards/${pair.json().id}/remove`), LESSON, {}), 403);
    expect((await owner.post(path(`boards/${pair.json().id}/remove-code`), {})).json().code).toMatch(/^\d{6}$/);
    expectStatus(await owner.post(path(`boards/${pair.json().id}/remove`), {}), 200);
    const plan2 = (await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${got.token}` } })).json();
    expect(plan2.remove).toBe(true);
    expectStatus(await t.app.inject({ method: 'POST', url: '/api/board/removed', headers: { authorization: `Bearer ${got.token}` } }), 204);
    expect((await owner.get(path('boards'))).json().some((b: { id: string }) => b.id === pair.json().id)).toBe(false);
  });

  it('kurulum anahtarı: tahta kendiliğinden bağlanır, idare okutunca kurulum formu açılır; iptal edilen anahtar çalışmaz', async () => {
    const k = await owner.post(path('boards/enroll-keys'), {});
    expectStatus(k, 201);
    const key = k.json().key as string;
    expect(key).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const e = await t.app.inject({ method: 'POST', url: '/api/board/enroll', payload: { key: key.toLowerCase(), hostname: 'pardus-etap-0412' } });
    expectStatus(e, 201);
    const { token, secret, boardId: newId } = e.json();
    const list = (await owner.get(path('boards'))).json() as { id: string; needsSetup: boolean; name: string }[];
    expect(list.find((b) => b.id === newId)).toMatchObject({ needsSetup: true, name: 'Adı verilmedi (pardus-etap-0412)' });
    const exp = Math.floor(Date.parse(LESSON) / 1000) + 30;
    const text = `https://okul.example/tahta#${newId}.kurulum01.${exp}.${signQr(secret, newId, 'kurulum01', exp)}`;
    expect((await as('owner', 'POST', path('boards/scan'), LESSON, { text })).json()).toMatchObject({ setup: true, boardId: newId });
    expectStatus(await owner.put(path(`boards/${newId}`), { name: '10-A tahtası', kind: 'class', classGroupId: classId, floor: '1. Kat' }), 200);
    expect((await owner.get(path('boards'))).json().find((b: { id: string }) => b.id === newId)).toMatchObject({ needsSetup: false, kind: 'class' });
    expectStatus(await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${token}` } }), 200);
    expectStatus(await owner.del(path(`boards/enroll-keys/${k.json().id}`)), 204);
    expectStatus(await t.app.inject({ method: 'POST', url: '/api/board/enroll', payload: { key } }), 401);
  });

  it('duyuru yalnızca panoya seçilirse tahtada çıkmaz', async () => {
    expectStatus(await owner.post(path('announcements'), { kind: 'text', title: 'Yalnızca panoda', showOnBoards: false }), 201);
    expectStatus(await owner.post(path('announcements'), { kind: 'text', title: 'Hiçbir yerde', showOnBoards: false, showOnScreens: false }), 400);
    const plan = (await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}` } })).json();
    expect(plan.announcements.map((a: { title: string }) => a.title)).not.toContain('Yalnızca panoda');
    expect(plan.school).toMatchObject({ name: expect.any(String), logoUrl: null });
  });

  it('parmak iziyle açma: yalnızca o saatte dersi olan öğretmen; okul kapatırsa açılmaz; son açan kartta görünür', async () => {
    expect((await as('Ayşe', 'GET', path('boards/my-lesson'), LESSON)).json().board).toMatchObject({ id: boardId, periodNo: 2, open: false });
    expect((await as('Burak', 'GET', path('boards/my-lesson'), LESSON)).json().board).toBeNull();
    expect((await as('Ayşe', 'GET', path('boards/my-lesson'), BREAK)).json().board).toBeNull();
    expect((await as('Burak', 'POST', path(`boards/${boardId}/unlock`), LESSON, { bio: true })).json()).toMatchObject({ ok: false, reason: expect.stringMatching(/Parmak iziyle/) });
    expect((await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), LESSON, { bio: true })).json()).toMatchObject({ ok: true, as: 'lesson' });
    const card = (await owner.get(path('boards'))).json().find((b: { id: string }) => b.id === boardId);
    expect(card.lastOpen).toMatchObject({ by: 'Ayşe Yılmaz', how: 'bio' });
    const ev = (await owner.get(path('boards/events'))).json() as { action: string; note: string | null }[];
    expect(ev.some((e) => e.action === 'unlock' && e.note === 'parmak izi')).toBe(true);
    // Öğretmen son açanı görmez
    expect((await as('Ayşe', 'GET', path('boards'), LESSON)).json().find((b: { id: string }) => b.id === boardId).lastOpen ?? null).toBeNull();
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/lock`), LESSON), 200);
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardBioUnlock: false } }), 200);
    expect((await as('Ayşe', 'GET', path('boards/my-lesson'), LESSON)).json().board).toBeNull();
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), LESSON, { bio: true }), 403);
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardBioUnlock: true } }), 200);
  });

  it('web sürümünde Face ID: cihaz tanıtılır, imza sunucuda doğrulanır; tanıtılmamış ya da sahte imza açmaz', async () => {
    const origin = 'http://localhost:5173';
    const key = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = key.publicKey.export({ format: 'jwk' }) as { x: string; y: string };
    const credId = randomBytes(16);
    const rpHash = createHash('sha256').update('localhost').digest();
    const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');
    const client = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
    const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
      t.app.inject({ method, url, headers: { authorization: `Bearer ${tokens.Ayşe}`, origin, 'x-test-now': LESSON }, ...(payload ? { payload } : {}) });
    // Kayıt: yazılımsal doğrulayıcı (none biçimi, kullanıcı doğrulandı)
    const reg = (await call('POST', '/api/me/passkeys/options')).json();
    expect(reg.rp.id).toBe('localhost');
    const cose = new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]);
    const counter = (n: number) => Buffer.from([0, 0, 0, n]);
    const authData = Buffer.concat([rpHash, Buffer.from([0x45]), counter(0), Buffer.alloc(16), Buffer.from([0, credId.length]), credId, Buffer.from(isoCBOR.encode(cose))]);
    const attestation = isoCBOR.encode(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', new Uint8Array(authData)]]) as never);
    const regRes = { id: b64(credId), rawId: b64(credId), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(client('webauthn.create', reg.challenge)), attestationObject: b64(attestation), transports: ['internal'] } };
    expectStatus(await call('POST', '/api/me/passkeys', { response: regRes }), 201);
    expect((await call('GET', '/api/me/passkeys')).json()).toHaveLength(1);
    // Aynı meydan okuma ikinci kez kullanılamaz
    expectStatus(await call('POST', '/api/me/passkeys', { response: regRes }), 400);
    const assertion = async (n: number, tamper = false) => {
      const opts = (await call('POST', path(`boards/${boardId}/unlock/passkey-options`))).json();
      expect(opts.allowCredentials[0].id).toBe(b64(credId));
      const ad = Buffer.concat([rpHash, Buffer.from([0x05]), counter(n)]);
      const cd = client('webauthn.get', opts.challenge);
      const sig = sign('sha256', Buffer.concat([ad, createHash('sha256').update(cd).digest()]), key.privateKey);
      if (tamper) sig[sig.length - 1] = sig.at(-1)! ^ 1;
      return { id: b64(credId), rawId: b64(credId), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(cd), authenticatorData: b64(ad), signature: b64(sig) } };
    };
    expectStatus(await call('POST', path(`boards/${boardId}/unlock`), { passkey: await assertion(1, true) }), 400);
    const ok = await call('POST', path(`boards/${boardId}/unlock`), { passkey: await assertion(2) });
    expect(ok.json()).toMatchObject({ ok: true, as: 'lesson' });
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/lock`), LESSON), 200);
    // Başka öğretmenin tanıtılmış cihazı yok
    expectStatus(await as('Burak', 'POST', path(`boards/${boardId}/unlock/passkey-options`), LESSON), 400);
    // Cihaz kaldırılınca açılmaz
    const id = (await call('GET', '/api/me/passkeys')).json()[0].id;
    expectStatus(await call('DELETE', `/api/me/passkeys/${id}`), 204);
    expectStatus(await call('POST', path(`boards/${boardId}/unlock/passkey-options`)), 400);
  });

  it('bağlantı gönderme: yalnızca http ve https; kilitli ya da internetsiz tahtaya gitmez; açık tahtaya gider', async () => {
    expect(boardLink('eba.gov.tr')).toBe('https://eba.gov.tr/');
    expect(boardLink('http://ornek.edu.tr/ders?id=3')).toBe('http://ornek.edu.tr/ders?id=3');
    expect(boardLink('ornek.edu.tr:8080/a')).toBe('https://ornek.edu.tr:8080/a');
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'ftp://ornek.com', 'https://kullanici:sifre@ornek.com', 'localhost', 'smb://x.y']) expect(boardLink(bad)).toBeNull();
    const send = (who: string, url: string) => as(who, 'POST', path(`boards/${boardId}/link`), LESSON, { url });
    expectStatus(await send('Cem', 'eba.gov.tr'), 403);
    expectStatus(await send('Ayşe', 'javascript:alert(1)'), 400);
    expect((await send('Ayşe', 'eba.gov.tr')).statusCode).toBe(409);
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true }), 200);
    expect((await send('Ayşe', 'eba.gov.tr')).json().message).toMatch(/internete bağlı değil/);
    const online = vi.spyOn(boardHub, 'isOnline').mockReturnValue(true);
    const sent = vi.spyOn(boardHub, 'send');
    try {
      expect((await send('Ayşe', 'eba.gov.tr')).json()).toMatchObject({ ok: true, url: 'https://eba.gov.tr/' });
      expect(sent).toHaveBeenCalledWith(boardId, expect.objectContaining({ type: 'link', url: 'https://eba.gov.tr/', by: 'Ayşe Yılmaz' }));
    } finally {
      online.mockRestore();
      sent.mockRestore();
    }
    const ev = (await owner.get(path('boards/events'))).json() as { action: string; note: string | null }[];
    expect(ev.find((e) => e.action === 'link')).toMatchObject({ note: 'eba.gov.tr' });
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/lock`), LESSON), 200);
  });

  it('kilit ekranı arka planı: tema ya da okulun kendi görseli; başka okulun görseli kullanılmaz', async () => {
    const plan = async () => (await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}` } })).json().lockBg;
    expect(await plan()).toEqual({ theme: 'teal', imageUrl: null, dim: 3 });
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardLockTheme: 'purple' } }), 200);
    expect(await plan()).toMatchObject({ theme: 'purple', imageUrl: null });
    const other = `/uploads/00000000-0000-4000-8000-000000000000/11111111-1111-4111-8111-111111111111.jpg`;
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardLockTheme: 'image', boardLockImageUrl: other, boardLockDim: 2 } }), 200);
    expect(await plan()).toMatchObject({ theme: 'teal', imageUrl: null });
    const own = `/uploads/${schoolId}/11111111-1111-4111-8111-111111111111.jpg`;
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardLockImageUrl: own } }), 200);
    expect(await plan()).toEqual({ theme: 'image', imageUrl: own, dim: 2 });
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardLockTheme: 'teal', boardLockImageUrl: null, boardLockDim: 3 } }), 200);
  });

  it('kilit ekranında pano bilgileri: kayan yazı, yalnızca sınıfın 7 günlük sınavları, nöbet yerleri; okul ve tahta kapatabilir', async () => {
    const now = '2026-12-09T10:44:00+03:00';
    const pano = async () => (await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}`, 'x-test-now': now } })).json().pano;
    const other = (await owner.post(path('classes'), { name: '10-Z' })).json().id;
    const ticker = (await owner.post(path('ticker'), { text: '  Voleybol takımı il birincisi  ' })).json().id;
    const ex = [
      await owner.post(path('exam-schedule'), { date: '2026-12-10', periodNo: 2, classGroupId: classId, subject: 'Fizik', kind: 'written' }),
      await owner.post(path('exam-schedule'), { date: '2026-12-10', periodNo: 3, classGroupId: other, subject: 'Kimya', kind: 'written' }),
      await owner.post(path('exam-schedule'), { date: '2026-12-20', periodNo: 1, classGroupId: classId, subject: 'Tarih', kind: 'written' }),
    ].map((r) => r.json().id);
    const p = await pano();
    expect(p).toMatchObject({ announcements: true, ticker: ['Voleybol takımı il birincisi'] });
    expect(p.exams).toEqual([{ date: '2026-12-10', periodNo: 2, subject: 'Fizik', kind: 'written' }]);
    expect(Array.isArray(p.duty)).toBe(true);
    // Parça kapatılınca null, okul kapatınca bütün alan null (kilit ekranı eski hâlinde)
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardPano: { on: true, announcements: true, ticker: false, duty: true, exams: false } } }), 200);
    expect(await pano()).toMatchObject({ ticker: null, exams: null });
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardPano: { on: false, announcements: true, ticker: true, duty: true, exams: true } } }), 200);
    expect(await pano()).toBeNull();
    expectStatus(await owner.patch(`/api/schools/${schoolId}`, { settings: { boardPano: { on: true, announcements: true, ticker: true, duty: true, exams: true } } }), 200);
    const cur = (await owner.get(path('boards'))).json()[0];
    expectStatus(await owner.put(path(`boards/${boardId}`), { name: cur.name, panoOff: true }), 200);
    expect(await pano()).toBeNull();
    expect((await owner.get(path("boards"))).json().find((x: { id: string }) => x.id === boardId).panoOff).toBe(true);
    expectStatus(await owner.put(path(`boards/${boardId}`), { name: cur.name, panoOff: false }), 200);
    await owner.del(path(`ticker/${ticker}`));
    for (const id of ex) await owner.del(path(`exam-schedule/${id}`));
  });

  it('kilit ekranı duyurusunda görsel yalnızca okulun kendi yüklediğiyse gider', async () => {
    const anns = async () => (await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}` } })).json().announcements;
    const own = `/uploads/${schoolId}/22222222-2222-4222-8222-222222222222.jpg`;
    const foreign = `/uploads/00000000-0000-4000-8000-000000000000/22222222-2222-4222-8222-222222222222.jpg`;
    const mk = async (title: string, imageUrl: string) => (await owner.post(path('announcements'), { kind: 'image', title, imageUrl, showOnBoards: true })).json();
    const a = await mk('Görselli tahta duyurusu', own);
    const b = await mk('Yabancı görselli duyuru', foreign);
    const list = await anns();
    expect(list.find((x: { title: string }) => x.title === 'Görselli tahta duyurusu')?.imageUrl).toBe(own);
    expect(list.find((x: { title: string }) => x.title === 'Yabancı görselli duyuru')?.imageUrl ?? null).toBeNull();
    for (const x of [a, b]) if (x.id) await owner.del(path(`announcements/${x.id}`));
  });

  it('eski sürümdeki kilitli ve bağlı tahtaya güncelleme hatırlatması gider; açık, güncel ya da kurulumu yeni olmamış tahtaya gitmez', async () => {
    const { db } = t.app.deps;
    const got: string[] = [];
    const off = boardHub.subscribe(boardId, (m) => got.push(m.type));
    try {
      const latest = async () => '0.19.0';
      const now = new Date(BREAK);
      await db.update(boards).set({ agentVersion: '0.12.4', unlockedUntil: null, exam: null, health: {} }).where(eq(boards.id, boardId));
      expect(await runBoardUpdateNudge(t.app.deps, now, latest)).toBe(1);
      expect(got.filter((x) => x === 'update')).toHaveLength(1);
      // Birkaç dakika dolmadan yeniden gönderilmez
      expect(await runBoardUpdateNudge(t.app.deps, new Date(now.getTime() + 60_000), latest)).toBe(0);
      // Kurulum olmadıysa yarım saat beklenir
      const later = new Date(now.getTime() + NUDGE_EVERY_MS + 1000);
      await db.update(boards).set({ health: { update: { state: 'failed', at: later.toISOString() } } }).where(eq(boards.id, boardId));
      expect(await runBoardUpdateNudge(t.app.deps, later, latest)).toBe(0);
      // Açık tahta
      await db.update(boards).set({ health: {}, unlockedUntil: new Date(later.getTime() + 600_000) }).where(eq(boards.id, boardId));
      expect(await runBoardUpdateNudge(t.app.deps, later, latest)).toBe(0);
      // Güncel tahta
      await db.update(boards).set({ unlockedUntil: null, agentVersion: '0.19.0' }).where(eq(boards.id, boardId));
      expect(await runBoardUpdateNudge(t.app.deps, later, latest)).toBe(0);
      // Son sürüm bilinmiyorsa
      await db.update(boards).set({ agentVersion: '0.12.4' }).where(eq(boards.id, boardId));
      expect(await runBoardUpdateNudge(t.app.deps, later, async () => null)).toBe(0);
      expect(await runBoardUpdateNudge(t.app.deps, later, latest)).toBe(1);
      // 0.20.0 ve sonrası açık tahtada da uygun anı kendisi seçer: hatırlatma gider
      const later2 = new Date(later.getTime() + NUDGE_EVERY_MS + 1000);
      await db.update(boards).set({ agentVersion: '0.20.0', unlockedUntil: new Date(later2.getTime() + 600_000) }).where(eq(boards.id, boardId));
      expect(await runBoardUpdateNudge(t.app.deps, later2, async () => '0.21.0')).toBe(1);
      await db.update(boards).set({ agentVersion: '0.12.4', unlockedUntil: null }).where(eq(boards.id, boardId));
    } finally {
      off();
    }
  });

  it('eski sürümdeki kilitli tahtaya derste kısa süreli zilsiz plan verilir; dersin ilk 5 dakikasında ve yeni sürümde verilmez', async () => {
    const { db } = t.app.deps;
    const got: string[] = [];
    const off = boardHub.subscribe(boardId, (m) => got.push(m.type));
    const plan = async () => (await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}` } })).json();
    try {
      const latest = async () => '0.19.0';
      await db.update(boards).set({ agentVersion: '0.12.4', unlockedUntil: null, exam: null, health: {} }).where(eq(boards.id, boardId));
      // 2. ders 09.30'da başlar: ilk 5 dakika atlanır
      expect(await runBoardUpdateNudge(t.app.deps, new Date('2026-12-03T09:33:00+03:00'), latest)).toBe(0);
      const lesson = new Date('2026-12-03T09:45:00+03:00');
      expect(await runBoardUpdateNudge(t.app.deps, lesson, latest)).toBe(1);
      expect(got).toContain('plan');
      expect(got).not.toContain('update');
      expect(emptyPlanFor({ id: boardId, agentVersion: '0.12.4' })).toBe(true);
      const p = await plan();
      expect(p.periods).toEqual([]);
      expect(p.lessons).toEqual([]);
      expect(p.cleanSessions).toBe(false);
      expect(p.update).toBeTruthy();
      // Yeni sürümdeki tahtaya zilsiz plan verilmez; süre dolunca gerçek plan döner
      expect(emptyPlanFor({ id: boardId, agentVersion: '0.19.0' })).toBe(false);
      expect(emptyPlanFor({ id: boardId, agentVersion: '0.12.4' }, Date.now() + EMPTY_PLAN_MS + 1)).toBe(false);
      expect((await plan()).periods).toHaveLength(4);
    } finally {
      off();
      await db.update(boards).set({ agentVersion: '0.12.4' }).where(eq(boards.id, boardId));
    }
  });

  it('bağlantısı olmayan tahtada karekodla açılış panelde "internetsiz kodla" görünür', async () => {
    const res = (await as('Ayşe', 'POST', path(`boards/${boardId}/unlock`), LESSON, { code: true })).json();
    expect(res).toMatchObject({ ok: true, online: false });
    expect(res.offlineCode).toBeTruthy();
    const card = (await owner.get(path('boards'))).json().find((b: { id: string }) => b.id === boardId);
    expect(card.lastOpen).toMatchObject({ by: 'Ayşe Yılmaz', how: 'code' });
    expectStatus(await as('Ayşe', 'POST', path(`boards/${boardId}/lock`), LESSON), 200);
  });

  it('anahtar yenilenince tahta eski anahtarla bağlanamaz', async () => {
    expectStatus(await owner.post(path(`boards/${boardId}/reset`), {}), 200);
    const r = await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${boardToken}` } });
    expectStatus(r, 401);
  });

  it('atölye çakışması: iki sınıfın aynı saatte atölye dersi varsa ikisi yazılır; seçilen sınıf tahtada görünür', async () => {
    const other = (await owner.post(path('classes'), { name: '11-B' })).json().id;
    expectStatus(await owner.put(path('timetable/cell'), { weekday: 3, periodNo: 3, classGroupId: other, teacherId: T.Ayşe, subject: 'Fizik' }), 200);
    const p = await t.app.inject({ method: 'POST', url: '/api/board/pairings' });
    const { id, code, pollSecret } = p.json();
    const pair = await owner.post(path('boards/pair'), { code, name: 'Fizik Laboratuvarı', kind: 'workshop', roomClassIds: [classId, other], roomSubjects: ['Fizik'] });
    expectStatus(pair, 201);
    const roomId = pair.json().id;
    const got = (await t.app.inject({ method: 'GET', url: `/api/board/pairings/${id}`, headers: { 'x-poll-secret': pollSecret } })).json();
    const at = '2026-12-02T10:45:00+03:00';
    const lessons = async () =>
      ((await t.app.inject({ method: 'GET', url: '/api/board/plan', headers: { authorization: `Bearer ${got.token}`, 'x-test-now': at } })).json().lessons as { no: number; className?: string; teachers: string[] }[]).map(
        (l) => `${l.no}|${l.className}|${l.teachers.length}`,
      );
    const card = async () => (await owner.get(path('boards'))).json().find((b: { id: string }) => b.id === roomId);
    // Seçilmeden: 3. derste iki sınıf ve iki öğretmen; 4. derste yalnızca 10-A
    expect(await lessons()).toEqual(['3|10-A veya 11-B|2', '4|10-A|1']);
    expect((await card()).roomConflicts).toEqual({ open: 1, total: 1 });
    const c = (await owner.get(path(`boards/${roomId}/room-conflicts`))).json().conflicts;
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ weekday: 3, periods: [3], chosen: null });
    expect(c[0].options.map((o: { className: string }) => o.className)).toEqual(['10-A', '11-B']);
    // Atölyenin sınıfı olmayan sınıf seçilemez
    expectStatus(await owner.put(path(`boards/${roomId}/room-slots`), { weekday: 3, periods: [3], classGroupId: '00000000-0000-4000-8000-000000000000' }), 400);
    expectStatus(await owner.put(path(`boards/${roomId}/room-slots`), { weekday: 3, periods: [3], classGroupId: other }), 200);
    expect(await lessons()).toEqual(['3|11-B|1', '4|10-A|1']);
    expect((await card()).roomConflicts).toEqual({ open: 0, total: 1 });
    // Seçim kaldırılınca yeniden belirsiz
    expectStatus(await owner.put(path(`boards/${roomId}/room-slots`), { weekday: 3, periods: [3], classGroupId: null }), 200);
    expect((await card()).roomConflicts).toEqual({ open: 1, total: 1 });
    // Seçim yokken tahtayı açan öğretmenin dersi yazılır (11-B'nin öğretmeni açtı)
    expect((await as('Ayşe', 'POST', path(`boards/${roomId}/unlock`), at, { code: true })).json()).toMatchObject({ ok: true });
    expect(await lessons()).toEqual(['3|11-B|1', '4|10-A|1']);
    expect((await as('owner', 'DELETE', path(`boards/${roomId}`), at)).statusCode).toBeLessThan(300);
  });
});
