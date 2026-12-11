// ESLint config — legacy format (eslint 8.57; flat config is opt-in for v8).
// Project rule: strict TypeScript, no `any` (matches app.ts header).
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
  },
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended'],
  env: {
    es2022: true,
    browser: true,
    node: true,
  },
  rules: {
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/no-unused-vars': [
      'error',
      {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        destructuredArrayIgnorePattern: '^_',
      },
    ],
  },
  ignorePatterns: [
    'dist/',
    'node_modules/',
    'scripts/__pycache__/',
    'tickets/__pycache__/',
    '*.cjs',
  ],
};
