import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/.next/**', '**/.next-dev/**', '**/next-env.d.ts', 'playwright-report/**', 'test-results/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-restricted-syntax': ['error',
        { selector: "MemberExpression[object.name='localStorage']", message: 'localStorage não é banco de dados (regra do projeto).' },
        { selector: "MemberExpression[object.name='sessionStorage']", message: 'sessionStorage não é banco de dados (regra do projeto).' }],
    },
  },
  {
    files: ['apps/web/**/*.tsx', 'apps/web/**/*.ts'],
    rules: {
      'no-restricted-properties': ['error', { object: 'process', property: 'env', message: 'Use lib/env.ts (somente servidor).' }],
    },
  },
  { files: ['apps/web/lib/**', 'apps/web/middleware.ts', 'apps/web/next.config.ts', 'apps/web/app/**/actions.ts'], rules: { 'no-restricted-properties': 'off' } },
);
