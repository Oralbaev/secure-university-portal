const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
  { ignores: ['upload/**', 'coverage/**'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,cjs}'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'commonjs',
      globals: globals.node,
    },
    rules: {
      'no-unused-vars': ['error', { args: 'none' }],
    },
  },
  {
    files: ['modules/**/*.js'],
    rules: {
      'no-restricted-properties': ['error', {
        object: 'process',
        property: 'env',
        message: 'Read settings through the shared backend config.',
      }],
    },
  },
];
