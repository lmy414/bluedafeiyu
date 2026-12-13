import js from '@eslint/js';
import astro from 'eslint-plugin-astro';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const browserAndNode = { ...globals.browser, ...globals.node };

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.astro/**',
      '**/.build/**',
      '**/.cache/**',
      '**/coverage/**',
      'apps/web/public/**',
      'tests/quality/fixtures/**',
      '**/*.min.js',
      'pnpm-lock.yaml',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...astro.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
    },
    rules: {
      'no-console': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'prefer-const': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrors: 'none',
          ignoreRestSiblings: true,
        },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    files: ['**/*.{js,cjs,mjs,ts,tsx,astro}'],
    languageOptions: { globals: browserAndNode },
  },
  {
    files: ['apps/api/**/*.{ts,tsx}', 'packages/shared/**/*.{ts,tsx}', 'scripts/**/*.{ts,mjs,js}'],
    languageOptions: { globals: globals.node },
  },
);
