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
  {
    // Tasarım belirteçleri (KURALLAR 3.7): telefonda 11–21 arası yazı boyutu yalnızca `font` ölçeğinden gelir
    files: ['mobile/app/**/*.tsx', 'mobile/src/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "Property[key.name='fontSize'] Literal[value>=11][value<=21]",
          message: 'Yazı boyutu ölçekten gelir: font.xs, font.sm, font.md, font.base, font.lg, font.xl (src/theme.ts).',
        },
        {
          selector: "JSXOpeningElement[name.name='T'] > JSXAttribute[name.name='size'] Literal[value>=11][value<=21]",
          message: 'Yazı boyutu ölçekten gelir: <T size={font.md}> (src/theme.ts).',
        },
      ],
    },
  },
  {
    // Tasarım belirteçleri (KURALLAR 3.7): panelde köşeli parantezle renk ve 10/11/13 px yazı boyutu yazılmaz
    files: ['apps/admin/src/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Literal[value=/\\[#[0-9a-fA-F]{3,8}\\]/], TemplateElement[value.raw=/\\[#[0-9a-fA-F]{3,8}\\]/]',
          message: 'Sabit renk yerine index.css içindeki renk adı kullanılır (ör. bg-tile-sun, dark:bg-night-amber).',
        },
        {
          selector: 'Literal[value=/text-\\[(10|11|13)px\\]/], TemplateElement[value.raw=/text-\\[(10|11|13)px\\]/]',
          message: 'text-[10px], text-[11px], text-[13px] yerine text-3xs, text-2xs, text-xs-plus kullanılır.',
        },
      ],
    },
  },
);
