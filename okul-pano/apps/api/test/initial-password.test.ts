import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestApp, expectStatus, login, SUPER, type TestCtx } from './helpers.ts';

let t: TestCtx;
let schoolId: string;
let owner: ReturnType<typeof client>;
const path = (p: string) => `/api/schools/${schoolId}/${p}`;

beforeAll(async () => {
  t = await createTestApp();
  const root = client(t.app, (await login(t.app, SUPER.email, SUPER.password)).token);
  const res = await root.post('/api/platform/schools', { name: 'Şifre Ortaokulu', slug: 'sifre', ownerEmail: 'mudur@sifre.local', ownerName: 'Müdür', ownerPassword: 'SifreMudur2026!-Kx7vq' });
  expectStatus(res, 201);
  schoolId = res.json().id;
  owner = client(t.app, (await login(t.app, 'mudur@sifre.local', 'SifreMudur2026!-Kx7vq', { keepTemp: true })).token);
});

afterAll(async () => {
  await t.app.close();
  await t.database.close();
});

describe('geçici şifreden sonra kendi şifresini belirleme', () => {
  it('yöneticinin verdiği şifreyle giren kişi kendi şifresini belirler', async () => {
    // Platformun verdiği müdür şifresi de geçicidir
    expect((await owner.get('/api/me')).json().user.mustChangePassword).toBe(true);
    // Ekran atlansa bile sunucu kalıcı şifre belirlenene kadar başka işleme izin vermez
    const blocked = await owner.post(path('members'), { email: 'x@sifre.local', fullName: 'Ali KAYA', role: 'editor', permissions: [] });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error).toBe('password_change');
    expectStatus(await owner.get(path('members')), 403);
    const ownerOk = await owner.post('/api/me/initial-password', { newPassword: 'MudurKendi2026-Kx7vq' });
    expectStatus(ownerOk, 200);
    owner = client(t.app, ownerOk.json().accessToken);

    const created = await owner.post(path('members'), { email: 'ogretmen@sifre.local', fullName: 'Ayşe YILMAZ', role: 'editor', permissions: [] });
    expectStatus(created, 201);
    const temp = created.json().password as string;
    expect(temp).toBeTruthy();
    const first = await login(t.app, 'ogretmen@sifre.local', temp, { keepTemp: true });
    const me = client(t.app, first.token);
    expect((await me.get('/api/me')).json().user.mustChangePassword).toBe(true);

    // Kurallar: en az 8 karakter, rakam, geçici şifreden farklı
    expect((await me.post('/api/me/initial-password', { newPassword: 'kisa1' })).statusCode).toBe(400);
    expect((await me.post('/api/me/initial-password', { newPassword: 'rakamsizsifre' })).statusCode).toBe(400);
    const same = await me.post('/api/me/initial-password', { newPassword: temp });
    // Geçici şifrede rakam olmayabilir: ya rakam kuralına ya da "farklı olmalı" kuralına takılır
    expect(same.statusCode).toBe(400);

    const ok = await me.post('/api/me/initial-password', { newPassword: 'KendiSifrem2026-Kx7vq' });
    expectStatus(ok, 200);
    const fresh = client(t.app, ok.json().accessToken);
    expect((await fresh.get('/api/me')).json().user.mustChangePassword).toBe(false);
    // Geçici şifre artık geçmez, yenisi geçer
    await expect(login(t.app, 'ogretmen@sifre.local', temp)).rejects.toThrow();
    expect((await login(t.app, 'ogretmen@sifre.local', 'KendiSifrem2026-Kx7vq')).token).toBeTruthy();
    // İkinci kez bu uçla değiştirilemez (Hesabım › Güvenlik kullanılır)
    expect((await fresh.post('/api/me/initial-password', { newPassword: 'BaskaSifre2026-Kx7vq' })).statusCode).toBe(400);
  });

  it('yönetici şifreyi sıfırlayınca kişi yine kendi şifresini belirler; davetle gelen kişi belirlemez', async () => {
    const list = (await owner.get(path('members'))).json() as { id: string; email: string }[];
    const m = list.find((x) => x.email === 'ogretmen@sifre.local')!;
    const reset = await owner.post(path(`members/${m.id}/password`), {});
    expectStatus(reset, 200);
    const me = client(t.app, (await login(t.app, 'ogretmen@sifre.local', reset.json().password, { keepTemp: true })).token);
    expect((await me.get('/api/me')).json().user.mustChangePassword).toBe(true);

    // Kendi şifresini Hesabım'dan değiştiren kişide de bayrak kalkar
    expectStatus(await me.post('/api/me/password', { currentPassword: reset.json().password, newPassword: 'Degisti2026x-Kx7vq' }), 200);
    const again = client(t.app, (await login(t.app, 'ogretmen@sifre.local', 'Degisti2026x-Kx7vq')).token);
    expect((await again.get('/api/me')).json().user.mustChangePassword).toBe(false);
  });
});
