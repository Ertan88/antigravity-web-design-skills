import { z } from 'zod';

/*
 * Telefon numarası: şablon (yazarken aralık), denetim ve gösterim tek yerdedir.
 * Türkiye numaraları "05321234567" biçiminde saklanır, "0532 123 45 67" gösterilir. Cep, sabit hat (0312…), 0850 / 0800
 * ve 444'lü numaralar geçerlidir. Yabancı numara "+" ve ülke koduyla yazılır.
 */

export const PHONE_TEMPLATE = '05XX XXX XX XX';
/** İşletme gibi sabit hattı da olabilen yerlerde */
export const PHONE_TEMPLATE_ANY = '0XXX XXX XX XX';
export const PHONE_ERROR = `Telefon numarasını eksiksiz yazın (${PHONE_TEMPLATE_ANY})`;

/** Baştaki 0, 90 ve +90 atılmış haneler */
function localDigits(text: string): string {
  const d = text.replace(/\D/g, '').replace(/^0+/, '');
  return d.length > 2 && d.startsWith('90') ? d.slice(2).replace(/^0+/, '') : d;
}

/** "+49…" gibi yabancı numara ("+90" ve yazılmakta olan "+", "+9" hariç) */
const isForeign = (text: string) => /^\s*\+/.test(text) && !/^(9|90.*)?$/.test(text.replace(/\D/g, ''));

/** Saklanan biçim ("05321234567", "4440123", "+4930123456"); numara eksik ya da yanlışsa null */
export function normalizePhoneNumber(text: string): string | null {
  // Harf ya da ek numara ("/ 12", "dahili 5") tahmin edilip atılmaz
  if (!/^[\d\s()+.-]+$/.test(text)) return null;
  if (isForeign(text)) {
    const d = text.replace(/\D/g, '');
    return /^[1-9]\d{7,14}$/.test(d) ? `+${d}` : null;
  }
  const d = localDigits(text);
  if (/^444\d{4}$/.test(d)) return d;
  return /^[2-58]\d{9}$/.test(d) && !d.startsWith('444') ? `0${d}` : null;
}

const group = (d: string, sizes: number[]) => {
  const out: string[] = [];
  let i = 0;
  for (const n of sizes) {
    if (i >= d.length) break;
    out.push(d.slice(i, i + n));
    i += n;
  }
  return out.join(' ');
};

/** Yazarken şablon: aralıklar ve baştaki 0 kendiliğinden gelir ("532123" → "0532 123") */
export function maskPhone(text: string): string {
  const t = text.replace(/[^\d+]/g, '');
  if (/^\+(9|90)?$/.test(t)) return t;
  if (isForeign(t)) return `+${t.replace(/\D/g, '').slice(0, 15)}`;
  const d = localDigits(t);
  if (!d) return t ? '0' : '';
  if (d.startsWith('444')) return group(d.slice(0, 7), [3, 1, 3]);
  return group(`0${d.slice(0, 10)}`, [4, 3, 2, 2]);
}

/** Gösterim: "0532 123 45 67"; tanınmayan (eski) kayıt olduğu gibi gösterilir */
export function formatPhone(value: string | null | undefined): string {
  if (!value) return '';
  const n = normalizePhoneNumber(value);
  return n ? maskPhone(n) : value;
}

/** Kutudan çıkınca: boş kutu ya da doğru numara için null, değilse uyarı */
export function phoneProblem(text: string): string | null {
  return text.trim() && !normalizePhoneNumber(text) ? PHONE_ERROR : null;
}

/* ---------- Şemalar ---------- */

/** Numarayı saklanan biçime çevirir; eksik ya da yanlışsa uyarı verir (kurallar: phone.ts) */
export const toPhone = (v: string, ctx: z.RefinementCtx) => {
  const n = normalizePhoneNumber(v);
  if (n) return n;
  ctx.addIssue({ code: 'custom', message: PHONE_ERROR });
  return z.NEVER;
};
/** İsteğe bağlı telefon: boş olabilir, yazıldıysa eksiksiz olmalı */
export const optionalPhone = z
  .string()
  .trim()
  .max(30)
  .transform((v, ctx) => (v ? toPhone(v, ctx) : null))
  .nullable()
  .optional();
