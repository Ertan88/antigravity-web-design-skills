import { describe, expect, it } from 'vitest';
import { formatPhone, maskPhone, normalizePhoneNumber, optionalPhone, phoneProblem } from './phone.ts';

/** Tuş tuş yazma */
const type = (keys: string) => [...keys].reduce((v, k) => maskPhone(v + k), '');

describe('telefon numarası', () => {
  it('aynı numaranın bütün yazımları tek biçimde saklanır', () => {
    for (const t of ['0532 123 45 67', '5321234567', '+90 532 123 45 67', '0090 532 1234567', '905321234567', '0(532) 123-45-67']) expect(normalizePhoneNumber(t)).toBe('05321234567');
    expect(normalizePhoneNumber('0312 555 00 00')).toBe('03125550000');
    expect(normalizePhoneNumber('0850 555 00 00')).toBe('08505550000');
    expect(normalizePhoneNumber('444 0 123')).toBe('4440123');
    expect(normalizePhoneNumber('+49 30 1234567')).toBe('+49301234567');
  });
  it('eksik, fazla ya da yanlış numara geçmez', () => {
    for (const t of ['0532 123 45 6', '0532 123 45 678', '0132 123 45 67', '0932 123 45 67', '444 0 12', 'abc', '0312 555 00 00 / 12', '+90', '+49 12']) expect(normalizePhoneNumber(t)).toBeNull();
  });
  it('yazarken şablona oturur', () => {
    expect(type('05321234567')).toBe('0532 123 45 67');
    expect(type('5321234567')).toBe('0532 123 45 67');
    expect(type('+905321234567')).toBe('0532 123 45 67');
    expect(type('905321234567')).toBe('0532 123 45 67');
    expect(type('4440123')).toBe('444 0 123');
    expect(type('+4930123456')).toBe('+4930123456');
    expect(type('0532')).toBe('0532');
    expect(maskPhone('0532 1')).toBe('0532 1');
    expect(maskPhone('')).toBe('');
  });
  it('gösterim ve uyarı', () => {
    expect(formatPhone('05321234567')).toBe('0532 123 45 67');
    expect(formatPhone('0312 555 00 00 / 12')).toBe('0312 555 00 00 / 12');
    expect(formatPhone(null)).toBe('');
    expect(phoneProblem('')).toBeNull();
    expect(phoneProblem('0532')).toMatch(/eksiksiz/);
    expect(optionalPhone.parse('')).toBeNull();
    expect(optionalPhone.parse(null)).toBeNull();
    expect(optionalPhone.parse(undefined)).toBeUndefined();
    expect(optionalPhone.safeParse('0532 12').success).toBe(false);
  });
});
