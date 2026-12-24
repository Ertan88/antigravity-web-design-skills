import '@fontsource-variable/plus-jakarta-sans';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App.tsx';
import { ToastProvider } from './components/Toast.tsx';
import { ConfirmHost } from './components/confirm.tsx';
import { IdleLock } from './components/IdleLock.tsx';
import { ErrorBoundary, reloadOnce } from './components/ErrorBoundary.tsx';
import { ApiError } from './lib/api.ts';
import { AuthProvider } from './lib/auth.tsx';
import { applyTheme, currentTheme } from './lib/theme.ts';
import { startResponsiveTables } from './lib/responsiveTables.ts';
import '@okulpano/slides/slides.css';
import './index.css';

// Sayfa çizilmeden tema uygulanır (açılışta beyaz parlama olmasın)
applyTheme(currentTheme());
// Telefonda liste tabloları kart olarak gösterilir (masaüstü değişmez)
startResponsiveTables();
// Yeni sürümden sonra eski sekme sayfa dosyasını bulamazsa panel bir kez kendiliğinden yenilenir
window.addEventListener('vite:preloadError', (e) => {
  if (reloadOnce()) e.preventDefault();
});

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

/*
 * Boş ders ve nöbet yerleri (cover-day) sunucuda bu kayıtlardan hesaplanır. Biri değişince (izin ekleme ya da onaylama,
 * nöbet, ders programı, tatil vb.) Boş Ders Görevleri sayfası, menü rozeti ve Genel Bakış bandı da yenilenir.
 */
const COVER_SOURCES = new Set(['leaves', 'duties', 'timetable', 'classes', 'teachers', 'holidays', 'bell-schedules', 'bell-overrides']);
queryClient.getQueryCache().subscribe((e) => {
  if (e.type !== 'updated' || e.action.type !== 'invalidate') return;
  const [school, resource] = e.query.queryKey;
  if (school && COVER_SOURCES.has(String(resource))) void queryClient.invalidateQueries({ queryKey: [school, 'cover-day'] });
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter basename="/admin">
            {/* Menünün dışında (giriş ekranı, menünün kendisi) oluşan hatalar için son güvence */}
            <ErrorBoundary>
              <App />
            </ErrorBoundary>
            <ConfirmHost />
            <IdleLock />
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
