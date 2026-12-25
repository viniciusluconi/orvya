// O app usa o código-fonte dos pacotes do web (tipos, validações, datas, cores e ícones) direto de frontend/packages,
// sem cópia. Eles não têm node_modules próprio quando só o app está instalado, então as dependências deles (zod e
// decimal.js) saem sempre de mobile/node_modules.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const packages = path.resolve(projectRoot, '../frontend/packages');
const aliases = require('./aliases.json');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [
  ...config.watchFolders,
  ...['shared', 'tokens', 'ui'].map((name) => path.join(packages, name)),
];

const sharedDependencies = /^(zod|decimal\.js)(\/|$)/;
const inPackages = (file) => file.startsWith(packages + path.sep);

/** No Android, as telas são desenhadas com as cores do tema de agora: veja src/android/dressed.ts. */
const source = path.join(projectRoot, 'src') + path.sep;
const undressed = ['theme', 'android/dressed', 'android/jsx'].map((name) => path.join(source, name));
const androidRuntimes = {
  'react/jsx-runtime': path.join(source, 'android/jsxRuntime.ts'),
  'react/jsx-dev-runtime': path.join(source, 'android/jsxDevRuntime.ts'),
};
const isDressed = (file) => file.startsWith(source) && !undressed.some((start) => file.startsWith(start));

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'android' && androidRuntimes[moduleName] && isDressed(context.originModulePath))
    return { type: 'sourceFile', filePath: androidRuntimes[moduleName] };
  const alias = aliases[moduleName];
  if (alias) return { type: 'sourceFile', filePath: path.resolve(projectRoot, alias) };
  if (inPackages(context.originModulePath) && sharedDependencies.test(moduleName))
    return context.resolveRequest(
      { ...context, originModulePath: path.join(projectRoot, 'package.json') },
      moduleName,
      platform,
    );
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
