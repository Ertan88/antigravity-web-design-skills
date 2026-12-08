// Kod denetimi: web (panel, pano), sunucu, ortak paketler ve mobil uygulama.
// Tip bilgisi kullanılmaz (hızlı kalsın); tip hataları `npm run typecheck` ile yakalanır.
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      'mobile/android/**',
      'mobile/ios/**',
      'mobile/.expo/**',
      'mobile/public/**',
      'tahta/**',
      'tv/**',
      'apps/api/drizzle/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      // Kullanılmayanlar TypeScript'te zaten hata (noUnusedLocals); burada yalnızca "_" ile başlayanlara izin verilir
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  {
    files: ['apps/admin/**/*.{ts,tsx}', 'apps/display/**/*.{ts,tsx}', 'packages/**/*.{ts,tsx}', 'mobile/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // Expo ve Metro: yapılandırma dosyaları CommonJS, görseller require ile yüklenir
    files: ['mobile/**/*.{js,ts,tsx}'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
