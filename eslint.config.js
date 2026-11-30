import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', 'playwright-report/**', 'test-results/**', 'spikes/**', '**/*.d.ts', '.firebase/**', '.build/**', 'ext-dev/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node, chrome: 'readonly' } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-imports': ['error', { paths: [{ name: 'firebase/ai', message: 'Only packages/ai/src/firebase-client.ts may import firebase/ai (CLAUDE.md hard rule).' }] }],
      'no-eval': 'error',
      'no-new-func': 'error',
    },
  },
  { files: ['packages/ai/src/firebase-client.ts', 'packages/ai/test/firebase-client.test.ts'], rules: { 'no-restricted-imports': 'off' } },
  { files: ['**/test/**', '**/*.test.ts', '**/*.test.tsx', 'tests/**'], rules: { '@typescript-eslint/no-explicit-any': 'off', '@typescript-eslint/no-non-null-assertion': 'off' } },
);
