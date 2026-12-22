import { schoolFullName, type Permission, type Role } from '@okulpano/shared';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, closeGate, lastRefresh, openGate, refreshSession, sessionEvents, setAccessToken } from './api.ts';
import { isIdle, KEEP_ALIVE_MS, LOCK_KEY, noteActivity, tellTabs } from './idle.ts';

export interface SchoolAccess {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  /** Okul türü (ayardan); ad her yerde türüyle yazılır */
  schoolType?: string | null;
  isActive: boolean;
  role: Role;
  permissions: Permission[];
  /** Bağlı öğretmen kaydı */
  teacherId?: string | null;
  /** Öğretmen kadrosundaki ünvan (Müdür Yardımcısı, Uzman Öğretmen…) */
  teacherTitle?: string | null;
  /** Meslek öğretmeni (branşı meslek alanı ya da işletme dersi var) */
  vocational?: boolean;
  /** Üyelik yok, okulun verdiği süreli destek erişimi (platform yöneticisi) */
  support?: boolean;
  /** Akıllı tahtaları yönetir: idare, "Ekranlar" yetkisi ya da tahta sorumlusu (Genel Ayarlar › Görevlendirmeler) */
  boardManager?: boolean;
  boardInstaller?: boolean;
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
  /** En son açılan okul (başka cihazda seçilmiş olabilir) */
  lastSchoolId: string | null;
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  school: SchoolAccess | null;
  schoolId: string;
  setSchoolId: (id: string) => void;
  can: (permission: Permission) => boolean;
  /** Kod gerekiyorsa oturum açılmaz, kod adımı için anahtar döner */
  login: (email: string, password: string) => Promise<{ mfaToken?: string }>;
  loginWithCode: (mfaToken: string, input: { code?: string; recoveryCode?: string; remember: boolean }) => Promise<void>;
  /** Yeni erişim anahtarıyla oturumu sürdürür (ör. iki adımlı doğrulama açıldıktan sonra) */
  adoptAccessToken: (token: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Hareketsizlikten kilitlendiyse kişinin adı (kilit ekranı gösterilir), değilse null */
  lockedName: string | null;
  unlock: (password: string) => Promise<void>;
  reloadMe: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

/**
 * Son girişte yazılan şifre yalnızca bellekte tutulur: "Kendi şifrenizi belirleyin" ekranı yeni şifrenin geçici
 * şifreden farklı olduğunu yazarken gösterebilsin diye. Sayfa yenilenince kaybolur (sunucu yine denetler).
 */
let lastLoginPassword: string | null = null;
export const loginPasswordHint = () => lastLoginPassword;
export const forgetLoginPassword = () => {
  lastLoginPassword = null;
};
/** Kişinin şifresinde geçerse kolay tahmin edilen bilgiler: ad, e-posta, okul adları */
export const passwordContext = (me: Me | null) => (me ? [me.user.fullName, me.user.email, ...me.schools.map((s) => schoolFullName(s.name, s.schoolType))] : []);

const SCHOOL_KEY = 'okulpano.admin.school';

function storedSchool(): string {
  try {
    return localStorage.getItem(SCHOOL_KEY) ?? '';
  } catch {
    return '';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [schoolId, setSchoolIdState] = useState(storedSchool);
  const [lockedName, setLockedName] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const meRef = useRef<Me | null>(null);
  useEffect(() => {
    meRef.current = me;
  }, [me]);

  const reloadMe = useCallback(async () => {
    const data = await api<Me>('/api/me');
    setMe(data);
    setSchoolIdState((current) =>
      data.schools.some((s) => s.id === current) ? current : (data.lastSchoolId ?? data.schools[0]?.id ?? ''),
    );
  }, []);

  useEffect(() => {
    // Sayfa yenilendiğinde çerezdeki oturumla sessizce giriş yap
    // Sekme kapalıyken süre dolduysa önce oturum kilitlenir; yenileme isteği kilit ekranını açar
    const start = isIdle() ? api('/api/auth/lock', { method: 'POST' }).catch(() => undefined) : Promise.resolve();
    start
      .then(() => refreshSession())
      .then((ok) => {
        if (!ok) return;
        noteActivity();
        return reloadMe();
      })
      .catch(() => setMe(null))
      .finally(() => setLoading(false));
  }, [reloadMe]);

  /** Çıkışta ve oturum bitince ekrandaki her şey temizlenir */
  const clearSession = useCallback(() => {
    lastLoginPassword = null;
    setAccessToken(null);
    openGate(false);
    setLockedName(null);
    setMe(null);
    queryClient.clear();
  }, [queryClient]);

  // Sunucu oturumu kilitli saydı
  useEffect(() => {
    const onLocked = (e: Event) => setLockedName((e as CustomEvent<string>).detail);
    sessionEvents.addEventListener('locked', onLocked);
    return () => sessionEvents.removeEventListener('locked', onLocked);
  }, []);

  // Hareketsizlik: 30 dakika işlem yapılmazsa ekran kilitlenir
  const signedIn = Boolean(me);
  useEffect(() => {
    if (!signedIn || lockedName !== null) return;
    const lock = (tell = true) => {
      // Ekran hemen kapanır; sunucu işareti ağ yavaşsa sonra yetişir (oturum zaten süresi dolunca kilitli sayılır)
      closeGate();
      setLockedName(meRef.current?.user.fullName ?? '');
      void api('/api/auth/lock', { method: 'POST' }).catch(() => undefined);
      if (tell) tellTabs('locked');
    };
    const onActivity = () => (isIdle() ? lock() : noteActivity());
    const tick = () => {
      if (isIdle()) lock();
      else if (Date.now() - lastRefresh() > KEEP_ALIVE_MS) void refreshSession();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LOCK_KEY && e.newValue?.startsWith('locked')) lock(false);
    };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
    for (const name of events) window.addEventListener(name, onActivity, { capture: true, passive: true });
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', tick);
    const timer = setInterval(tick, 15_000);
    return () => {
      for (const name of events) window.removeEventListener(name, onActivity, { capture: true });
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', tick);
      clearInterval(timer);
    };
  }, [signedIn, lockedName]);

  const unlock = useCallback(
    async (password: string) => {
      const res = await api<{ accessToken: string }>('/api/auth/unlock', { method: 'POST', body: { password } }).catch((err: unknown) => {
        // Oturum tamamen bitmiş (ör. şifre değişti): kilit yerine giriş ekranı açılır
        if (err instanceof ApiError && err.status === 401) clearSession();
        throw err;
      });
      noteActivity();
      setAccessToken(res.accessToken);
      openGate(true);
      if (!meRef.current) await reloadMe();
      setLockedName(null);
      tellTabs('open');
    },
    [reloadMe, clearSession],
  );

  // Kilit başka sekmede açılırsa bu sekme de açılır; orada çıkış yapıldıysa bu sekme de giriş ekranına döner
  useEffect(() => {
    if (lockedName === null) return;
    const onStorage = async (e: StorageEvent) => {
      if (e.key !== LOCK_KEY || !e.newValue) return;
      if (e.newValue.startsWith('out')) return clearSession();
      if (!e.newValue.startsWith('open') || !(await refreshSession())) return;
      openGate(true);
      if (!meRef.current) await reloadMe().catch(() => undefined);
      setLockedName(null);
    };
    const listener = (e: StorageEvent) => void onStorage(e);
    window.addEventListener('storage', listener);
    return () => window.removeEventListener('storage', listener);
  }, [lockedName, reloadMe, clearSession]);

  useEffect(() => {
    const onExpired = () => clearSession();
    sessionEvents.addEventListener('expired', onExpired);
    return () => sessionEvents.removeEventListener('expired', onExpired);
  }, [clearSession]);

  const setSchoolId = useCallback(
    (id: string) => {
      setSchoolIdState(id);
      try {
        localStorage.setItem(SCHOOL_KEY, id);
      } catch {
        /* yok say */
      }
      queryClient.removeQueries();
      // Başka cihazdan girişte de aynı okul açılsın
      void api('/api/me/school', { method: 'PUT', body: { schoolId: id } }).catch(() => undefined);
    },
    [queryClient],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api<{ accessToken?: string; mfaRequired?: boolean; mfaToken?: string }>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      lastLoginPassword = password;
      noteActivity();
      if (res.mfaRequired && res.mfaToken) return { mfaToken: res.mfaToken };
      setAccessToken(res.accessToken ?? null);
      await reloadMe();
      return {};
    },
    [reloadMe],
  );

  const loginWithCode = useCallback(
    async (mfaToken: string, input: { code?: string; recoveryCode?: string; remember: boolean }) => {
      const { accessToken } = await api<{ accessToken: string }>('/api/auth/mfa', { method: 'POST', body: { mfaToken, ...input } });
      noteActivity();
      setAccessToken(accessToken);
      await reloadMe();
    },
    [reloadMe],
  );

  const adoptAccessToken = useCallback(
    async (token: string) => {
      setAccessToken(token);
      queryClient.removeQueries();
      await reloadMe();
    },
    [reloadMe, queryClient],
  );

  const logout = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    tellTabs('out');
    clearSession();
  }, [clearSession]);

  const value = useMemo<AuthState>(() => {
    const school = me?.schools.find((s) => s.id === schoolId) ?? null;
    return {
      me,
      loading,
      school,
      schoolId: school?.id ?? '',
      setSchoolId,
      can: (p) => Boolean(school?.permissions.includes(p)),
      login,
      loginWithCode,
      adoptAccessToken,
      logout,
      lockedName,
      unlock,
      reloadMe,
    };
  }, [me, loading, schoolId, setSchoolId, login, loginWithCode, adoptAccessToken, logout, lockedName, unlock, reloadMe]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('AuthProvider eksik');
  return ctx;
}
