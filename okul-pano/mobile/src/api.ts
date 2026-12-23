import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';
import { storage } from './storage.ts';
import { pacedUpload } from '@okulpano/shared/uploadPace';

/**
 * Sunucu adresi kuruluma göre değişir (SaaS): girişte yazılır ve saklanır. Varsayılan, derleme sırasında
 * EXPO_PUBLIC_API_URL ile verilebilir; web sürümü (sunucunun /app/ adresi) kendi adresini kullanır.
 * Koda hiçbir okulun adresi gömülmez.
 */
export const DEFAULT_SERVER =
  process.env.EXPO_PUBLIC_API_URL ?? (Platform.OS === 'web' && typeof location !== 'undefined' ? location.origin : '');

const KEYS = { server: 'okulpano.server', refresh: 'okulpano.refresh', school: 'okulpano.school', me: 'okulpano.me' } as const;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Oturum yenilemenin sonucu. Yalnızca sunucu anahtarı reddederse ("rejected") oturum kapanır; bağlantı yoksa ya da sunucu
 * geçici olarak yanıt veremiyorsa ("unreachable") oturum olduğu gibi kalır, istek "ulaşılamadı" hatası verir.
 */
type Refreshed = 'ok' | 'rejected' | 'unreachable';

let server = '';
let accessToken: string | null = null;
let refreshToken: string | null = null;
let refreshing: Promise<Refreshed> | null = null;
/** Önceden kullanılan sunucu adresleri: telefonda bunlardan biri kayıtlıysa açılışta derlemedeki adrese geçilir */
const LEGACY_SERVERS = ['https://okul-pano.onrender.com'];

let onSignedOut: (() => void) | null = null;

export const session = {
  async load() {
    // Şifreli depodan okumalar birlikte yapılır (her biri telefonda ayrı bir şifre çözme)
    const [savedServer, savedRefresh, schoolId, me] = await Promise.all([storage.get(KEYS.server), storage.get(KEYS.refresh), storage.get(KEYS.school), storage.get(KEYS.me)]);
    // Sunucu taşındıysa (eski ücretsiz barındırma → yeni adres) telefonda kayıtlı eski adres yenisine çevrilir. Eski
    // sunucunun oturumu yeni sunucuda geçmez: kişi bir kez yeniden giriş yapar.
    const moved = Boolean(DEFAULT_SERVER && savedServer && LEGACY_SERVERS.includes(savedServer) && !LEGACY_SERVERS.includes(DEFAULT_SERVER));
    if (moved) await Promise.all([storage.set(KEYS.server, DEFAULT_SERVER), storage.set(KEYS.refresh, null), storage.set(KEYS.me, null)]).catch(() => undefined);
    server = moved ? DEFAULT_SERVER : (savedServer ?? DEFAULT_SERVER);
    refreshToken = moved ? null : savedRefresh;
    return { server, hasSession: Boolean(refreshToken), schoolId, me };
  },
  /** Son bilinen kullanıcı bilgisi: açılışta ağı beklemeden ekran çizilir, arkada tazelenir */
  async setMe(json: string | null) {
    // Şifreli depo büyük değerlerde yavaşlar ve iOS'ta sınır var; çok okullu hesaplarda saklanmaz
    await storage.set(KEYS.me, json && json.length <= 2000 ? json : null).catch(() => undefined);
  },
  get server() {
    return server;
  },
  get token() {
    return accessToken;
  },
  /** Etkin hesabın yenileme anahtarı (hesap değiştirirken saklanır) */
  get refresh() {
    return refreshToken;
  },
  /**
   * Sürmekte olan oturum yenilemesini bekler. Hesap değiştirmeden önce çağrılır: yenileme yarıda kalırsa sunucu eski
   * anahtarı geçersiz kılar, yeni anahtar da başka hesabın oturumuna yazılırdı (hesap "oturum kapalı" görünürdü).
   */
  async settle() {
    if (refreshing) await refreshing.catch(() => undefined);
  },
  async setServer(url: string) {
    server = normalizeServer(url);
    await storage.set(KEYS.server, server);
  },
  async setTokens(access: string | null, refresh: string | null) {
    accessToken = access;
    refreshToken = refresh;
    await storage.set(KEYS.refresh, refresh);
    // Oturum kapanınca saklanan kullanıcı bilgisi de silinir
    if (!refresh) await storage.set(KEYS.me, null).catch(() => undefined);
  },
  async setSchool(id: string | null) {
    await storage.set(KEYS.school, id);
  },
  onSignedOut(fn: () => void) {
    onSignedOut = fn;
  },
};

