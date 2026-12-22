import { PROVINCES } from './turkeyPlaces.ts';

/**
 * Şifre kuralı (panel, telefon ve sunucu aynı işlevi kullanır): en az 8 karakter, en az bir rakam ve kolay tahmin
 * edilmemesi. Büyük harf ya da işaret zorunlu değildir: bu zorunluluk "Okul2026!" gibi kolay şifrelere yol açar.
 * Şifre hiçbir dış hizmete gönderilmez; denetim buradaki liste ve kişinin kendi bilgileriyle yapılır.
 */
export const PASSWORD_MIN = 8;

/** Türkçe harfler sadeleşir, uzunluk değişmez ("Şifre" → "sifre") */
const FOLD: Record<string, string> = { ı: 'i', ş: 's', ğ: 'g', ü: 'u', ö: 'o', ç: 'c', â: 'a', î: 'i', û: 'u' };
const fold = (s: string) =>
  s
    .replace(/[İI]/g, 'i')
    .toLowerCase()
    .replace(/[ışğüöçâîû]/g, (c) => FOLD[c]!);
/** Harf yerine yazılan rakam ve işaretler ("s1fre", "0kul") */
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };
const unleet = (s: string) => s.replace(/[013457@$!]/g, (c) => LEET[c]!);

const WORDS = `sifre parola password pass admin administrator user kullanici login giris deneme test demo welcome hosgeldin merhaba hello
okul okulyayin school lise ortaokul ilkokul anaokulu ogretmen teacher mudur yardimci yonetici idare memur rehber editor sekreter ogrenci student sinif ders
tahta pano ekran bilgisayar internet telefon meb eokul mebbis egitim zil nobet
turkiye turkey turk ataturk cumhuriyet vatan bayrak galatasaray fenerbahce besiktas trabzonspor cimbom kartal kanarya aslan
seni seviyorum iloveyou love ask askim canim cicek melek hayat prenses kral sultan allah bismillah dragon monkey master football superman batman
ocak subat mart nisan mayis haziran temmuz agustos eylul ekim kasim aralik pazartesi sali carsamba persembe cuma cumartesi pazar ilkbahar yaz sonbahar kis
mehmet mustafa ahmet ali huseyin hasan ibrahim ismail osman yusuf murat omer ramazan halil suleyman abdullah mahmut recep salih fatih kadir emre hakan kemal yasin burak serkan can cem deniz kerem
fatma ayse emine hatice zeynep elif meryem serife zehra sultan hanife merve havva zeliha esra ozlem yasemin hulya sevgi dilek busra gamze ebru tugba selin ece defne
yilmaz kaya demir celik sahin yildiz yildirim ozturk aydin ozdemir arslan dogan kilic aslan cetin kara koc kurt ozkan simsek`
  .split(/\s+/)
  .concat(PROVINCES.map((p) => fold(p.name)));

const SEQUENCES = ['abcdefghijklmnopqrstuvwxyz', '01234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1qaz2wsx3edc4rfv5tgb', 'q1w2e3r4t5y6u7i8o9p0'];
const RUNS = SEQUENCES.flatMap((s) => [s, [...s].reverse().join('')]);

/** Kişinin bilgileri (ad, e-posta, okul adı) sözcüklere ayrılır; kısa ekler sayılmaz */
const contextWords = (context: readonly (string | null | undefined)[]) =>
  context.flatMap((c) => (c ? fold(c).replace(/@.*$/, '').split(/[^a-z0-9]+/) : [])).filter((w) => w.length >= 3);

/**
 * Şifredeki "tahmin edilmesi gereken parça" sayısı: bilinen sözcük, ardışık harf ya da rakam, yıl ve tekrar tek parça
 * sayılır; geri kalan her karakter bir parçadır. "okul2026" 2, "mavi-kalem-73" 13 parçadır.
 */
function guessParts(password: string, context: readonly (string | null | undefined)[]): number {
  const raw = fold(password);
  const plain = unleet(raw);
  const words = [...WORDS, ...contextWords(context)];
  let parts = 0;
  let last = '';
  for (let i = 0; i < raw.length; ) {
    let len = 1;
    const take = (n: number) => {
      if (n > len) len = n;
    };
    for (const w of words) if (raw.startsWith(w, i) || plain.startsWith(w, i)) take(w.length);
    // Yıl ("1985", "2026")
    if (/^(19|20)\d\d/.test(raw.slice(i, i + 4))) take(4);
    // Ardışık harf, rakam ya da klavye sırası (en az 3)
    for (const run of RUNS) {
      let n = 1;
      while (i + n < raw.length && run.includes(raw.slice(i, i + n + 1))) n += 1;
      if (n >= 3) take(n);
    }
    // Aynı karakterin tekrarı
    let same = 1;
    while (raw[i + same] === raw[i]) same += 1;
    if (same >= 3) take(same);
    const token = raw.slice(i, i + len);
    // Aynı parçanın hemen yinelenmesi ("okulokul") yeni bilgi eklemez
    if (token !== last || len === 1) parts += 1;
    last = token;
    i += len;
  }
  // Baştan sona yinelenen küçük parça ("ab12ab12ab12")
  const loop = /^(.{1,6}?)\1+$/.exec(raw);
  return loop ? Math.min(parts, loop[1]!.length) : parts;
}

/** 1 zayıf (kabul edilmez), 2 orta, 3 iyi, 4 güçlü; boşken 0 */
export type PasswordLevel = 0 | 1 | 2 | 3 | 4;
export const PASSWORD_LEVELS = ['', 'Zayıf', 'Orta', 'İyi', 'Güçlü'] as const;

/** Yalnızca rakamlardan oluşan şifre (telefon, doğum tarihi, T.C. kimlik no) her uzunlukta kolay sayılır */
export function isEasyPassword(password: string, context: readonly (string | null | undefined)[] = []): boolean {
  return /^\d*$/.test(password) || guessParts(password, context) < 5;
}

export function passwordLevel(password: string, context: readonly (string | null | undefined)[] = []): PasswordLevel {
  if (!password) return 0;
  if (password.length < PASSWORD_MIN || isEasyPassword(password, context)) return 1;
  const parts = guessParts(password, context);
  return parts < 8 ? 2 : parts < 11 ? 3 : 4;
}

export interface PasswordRule {
  label: string;
  /** false ve bad ise kural kırmızı gösterilir (yazılan şifre reddedilecek) */
  ok: boolean;
  bad?: boolean;
}

/** Ekrandaki kural listesi */
export function passwordRules(password: string, context: readonly (string | null | undefined)[] = []): PasswordRule[] {
  const long = password.length >= PASSWORD_MIN;
  const easy = isEasyPassword(password, context);
  return [
    { label: `En az ${PASSWORD_MIN} karakter`, ok: long },
    { label: 'En az bir rakam', ok: /\d/.test(password) },
    // Uzunluk dolmadan kırmızı uyarı verilmez: kişi daha yazıyordur
    long && easy ? { label: 'Kolay tahmin ediliyor', ok: false, bad: true } : { label: 'Kolay tahmin edilmiyor', ok: long },
  ];
}

/** Kaydetmeden önceki denetim: sorun yoksa null, varsa gösterilecek cümle */
export function passwordProblem(password: string, context: readonly (string | null | undefined)[] = []): string | null {
  if (password.length < PASSWORD_MIN) return `Şifre en az ${PASSWORD_MIN} karakter olmalı`;
  if (!/\d/.test(password)) return 'Şifrede en az bir rakam olmalı';
  if (isEasyPassword(password, context)) return 'Bu şifre kolay tahmin edilir. Başka bir şifre yazın';
  return null;
}
