const { cp } = require('node:fs/promises');
const { join } = require('node:path');
const { withDangerousMod } = require('expo/config-plugins');

/** Leva assets/menus para o projeto do iPhone: um menu do sistema só mostra símbolos da Apple ou imagens que estejam nele. */
module.exports = (config) =>
  withDangerousMod(config, [
    'ios',
    async (mod) => {
      const { projectRoot, platformProjectRoot, projectName } = mod.modRequest;
      const target = join(platformProjectRoot, projectName, 'Images.xcassets');
      await cp(join(projectRoot, 'assets/menus'), target, { recursive: true });
      return mod;
    },
  ]);
