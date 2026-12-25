const { join, sep } = require('node:path');
const resolve = require('react-native-reanimated/jest/resolver.js');

const source = join(__dirname, '../../src') + sep;
const undressed = ['theme', 'android/dressed', 'android/jsx'].map((name) => join(source, name));
const runtimes = {
  'react/jsx-runtime': join(source, 'android/jsxRuntime.ts'),
  'react/jsx-dev-runtime': join(source, 'android/jsxDevRuntime.ts'),
};

/** A mesma troca de metro.config.js: as telas usam os componentes pintados. */
module.exports = (request, options) => {
  const from = options.basedir + sep;
  const dressed = from.startsWith(source) && !undressed.some((start) => from.startsWith(start));
  // Na pasta android/, só os dois arquivos da troca ficam de fora, e eles não têm JSX.
  return dressed && runtimes[request] && !from.startsWith(join(source, 'android') + sep)
    ? runtimes[request]
    : resolve(request, options);
};
