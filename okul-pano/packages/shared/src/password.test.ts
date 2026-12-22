import { describe, expect, it } from 'vitest';
import { isEasyPassword, passwordLevel, passwordProblem, passwordRules } from './password.ts';

describe('şifre kuralı', () => {
  it('kolay tahmin edilen şifreler reddedilir', () => {
    for (const p of ['okul2026', 'Okul2026!', '0kul2026', 'Sifre12345!', 'ŞİFRE1234', 'İstanbul34', 'qwerty123', 'aaaaaaaa1', 'ab12ab12ab12', '12345678', '05321234567', '19850412', 'mehmet1985', 'okulokul1', 'q1w2e3r4', 'galatasaray1905'])
      expect(passwordProblem(p), p).toMatch(/kolay tahmin/);
  });
  it('kişinin adı, e-postası ve okulu şifreyi kolaylaştırır', () => {
    expect(passwordProblem('Tarkanoglu9')).toBeNull();
    expect(isEasyPassword('Tarkanoglu9', ['Aylin TARKANOĞLU'])).toBe(true);
    expect(isEasyPassword('papatya77', ['papatya@okul.example'])).toBe(true);
    expect(isEasyPassword('Yelkovan2026', ['Yelkovan Ortaokulu'])).toBe(true);
  });
  it('ilgisiz sözcükler ve rastgele şifreler kabul edilir; büyük harf ve işaret zorunlu değildir', () => {
    for (const p of ['mavi kalem 73', 'x7kq9tmw', 'bulutsandalye5', 'Hk7mPq2vRt']) expect(passwordProblem(p), p).toBeNull();
    expect(passwordProblem('kısa1')).toMatch(/en az 8/);
    expect(passwordProblem('bulutsandalye')).toMatch(/rakam/);
  });
  it('güç ve kural listesi', () => {
    expect([passwordLevel(''), passwordLevel('okul2026'), passwordLevel('kilit1234'), passwordLevel('x7kq9tmw'), passwordLevel('mavi kalem 73')]).toEqual([0, 1, 2, 3, 4]);
    expect(passwordRules('').map((r) => r.ok)).toEqual([false, false, false]);
    expect(passwordRules('okul2026')[2]).toEqual({ label: 'Kolay tahmin ediliyor', ok: false, bad: true });
    expect(passwordRules('mavi kalem 73').every((r) => r.ok)).toBe(true);
  });
});
