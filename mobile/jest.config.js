const preset = require('jest-expo/ios/jest-preset');
const aliases = require('./aliases.json');

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Os testes rodam o mesmo código do app: com o React Compiler, que o preset não liga.
const [source, [babel, options]] = Object.entries(preset.transform).find(([, value]) => Array.isArray(value));
const transform = {
  [source]: [babel, { ...options, caller: { ...options.caller, supportsReactCompiler: true } }],
};

/** Testes do app na variante de iOS. Os pacotes do web entram pela fonte, como no Metro. */
module.exports = {
  preset: 'jest-expo/ios',
  resolver: 'react-native-reanimated/jest/resolver.js',
  roots: ['<rootDir>/src', '<rootDir>/test'],
  transform,
  setupFilesAfterEnv: ['<rootDir>/test/preparo.ts'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    ...Object.fromEntries(
      Object.entries(aliases).map(([name, file]) => [`^${escape(name)}$`, `<rootDir>/${file}`]),
    ),
    '^zod$': '<rootDir>/node_modules/zod',
    '^decimal\\.js$': '<rootDir>/node_modules/decimal.js',
  },
  testTimeout: 40_000,
  // Os pacotes do web ficam fora desta pasta e não têm node_modules próprio.
  modulePaths: ['<rootDir>/node_modules'],
  testPathIgnorePatterns: ['/node_modules/', '/ios/', '<rootDir>/test/android/'],
};
