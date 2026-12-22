const { defineConfig } = require('eslint/config');
const expo = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expo,
  { ignores: ['ios/*', 'android/*', 'dist/*', 'build/*', '.expo/*', 'expo-env.d.ts'] },
  {
    files: ['scripts/**', 'simulador/**', '*.config.js'],
    languageOptions: { globals: { Buffer: 'readonly', process: 'readonly' } },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/theme/**'],
    rules: {
      // Cores, fontes e medidas saem do tema (src/theme), que lê packages/tokens.
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Literal[value=/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/]',
          message: 'Use as cores de @/theme (packages/tokens).',
        },
      ],
      'no-console': 'error',
    },
  },
]);
