const { withAppDelegate } = require('expo/config-plugins');

const ANCHOR = '    let delegate = ReactNativeDelegate()\n';
const SETUP = `    // As respostas da API têm dados de clientes: o iOS não guarda nenhuma em disco.
    URLCache.shared.removeAllCachedResponses()
    URLCache.shared = URLCache(memoryCapacity: 0, diskCapacity: 0)

`;

/** Desliga o cache de rede do iOS, que gravaria as respostas do servidor em Library/Caches. */
module.exports = (config) =>
  withAppDelegate(config, (mod) => {
    const { contents } = mod.modResults;
    if (contents.includes('URLCache.shared')) return mod;
    if (!contents.includes(ANCHOR))
      throw new Error('O AppDelegate do Expo mudou: ajuste plugins/sem-cache-em-disco.js.');
    mod.modResults.contents = contents.replace(ANCHOR, SETUP + ANCHOR);
    return mod;
  });
