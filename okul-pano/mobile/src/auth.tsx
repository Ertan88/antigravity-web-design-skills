import { schoolFullName } from '@okulpano/shared/schoolName';
import { appView, type Permission, type Role } from '@okulpano/shared/permissions';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { loadAccounts, saveAccounts, switchAllowed, upsert, type SavedAccount } from './accounts.ts';
import { api, ApiError, checkAccount, deviceAccount, login, loginMfa, loginOther, logout, session } from './api.ts';
import { clearSaved, restoreQueries, startSaving } from './persist.ts';
import { deviceToken, isMuted, registerForPush, setMuted, setPushUser, unregisterPush } from './push.ts';
import { setStorageUser, storage } from './storage.ts';
import { forgetUserAlarms } from './alarms.ts';
import { clearHomeWidgets } from './widget.ts';

export interface SchoolAccess {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  isActive: boolean;
  role: Role;
  permissions: Permission[];
  /** Bağlı öğretmen kaydı: kendi nöbetleri ve ders programı */
  teacherId: string | null;
  /** Genel Ayarlar › Okul türü */
  schoolType?: string | null;
  /** Öğretmen kadrosundaki ünvan (Müdür Yardımcısı, Uzman Öğretmen…) */
  teacherTitle?: string | null;
  /** Kadrodaki branş */
  teacherBranch?: string | null;
  /** Meslek öğretmeni (branşı meslek alanı ya da işletme dersi var) */
  vocational?: boolean;
  /** Üyelik yok, okulun (müdürün) verdiği süreli destek erişimi (platform yöneticisi) */
  support?: boolean;
  /** Akıllı tahtaları yönetir: idare, "Ekranlar" yetkisi ya da tahta sorumlusu (panelde Genel Ayarlar'da seçilir) */
  boardManager?: boolean;
}

export interface Me {
  user: {
    id: string;
    email: string;
    fullName: string;
    isSuperAdmin: boolean;
    /** İki adımlı doğrulama açık mı; bu hesapta zorunlu mu (platform yöneticisi) */
    mfaEnabled?: boolean;
    mfaRequired?: boolean;
    /** Şifreyi başkası verdi (geçici şifre): kişi devam etmeden önce kendi şifresini belirler */
    mustChangePassword?: boolean;
  };
  schools: SchoolAccess[];
  /** En son açılan okul (panelde ya da başka cihazda seçilmiş olabilir) */
  lastSchoolId?: string | null;
}

/** Yönetici ekranlarını (kontrol merkezi, onaylar, pano kumandası) açan yetkiler */
const MANAGER_PERMISSIONS: Permission[] = ['announcements.approve', 'board.control', 'screens.manage', 'emergency.manage', 'duties.manage', 'leaves.manage'];

/**
 * Uygulamadaki rol: menüler buna göre kurulur.
 * - platform: platform yöneticisinin kendi görünümü (okullar, abonelikler, MEB takvimi)
 * - owner: okul müdürü · admin: yönetici · editor: verilen yetkiler · teacher: öğretmen
 * Platform yöneticisi üyesi olduğu okulda üyeliğindeki rolle (okul müdürü, öğretmen…) çalışır; o görünüme geçebilir.
 */
export type AppRole = 'platform' | 'owner' | 'admin' | 'editor' | 'teacher';

