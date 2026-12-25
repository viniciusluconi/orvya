const { defineConfig } = require('eslint/config');
const expo = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expo,
  { ignores: ['ios/*', 'android/*', 'modules/*/android/*', 'dist/*', 'build/*', '.expo/*', 'expo-env.d.ts'] },
  {
    files: ['scripts/**', 'simulador/**', '*.config.js', 'test/android/resolver.js'],
    languageOptions: { globals: { __dirname: 'readonly', Buffer: 'readonly', process: 'readonly' } },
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
        {
          selector: 'Property[key.name=/^(?:fontSize|lineHeight|fontWeight)$/] > Literal',
          message: 'Use um papel de texto de @/theme: `variant` do Text ou `typography`.',
        },
        {
          selector:
            'MemberExpression[property.name=/^(?:toReversed|toSorted|toSpliced|ListFormat|RelativeTimeFormat|PluralRules|Segmenter)$/], CallExpression[callee.name="structuredClone"], MemberExpression[object.name=/^(?:Object|Map)$/][property.name="groupBy"]',
          message: 'O motor de JavaScript do iPhone pode não ter este recurso: use o equivalente antigo.',
        },
      ],
      'no-console': 'error',
    },
  },
]);
