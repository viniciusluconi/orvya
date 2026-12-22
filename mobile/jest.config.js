const aliases = require('./aliases.json');

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Testes do app na variante de iOS. Os pacotes do web entram pela fonte, como no Metro. */
module.exports = {
  preset: 'jest-expo/ios',
  resolver: 'react-native-reanimated/jest/resolver.js',
  roots: ['<rootDir>/src', '<rootDir>/test', '<rootDir>/scripts'],
  setupFilesAfterEnv: ['<rootDir>/test/preparo.ts'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    ...Object.fromEntries(
      Object.entries(aliases).map(([name, file]) => [`^${escape(name)}$`, `<rootDir>/${file}`]),
    ),
    '^zod$': '<rootDir>/node_modules/zod',
    '^decimal\\.js$': '<rootDir>/node_modules/decimal.js',
  },
  // Os pacotes do web ficam fora desta pasta e não têm node_modules próprio.
  modulePaths: ['<rootDir>/node_modules'],
  testPathIgnorePatterns: ['/node_modules/', '/ios/'],
};