interface AuthValue {
  status: 'loading' | 'signedOut' | 'signedIn';
  me: Me | null;
  school: SchoolAccess | null;
  server: string;
  can: (p: Permission) => boolean;
  /** Yönetici ana ekranı (Kontrol merkezi) */
  isManager: boolean;
  /** Öğretmen kaydına bağlı (Bugün, Nöbetlerim) */
  isTeacher: boolean;
  role: AppRole;
  /** Platform yöneticisi: platform görünümü ile okul görünümü arasında geçiş */
  setPlatformMode: (on: boolean) => Promise<void>;
  reloadMe: () => Promise<void>;
  /** Kod gerekiyorsa oturum açılmaz, kod adımı için anahtar döner */
  signIn: (server: string, email: string, password: string) => Promise<{ mfaToken?: string }>;
  signInWithCode: (email: string, mfaToken: string, input: { code?: string; recoveryCode?: string; remember: boolean }) => Promise<void>;
  signOut: () => Promise<void>;
  selectSchool: (id: string) => Promise<void>;
  /** Bu telefonda kayıtlı hesaplar (etkin olan dahil) */
  accounts: SavedAccount[];
  /** Kayıtlı başka bir hesaba şifresiz geçer */
  switchAccount: (userId: string) => Promise<void>;
  /** Geçiş sürerken ekranı kaplayan bilgi ("Okul hesabına geçiliyor") */
  switching: SavedAccount | null;
  /** Etkin hesabı saklayıp giriş ekranını açar (yeni hesap eklemek için) */
  addAccount: (email?: string) => Promise<void>;
  /** Oturumu kapanan hesabın e-postası: giriş ekranında dolu gelir, yalnızca şifre yazılır */
  loginEmail: string;
  /** Etkin oturuma dokunmadan bir hesabı listeye ekler (hesap ayırma sonrası) */
  rememberAccount: (email: string, password: string) => Promise<void>;
  /** Kayıtlı (etkin olmayan) hesabı bu telefondan kaldırır */
  forgetAccount: (userId: string) => Promise<void>;
  /** Telefonun bildirim anahtarı alındıktan / değiştikten sonra diğer kayıtlı hesapları da bu anahtara bağlar */
  linkOtherAccounts: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);