/** "okul.example.com" → "https://okul.example.com"; sondaki eğik çizgi atılır */
export function normalizeServer(url: string): string {
  const t = url.trim().replace(/\/+$/, '');
  if (!t) return '';
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

/** Görsel adresleri ("/uploads/...") sunucuya göre tam adrese çevrilir */
export const absoluteUrl = (u: string | null | undefined) => (u ? (/^https?:/i.test(u) ? u : `${server}${u}`) : null);

async function refresh(): Promise<Refreshed> {
  if (!refreshToken) return 'rejected';
  refreshing ??= (async () => {
    const sent = refreshToken;
    try {
      const res = await fetch(`${server}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: sent }),
      });
      if (res.status === 401) return refreshToken === sent ? 'rejected' : 'unreachable';
      if (!res.ok) return 'unreachable';
      const json = (await res.json()) as { accessToken: string; refreshToken: string };
      // Bu arada hesap değiştiyse yeni anahtar başka hesabın oturumuna yazılmaz
      if (refreshToken !== sent) return 'unreachable';
      await session.setTokens(json.accessToken, json.refreshToken);
      return 'ok';
    } catch {
      return 'unreachable';
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** İsteği gönderir; oturumun süresi dolduysa önce yeniler. Yenilenemediyse (bağlantı yok) istek anahtarsız gönderilmez. */
async function sendAuthed(send: () => Promise<Response>): Promise<Response> {
  const renew = async () => {
    const r = await refresh();
    if (r === 'unreachable') throw new Error('unreachable');
    return r === 'ok';
  };
  if (!accessToken && refreshToken) await renew();
  const res = await send();
  return res.status === 401 && refreshToken && (await renew()) ? send() : res;
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const send = () =>
    fetch(`${server}${path}`, {
      method: opts.method ?? (opts.body !== undefined || opts.form ? 'POST' : 'GET'),
      headers: {
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });
  let res: Response;
  try {
    res = await sendAuthed(send);
  } catch {
    throw new ApiError('Sunucuya ulaşılamadı. İnternet bağlantınızı ve sunucu adresini kontrol edin.', 0);
  }
  // Oturum zaten kapalıysa (kişi çıkış yaptı, arkada kalan istek geç yanıtlandı) yeniden "oturum kapandı" denmez
  if (res.status === 401 && path !== '/api/auth/login' && (accessToken || refreshToken)) {
    await session.setTokens(null, null);
    onSignedOut?.();
  }
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => null)) as { message?: string } | null;
  if (!res.ok) throw new ApiError(json?.message ?? `İşlem yapılamadı (${res.status})`, res.status);
  return json as T;
}

/** Kimlik doğrulamalı dosya (PDF) indirme: içerik bayt olarak döner */
export async function apiFile(path: string): Promise<ArrayBuffer> {
  const send = () => fetch(`${server}${path}`, { headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {} });
  let res: Response;
  try {
    res = await sendAuthed(send);
  } catch {
    throw new ApiError('Sunucuya ulaşılamadı. İnternet bağlantınızı ve sunucu adresini kontrol edin.', 0);
  }
  if (!res.ok) {
    const json = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(json?.message ?? `Dosya indirilemedi (${res.status})`, res.status);
  }
  return res.arrayBuffer();
}

/** "Bu cihazı 30 gün hatırla" anahtarı: hesap başına şifreli depoda (anahtar adında yalnızca izinli karakterler) */
const trustKey = (email: string) => `okulpano.trust.${email.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_')}`;

/**
 * Son girişte yazılan şifre yalnızca bellekte tutulur (diske yazılmaz): "Kendi şifrenizi belirleyin" ekranı yeni
 * şifrenin geçici şifreden farklı olduğunu yazarken gösterebilsin diye. Sunucu da ayrıca denetler.
 */
let lastLoginPassword: string | null = null;
export const loginPasswordHint = () => lastLoginPassword;

/** Geçici şifreyle girişten sonra kendi şifresini belirler; diğer oturumlar kapanır, bu cihaz yeni anahtarla sürer */
export async function setInitialPassword(newPassword: string) {
  const json = await api<{ accessToken: string; refreshToken?: string }>('/api/me/initial-password', { method: 'POST', body: { newPassword, client: 'mobile' } });
  lastLoginPassword = null;
  await session.setTokens(json.accessToken, json.refreshToken ?? session.refresh);
}

/** İki adımlı doğrulama açıksa (ve bu telefon hatırlanmıyorsa) oturum açılmaz; kod adımı için anahtar döner */
export async function login(email: string, password: string): Promise<{ mfaToken?: string }> {
  lastLoginPassword = password;
  const trustToken = (await storage.get(trustKey(email))) ?? undefined;
  const json = await api<{ accessToken?: string; refreshToken?: string; mfaRequired?: boolean; mfaToken?: string }>('/api/auth/login', {
    method: 'POST',
    body: { email, password, client: 'mobile', ...(trustToken ? { trustToken } : {}) },
  });
  if (json.mfaRequired && json.mfaToken) return { mfaToken: json.mfaToken };
  await session.setTokens(json.accessToken ?? null, json.refreshToken ?? null);
  return {};
}

export async function loginMfa(email: string, mfaToken: string, input: { code?: string; recoveryCode?: string; remember: boolean }) {
  const json = await api<{ accessToken: string; refreshToken: string; trustToken?: string }>('/api/auth/mfa', {
    method: 'POST',
    body: { mfaToken, ...input, client: 'mobile' },
  });
  if (json.trustToken) await storage.set(trustKey(email), json.trustToken);
  await session.setTokens(json.accessToken, json.refreshToken);
}

/** İki adımlı doğrulama açılınca sunucu "doğrulama açık" bilgili yeni erişim anahtarı verir */
export async function adoptAccessToken(access: string) {
  await session.setTokens(access, session.refresh);
}

/** Şifre değişince sunucu diğer oturumları kapatır; bu cihazın oturumu yeni anahtarla sürer */
/**
 * Etkin oturuma dokunmadan başka bir hesaba giriş yapar (hesap ekleme, hesap ayırma): yenileme anahtarı ve hesap
 * bilgisi döner; hesap listesine saklanır.
 */
export async function loginOther(email: string, password: string): Promise<{ refreshToken: string; me: { id: string; email: string; fullName: string; isSuperAdmin: boolean } }> {
  const res = await fetch(`${server}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: email.trim().toLowerCase(), password, client: 'mobile' }),
  });
  const json = (await res.json().catch(() => null)) as { accessToken?: string; refreshToken?: string; message?: string; mfaRequired?: boolean } | null;
  if (json?.mfaRequired) throw new ApiError('Bu hesapta iki adımlı doğrulama açık. Menü › Hesap değiştir › Başka hesap ekle ile giriş ekranından girin.', 400);
  if (!res.ok || !json?.accessToken || !json.refreshToken) throw new ApiError(json?.message ?? 'Giriş yapılamadı', res.status);
  const meRes = await fetch(`${server}/api/me`, { headers: { authorization: `Bearer ${json.accessToken}` } });
  const me = (await meRes.json()) as { user: { id: string; email: string; fullName: string; isSuperAdmin: boolean } };
  return { refreshToken: json.refreshToken, me: me.user };
}

/**
 * Telefonda kayıtlı, açık olmayan hesap için işlem (yenileme anahtarıyla; anahtar değişmez): bildirim bağı
 * (link/unlink) ya da okunmamış bildirim sayısı (summary).
 */
export async function deviceAccount(srv: string, refresh: string, op: 'link' | 'unlink' | 'summary', token?: string): Promise<{ unread?: number }> {
  const res = await fetch(`${srv}/api/auth/device-account`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken: refresh, op, ...(token ? { token, platform: Platform.OS } : {}) }),
  });
  const json = (await res.json().catch(() => null)) as { unread?: number; message?: string } | null;
  if (!res.ok) throw new ApiError(json?.message ?? 'İşlem yapılamadı', res.status);
  return json ?? {};
}

/** Hesaba geçmeden önce: oturumu geçerli mi (anahtar değişmez). Bağlantı yoksa ya da yanıt 15 saniyede gelmezse hata verir. */
export async function checkAccount(srv: string, refresh: string): Promise<void> {
  const unreachable = new ApiError('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.', 0);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(unreachable), 15_000);
  });
  try {
    await Promise.race([deviceAccount(srv, refresh, 'summary'), late]);
  } catch (e) {
    throw e instanceof ApiError ? e : unreachable;
  } finally {
    clearTimeout(timer);
  }
}

export async function changePassword(currentPassword: string, newPassword: string) {
  const json = await api<{ refreshToken?: string }>('/api/me/password', { method: 'POST', body: { currentPassword, newPassword, client: 'mobile' } });
  if (json.refreshToken) await session.setTokens(null, json.refreshToken);
}

export async function logout() {
  lastLoginPassword = null;
  const token = refreshToken;
  await session.setTokens(null, null);
  if (token) await fetch(`${server}/api/auth/logout`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: token }) }).catch(() => undefined);
}

/** Fotoğraf yükleme (duyuru / başarı): telefonda dosya adresi, web önizlemesinde dosyanın kendisi */
/** Yüklemeden önce en uzun kenar bu boyuta indirilir (pano 1920 piksel gösterir; telefon fotoğrafları 10 MB'ı aşabiliyor) */
const UPLOAD_MAX_SIDE = 1920;

/**
 * Telefonda dosya gönderme: Expo'nun fetch'i telefondaki dosyayı ({ uri, name, type }) FormData'da desteklemez
 * ("Unsupported FormDataPart"); React Native'in XMLHttpRequest'i destekler. Oturum yenileme api() ile aynıdır.
 */
/** Yükleme aşaması: dosya gönderiliyor (gerçek yüzde) ya da gönderildi, sunucu kaydediyor (süre bilinmez) */
export type UploadProgress = { phase: 'upload'; percent: number } | { phase: 'reading' };

function sendForm(path: string, form: FormData, onProgress?: (p: UploadProgress) => void): Promise<{ status: number; json: { message?: string } | null }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${server}${path}`);
    if (accessToken) xhr.setRequestHeader('authorization', `Bearer ${accessToken}`);
    xhr.timeout = 90_000;
    // Yüzde ekranda okunabilsin diye en az ~1,2 sn gösterilir (bkz. pacedUpload)
    const pace = onProgress ? pacedUpload(onProgress) : null;
    if (pace) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && e.total > 0) pace.progress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.upload.onload = () => pace.sent();
    }
    xhr.onload = () => {
      let json: { message?: string } | null = null;
      try {
        json = JSON.parse(xhr.responseText) as { message?: string };
      } catch {
        json = null;
      }
      if (!pace) return resolve({ status: xhr.status, json });
      pace.sent();
      void pace.ready().then(() => resolve({ status: xhr.status, json }));
    };
    xhr.onerror = () => {
      pace?.stop();
      reject(new Error('network'));
    };
    xhr.ontimeout = () => {
      pace?.stop();
      reject(new Error('timeout'));
    };
    xhr.send(form);
  });
}

async function upload<T>(path: string, form: FormData, onProgress?: (p: UploadProgress) => void, what = 'Fotoğraf'): Promise<T> {
  let res: { status: number; json: { message?: string } | null };
  try {
    if (!accessToken && refreshToken) await refresh();
    res = await sendForm(path, form, onProgress);
    if (res.status === 401 && refreshToken && (await refresh())) res = await sendForm(path, form, onProgress);
  } catch {
    throw new ApiError(`${what} gönderilemedi. İnternet bağlantınızı kontrol edip yeniden deneyin.`, 0);
  }
  if (res.status === 401) {
    await session.setTokens(null, null);
    onSignedOut?.();
  }
  if (res.status < 200 || res.status >= 300) throw new ApiError(res.json?.message ?? `${what} yüklenemedi (${res.status})`, res.status);
  return res.json as T;
}

/** Herhangi bir dosya (tahtaya gönderme): telefonda { uri, name, type }, web sürümünde tarayıcının dosyası */
export async function uploadFile<T>(path: string, asset: { uri: string; name: string; mimeType?: string | null; file?: File }, onProgress?: (p: UploadProgress) => void): Promise<T> {
  const build = () => {
    const form = new FormData();
    // Ad ayrıca metin alanı olarak (dosyadan önce) gider: Android'de dosya başlığındaki Türkçe karakter ve boşluk bozulabilir
    form.append('name', asset.file?.name ?? asset.name);
    if (asset.file) form.append('file', asset.file);
    else form.append('file', { uri: asset.uri, name: asset.name, type: asset.mimeType ?? 'application/octet-stream' } as unknown as Blob);
    return form;
  };
  try {
    return await upload<T>(path, build(), onProgress, 'Dosya');
  } catch (e) {
    // Bağlantı anlık koptuysa ya da sunucu yeni uyanıyorsa (502-504) bir kez kendiliğinden yeniden denenir
    if (!(e instanceof ApiError) || !(e.status === 0 || (e.status >= 502 && e.status <= 504))) throw e;
    await new Promise((r) => setTimeout(r, 2000));
    return upload<T>(path, build(), onProgress, 'Dosya');
  }
}

export async function uploadImage(
  schoolId: string,
  asset: { uri: string; mimeType?: string | null; fileName?: string | null; file?: File; width?: number; height?: number },
  endpoint = 'uploads',
  onProgress?: (p: UploadProgress) => void,
) {
  const path = `/api/schools/${schoolId}/${endpoint}`;
  const form = new FormData();
  // Web: tarayıcının dosyası tarayıcının fetch'iyle gider. Önce belleğe okunur: Android'de Google Drive'dan seçilen
  // dosya gönderilirken okunursa istek yarıda kesilir ("sunucuya ulaşılamıyor" gibi görünür)
  if (asset.file) {
    let bytes: ArrayBuffer;
    try {
      bytes = await asset.file.arrayBuffer();
    } catch {
      throw new ApiError('Fotoğraf okunamadı. Google Drive gibi bir bulut klasöründeki dosyayı önce telefona indirip oradan seçin.', 0);
    }
    form.append('file', new File([bytes], asset.file.name, { type: asset.file.type, lastModified: asset.file.lastModified }));
    return upload<{ url: string }>(path, form, onProgress);
  }
  // Kamera fotoğrafları büyük olur: küçültülüp JPEG olarak sıkıştırılır (yükleme hızlı, sunucu sınırına takılmaz)
  let uri = asset.uri;
  let type = asset.mimeType ?? 'image/jpeg';
  let name = asset.fileName ?? 'foto.jpg';
  if (type !== 'image/gif') {
    try {
      const w = asset.width ?? 0;
      const h = asset.height ?? 0;
      const resize = Math.max(w, h) > UPLOAD_MAX_SIDE ? [{ resize: w >= h ? { width: UPLOAD_MAX_SIDE } : { height: UPLOAD_MAX_SIDE } }] : [];
      const out = await manipulateAsync(uri, resize, { compress: 0.82, format: SaveFormat.JPEG });
      uri = out.uri;
      type = 'image/jpeg';
      name = name.replace(/\.[a-z0-9]+$/i, '') + '.jpg';
    } catch {
      // Küçültülemezse özgün dosya gönderilir
    }
  }
  form.append('file', { uri, name, type } as unknown as Blob);
  if (Platform.OS === 'web') return api<{ url: string }>(path, { method: 'POST', form });
  return upload<{ url: string }>(path, form, onProgress);
}