const PLATFORM_KEY = 'okulpano.platformMode';

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<AuthValue['status']>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [server, setServer] = useState('');
  // Platform yöneticisi açılışta platform görünümündedir; okuluna geçince hatırlanır
  const [platformMode, setPlatformModeState] = useState(true);
  const [accounts, setAccounts] = useState<SavedAccount[]>([]);
  const [switching, setSwitching] = useState<SavedAccount | null>(null);
  const [loginEmail, setLoginEmail] = useState('');
  const activeEmail = useRef('');
  useEffect(() => {
    if (me) activeEmail.current = me.user.email;
  }, [me]);
  const updateAccounts = useCallback(async (fn: (list: SavedAccount[]) => SavedAccount[]) => {
    const next = fn(await loadAccounts());
    await saveAccounts(next);
    setAccounts(next);
    return next;
  }, []);

  const applyMe = useCallback((data: Me, preferred: string | null) => {
    setPushUser(data.user.id);
    setStorageUser(data.user.id);
    setMe(data);
    const pick =
      data.schools.find((s) => s.id === preferred) ?? data.schools.find((s) => s.id === data.lastSchoolId) ?? data.schools[0] ?? null;
    setSchoolId(pick?.id ?? null);
    setStatus('signedIn');
    return pick?.id ?? null;
  }, []);

  const loadMe = useCallback(
    async (preferred: string | null) => {
      const data = await api<Me>('/api/me');
      const picked = applyMe(data, preferred);
      startSaving(qc, `${session.server}|${data.user.id}`);
      await Promise.all([session.setSchool(picked), session.setMe(JSON.stringify(data))]);
      // Etkin hesap listede (yenileme anahtarı oturumda durur, listede tutulmaz)
      const list = await updateAccounts((l) => upsert(l, { ...accountMeta(data), server: session.server, refresh: null }));
      // Hesap geçişi yalnızca platform yöneticisine açık: başka telefonlarda önceden kaydedilmiş diğer hesaplar
      // kaldırılır, sunucudaki oturumları kapatılır ve bildirimleri bu telefona gelmez olur
      if (!switchAllowed(list, data.user.isSuperAdmin)) {
        const others = list.filter((a) => !(a.userId === data.user.id && a.server === session.server));
        if (others.length) {
          const token = await deviceToken().catch(() => null);
          for (const a of others) {
            if (a.refresh && token) await deviceAccount(a.server, a.refresh, 'unlink', token).catch(() => undefined);
            if (a.refresh) void fetch(`${a.server}/api/auth/logout`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: a.refresh }) }).catch(() => undefined);
            await setMuted(a.userId, false).catch(() => undefined);
          }
          await updateAccounts((l) => l.filter((a) => a.userId === data.user.id && a.server === session.server));
        }
      }
    },
    [applyMe, qc, updateAccounts],
  );

  useEffect(() => {
    session.onSignedOut(() => {
      void clearSaved();
      setLoginEmail(activeEmail.current);
      setMe(null);
      setStorageUser(null);
      setStatus('signedOut');
    });
    void (async () => {
      const [s, mode, saved] = await Promise.all([session.load(), storage.get(PLATFORM_KEY), loadAccounts()]);
      setAccounts(saved);
      setServer(s.server);
      setPlatformModeState(mode !== 'school');
      if (!s.hasSession || !s.server) return setStatus('signedOut');
      // Son bilinen kullanıcı bilgisiyle ekran hemen açılır; güncel bilgi arkada gelir (yetki değiştiyse ekran yenilenir)
      let cached: Me | null;
      try {
        cached = s.me ? (JSON.parse(s.me) as Me) : null;
      } catch {
        cached = null;
      }
      if (cached?.user && Array.isArray(cached.schools)) {
        // Son görülen ekran verileri de yüklenir: ekranlar sunucuyu (uykudan uyanıyor olabilir) beklemeden açılır
        await restoreQueries(qc, `${s.server}|${cached.user.id}`);
        applyMe(cached, s.schoolId);
      }
      try {
        await loadMe(s.schoolId);
      } catch {
        // Bağlantı yoksa saklanan bilgiyle devam edilir; oturum geçersizse (401) api() zaten çıkış yapar
        if (!cached) setStatus('signedOut');
      }
    })();
  }, [loadMe, applyMe, qc]);

  const value = useMemo<AuthValue>(() => {
    const school = me?.schools.find((s) => s.id === schoolId) ?? null;
    const can = (p: Permission) => Boolean(school?.permissions.includes(p));
    const role: AppRole =
      me?.user.isSuperAdmin && (platformMode || !school)
        ? 'platform'
        : school?.role === 'owner'
          ? 'owner'
          : school?.role === 'admin'
            ? 'admin'
            : // Öğretmen kaydı olan herkes görevi olsa da öğretmen görünümünde kalır (görevi alt menüde ve Menü'de);
              // editör görünümü yalnızca kadroda olmayan görevliler içindir (ör. memur). Kural panelle ortak.
              school && appView(school) === 'editor'
              ? 'editor'
              : 'teacher';
    return {
      status,
      me,
      school,
      server,
      can,
      isManager: MANAGER_PERMISSIONS.some(can),
      isTeacher: Boolean(school?.teacherId),
      role,
      setPlatformMode: async (on) => {
        setPlatformModeState(on);
        await storage.set(PLATFORM_KEY, on ? 'platform' : 'school');
        qc.clear();
      },
      reloadMe: async () => loadMe(schoolId),
      signIn: async (url, email, password) => {
        await session.setServer(url);
        setServer(session.server);
        const res = await login(email.trim().toLowerCase(), password);
        if (res.mfaToken) return res;
        await loadMe(null);
        return {};
      },
      signInWithCode: async (email, mfaToken, input) => {
        await loginMfa(email.trim().toLowerCase(), mfaToken, input);
        await loadMe(null);
      },
      signOut: async () => {
        const id = me?.user.id;
        if (id) await forgetUserAlarms(id);
        await clearHomeWidgets();
        await unregisterPush().catch(() => undefined);
        await clearSaved();
        await logout();
        if (id) await updateAccounts((list) => list.filter((a) => !(a.userId === id && a.server === session.server)));
        setLoginEmail('');
        qc.clear();
        setMe(null);
        setStorageUser(null);
        setStatus('signedOut');
      },
      accounts,
      switchAccount: async (userId) => {
        const target = accounts.find((a) => a.userId === userId);
        if (!target || target.userId === me?.user.id) return;
        if (!target.refresh) throw new Error('Bu hesabın oturumu kapanmış. Şifreyle yeniden giriş yapın.');
        setSwitching(target);
        // Önce hedef hesabın oturumu sunucuya sorulur (anahtar değişmez). Bağlantı yoksa hiçbir şeye dokunulmaz:
        // açık hesap açık kalır, hedef hesabın anahtarı da saklı kalır.
        try {
          await checkAccount(target.server, target.refresh);
        } catch (e) {
          setSwitching(null);
          if (e instanceof ApiError && e.status === 401) {
            await updateAccounts((list) => upsert(list, { ...target, refresh: null }));
            throw new Error('Bu hesabın oturumu kapanmış. Şifreyle yeniden giriş yapın.', { cause: e });
          }
          throw e;
        }
        // Arkada süren oturum yenilemesi bitmeden etkin hesabın anahtarı saklanmaz
        await session.settle();
        const current = me ? { ...accountMeta(me), server: session.server, refresh: session.refresh } : null;
        // Önceki hesabın bildirimleri bu telefona gelmeye devam eder (hesap başına ayar); yeni hesap da bağlanır
        await clearSaved();
        await updateAccounts((list) => {
          let next = current ? upsert(list, current) : list;
          next = upsert(next, { ...target, refresh: null });
          return next;
        });
        // Önce yeni hesabın anahtarı yerleşir, sonra önbellek temizlenir: açık ekranlar arada eski hesabın anahtarıyla
        // veri çekip (aynı okulda) yeni hesaba gösteremesin
        await qc.cancelQueries();
        await session.setServer(target.server);
        setServer(session.server);
        await session.setTokens(null, target.refresh);
        qc.clear();
        try {
          await loadMe(null);
          // Hesap yüklenirken başlamış istekler de atılır
          qc.removeQueries();
        } catch (e) {
          // Hesap açılamadıysa önceki hesaba dönülür. Hedefin anahtarı saklanır (arada yenilendiyse yenisi); yalnızca
          // sunucu oturumu reddettiyse boştur.
          await session.settle();
          const kept = session.refresh;
          await updateAccounts((list) => upsert(list, { ...target, refresh: kept }));
          if (current?.refresh) {
            await session.setServer(current.server);
            await session.setTokens(null, current.refresh);
            await loadMe(null).catch(() => undefined);
          }
          setSwitching(null);
          throw e instanceof Error ? e : new Error('Hesaba geçilemedi');
        }
        void registerForPush({ auto: true }).catch(() => undefined);
        // Yeni hesabın ana sayfası açılır; geçiş ekranı ana sayfanın bütün verileri gelene kadar kalır (kartlar tek tek
        // belirmez, sayfa tek seferde açılır). İnternet yavaşsa en çok 10 saniye beklenir.
        router.replace('/');
        await waitQueriesSettled(qc);
        setSwitching(null);
      },
      switching,
      loginEmail,
      addAccount: async (email = '') => {
        setLoginEmail(email);
        await session.settle();
        if (me) await updateAccounts((list) => upsert(list, { ...accountMeta(me), server: session.server, refresh: session.refresh }));
        await clearSaved();
        // Sunucudaki oturum kapatılmaz: hesap listede kalır, geri geçilebilir
        await session.setTokens(null, null);
        qc.clear();
        setMe(null);
        setStorageUser(null);
        setStatus('signedOut');
      },
      rememberAccount: async (email, password) => {
        const r = await loginOther(email, password);
        const meta = { userId: r.me.id, email: r.me.email, fullName: r.me.fullName, kind: r.me.isSuperAdmin ? ('platform' as const) : ('school' as const), detail: r.me.isSuperAdmin ? 'Platform yöneticisi' : '' };
        await updateAccounts((list) => upsert(list, { ...meta, server: session.server, refresh: r.refreshToken }));
        // Yeni kayıtlı hesabın bildirimleri de bu telefona gelir (kapatılmadıysa)
        const token = await deviceToken();
        if (token && !(await isMuted(r.me.id))) await deviceAccount(session.server, r.refreshToken, 'link', token).catch(() => undefined);
      },
      linkOtherAccounts: async () => {
        const token = await deviceToken();
        if (!token) return;
        for (const a of accounts) {
          if (a.userId === me?.user.id || !a.refresh || (await isMuted(a.userId))) continue;
          await deviceAccount(a.server, a.refresh, 'link', token).catch(() => undefined);
        }
      },
      forgetAccount: async (userId) => {
        const a = accounts.find((x) => x.userId === userId);
        if (!a || a.userId === me?.user.id) return;
        await forgetUserAlarms(a.userId);
        const token = await deviceToken();
        if (a.refresh && token) await deviceAccount(a.server, a.refresh, 'unlink', token).catch(() => undefined);
        await setMuted(a.userId, false);
        if (a.refresh) void fetch(`${a.server}/api/auth/logout`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: a.refresh }) }).catch(() => undefined);
        await updateAccounts((list) => list.filter((x) => !(x.userId === userId && x.server === a.server)));
      },
      selectSchool: async (id) => {
        setSchoolId(id);
        await session.setSchool(id);
        qc.clear();
        void api('/api/me/school', { method: 'PUT', body: { schoolId: id } }).catch(() => undefined);
      },
    };
  }, [status, me, schoolId, server, platformMode, loadMe, qc, accounts, updateAccounts, switching, loginEmail]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Kişinin okuldaki adı: öğretmen kaydı bağlıysa kadrodaki ünvanı (Müdür Yardımcısı, Uzman Öğretmen…),
 * değilse rolü ("Okul müdürü", "Müdür yardımcısı", "Öğretmen", "Editör")
 */
export function membershipLabel(s: SchoolAccess): string {
  if (s.teacherTitle) return s.teacherTitle;
  if (s.role === 'owner') return 'Okul müdürü';
  if (s.role === 'admin') return 'Müdür yardımcısı';
  // Kadroda olmayan kişi (ör. memur, içerik sorumlusu) panelde olduğu gibi "Editör"
  return s.teacherId ? 'Öğretmen' : 'Editör';
}

/** Hesap listesinde görünen bilgiler: platform hesabı ya da okul (ilk okul ve görevi) */
function accountMeta(data: Me): Omit<SavedAccount, 'server' | 'refresh'> {
  const own = data.schools.filter((s) => !s.support);
  return {
    userId: data.user.id,
    email: data.user.email,
    fullName: data.user.fullName,
    kind: data.user.isSuperAdmin ? 'platform' : 'school',
    detail: data.user.isSuperAdmin ? 'Platform yöneticisi' : own.map((s) => `${schoolFullName(s.name, s.schoolType)} · ${membershipLabel(s)}`).join(', '),
    // Hesap geçiş ekranında: okul adı (türüyle) ayrı satırda, altında ünvan ve branş
    ...(own[0]
      ? {
          school: schoolFullName(own[0].name, own[0].schoolType) + (own.length > 1 ? ` +${own.length - 1} okul` : ''),
          role: [membershipLabel(own[0]), own[0].teacherBranch].filter(Boolean).join(' · '),
        }
      : {}),
  };
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('AuthProvider eksik');
  return v;
}

/** Seçili okulun API yolu: /api/schools/:id/<resource> */
export function useSchoolPath(resource = ''): string {
  const { school } = useAuth();
  return `/api/schools/${school?.id ?? '_'}${resource ? `/${resource}` : ''}`;
}

/** Bütün istekler bitip 350 ms sessiz kalana kadar bekler (en az 700 ms, en çok `maxMs`) */
function waitQueriesSettled(qc: { isFetching: () => number }, maxMs = 10_000): Promise<void> {
  const start = Date.now();
  let quietSince = 0;
  return new Promise((resolve) => {
    const tick = () => {
      const now = Date.now();
      if (qc.isFetching() > 0) quietSince = 0;
      else if (!quietSince) quietSince = now;
      if ((quietSince && now - quietSince >= 350 && now - start >= 700) || now - start >= maxMs) return resolve();
      setTimeout(tick, 100);
    };
    tick();
  });
}
