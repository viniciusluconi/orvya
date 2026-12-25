const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const {
  AndroidConfig,
  withAndroidManifest,
  withAndroidStyles,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  withMainActivity,
  withMainApplication,
  withProjectBuildGradle,
} = require('expo/config-plugins');

/**
 * O que o projeto do Android tem de diferente do modelo do Expo:
 *   - celular só em pé; tablet e dobrável aberto, em qualquer posição;
 *   - nenhuma resposta do servidor em disco e nada em backup nem na passagem para um aparelho novo;
 *   - versão de teste (`-PorvyaTeste`), com outro identificador, que convive com o app da loja;
 *   - avisos do Firebase só quando o arquivo dele está na pasta, para o app montar também sem ele.
 */

function replace(contents, anchor, text, file) {
  if (!contents.includes(anchor))
    throw new Error(`O ${file} do Expo mudou: ajuste plugins/android.js ("${anchor.trim()}").`);
  return contents.replace(anchor, () => text);
}

const withManifest = (config) =>
  withAndroidManifest(config, (mod) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    application.$['android:fullBackupContent'] = '@xml/sem_backup';
    application.$['android:dataExtractionRules'] = '@xml/sem_transferencia';
    application.$['android:networkSecurityConfig'] = '@xml/rede';
    // Quem decide a posição é a MainActivity, pelo tamanho do aparelho.
    delete AndroidConfig.Manifest.getMainActivityOrThrow(mod.modResults).$['android:screenOrientation'];
    return mod;
  });

/** O azul da marca e os cantos do app no que é desenhado pelo sistema: perguntas, relógio, cursor. */
const APPEARANCE = {
  colorPrimary: '#2781F6',
  colorAccent: '#2781F6',
  dialogCornerRadius: '28dp',
  'android:dialogCornerRadius': '28dp',
  // Fundo das perguntas, no tom das folhas em cada tema, e a letra do app.
  colorBackgroundFloating: '@color/janela',
  'android:fontFamily': '@font/xml_inter',
  buttonBarButtonStyle: '@style/BotaoDePergunta',
};
const QUESTION_BUTTON = { 'android:textAllCaps': 'false', 'android:letterSpacing': '0' };
const withAppearance = (config) =>
  withAndroidStyles(config, (mod) => {
    for (const [name, value] of Object.entries(APPEARANCE))
      mod.modResults = AndroidConfig.Styles.assignStylesValue(mod.modResults, {
        add: true,
        parent: AndroidConfig.Styles.getAppThemeGroup(),
        name,
        value,
        targetApi: name === 'android:dialogCornerRadius' ? '28' : undefined,
      });
    for (const [name, value] of Object.entries(QUESTION_BUTTON))
      mod.modResults = AndroidConfig.Styles.assignStylesValue(mod.modResults, {
        add: true,
        parent: { name: 'BotaoDePergunta', parent: 'Widget.AppCompat.Button.ButtonBar.AlertDialog' },
        name,
        value,
      });
    return mod;
  });

const DOMAINS = ['root', 'file', 'database', 'sharedpref', 'external'];
const excluded = DOMAINS.map((domain) => `<exclude domain="${domain}" path="." />`);
const windowColor = (color) => `<resources>
  <color name="janela">${color}</color>
</resources>
`;
const RULES = {
  'main/res/values/janela.xml': windowColor('#FFFFFF'),
  'main/res/values-night/janela.xml': windowColor('#2C2C2E'),
  'main/res/xml/sem_backup.xml': `<full-backup-content>
  ${excluded.join('\n  ')}
</full-backup-content>
`,
  'main/res/xml/sem_transferencia.xml': `<data-extraction-rules>
  <cloud-backup>
    ${excluded.join('\n    ')}
  </cloud-backup>
  <device-transfer>
    ${excluded.join('\n    ')}
  </device-transfer>
</data-extraction-rules>
`,
  'main/res/xml/rede.xml': `<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
</network-security-config>
`,
  // Só na versão de teste: o servidor de mentira do emulador, que responde no próprio aparelho.
  'teste/res/xml/rede.xml': `<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">localhost</domain>
  </domain-config>
</network-security-config>
`,
  'teste/res/values/nome.xml': `<resources>
  <string name="app_name">Orvya teste</string>
</resources>
`,
};

const withResources = (config) =>
  withDangerousMod(config, [
    'android',
    async (mod) => {
      for (const [name, contents] of Object.entries(RULES)) {
        const file = join(mod.modRequest.platformProjectRoot, 'app/src', name);
        await mkdir(join(file, '..'), { recursive: true });
        await writeFile(file, `<?xml version="1.0" encoding="utf-8"?>\n${contents}`);
      }
      return mod;
    },
  ]);

const ORIENTATION = `
  /** Celular só em pé; tablet e dobrável aberto, em qualquer posição que a pessoa permitir. */
  private fun choosePosition() {
    val large = resources.configuration.smallestScreenWidthDp >= 600
    val wanted = if (large) ActivityInfo.SCREEN_ORIENTATION_FULL_USER else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    if (requestedOrientation != wanted) requestedOrientation = wanted
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    choosePosition()
  }
`;

const withPosition = (config) =>
  withMainActivity(config, (mod) => {
    let { contents } = mod.modResults;
    if (contents.includes('choosePosition')) return mod;
    const change = (anchor, text) => (contents = replace(contents, anchor, text, 'MainActivity'));
    change(
      'import android.os.Build\n',
      'import android.content.pm.ActivityInfo\nimport android.content.res.Configuration\nimport android.os.Build\n',
    );
    change(
      '    super.onCreate(null)\n  }\n',
      `    super.onCreate(null)\n    choosePosition()\n  }\n${ORIENTATION}`,
    );
    mod.modResults.contents = contents;
    return mod;
  });

const NO_CACHE = `    // As respostas da API têm dados de clientes: a rede do app não guarda nenhuma em disco.
    OkHttpClientProvider.setOkHttpClientFactory { OkHttpClientProvider.createClientBuilder().build() }
    File(cacheDir, "http-cache").deleteRecursively()
`;

const withoutDiskCache = (config) =>
  withMainApplication(config, (mod) => {
    let { contents } = mod.modResults;
    if (contents.includes('setOkHttpClientFactory')) return mod;
    const change = (anchor, text) => (contents = replace(contents, anchor, text, 'MainApplication'));
    change(
      'import com.facebook.react.PackageList\n',
      'import com.facebook.react.PackageList\nimport com.facebook.react.modules.network.OkHttpClientProvider\nimport java.io.File\n',
    );
    change('    super.onCreate()\n', `    super.onCreate()\n${NO_CACHE}`);
    mod.modResults.contents = contents;
    return mod;
  });

const HEAD = `// Versão de teste (-PorvyaTeste): outro identificador e outro nome, para conviver com o app da loja.
def testVersion = project.hasProperty('orvyaTeste')
def appId = testVersion ? 'net.orvya.android.teste' : 'net.orvya.android'
// O arquivo do Firebase não é versionado. Sem ele, ou sem este app dentro dele, o app monta e funciona sem avisos.
def firebaseFile = file('google-services.json')
if (firebaseFile.exists() && firebaseFile.text.contains("\\"$appId\\"")) {
    apply plugin: 'com.google.gms.google-services'
}

android {
    ndkVersion`;

const withBuild = (config) =>
  withAppBuildGradle(config, (mod) => {
    let { contents } = mod.modResults;
    if (contents.includes('orvyaTeste')) return mod;
    const change = (anchor, text) => (contents = replace(contents, anchor, text, 'app/build.gradle'));
    change('android {\n    ndkVersion', HEAD);
    change("applicationId 'net.orvya.android'", 'applicationId appId');
    // As telas de fundo (avisos) precisam do código do app sem nenhuma tela aberta: veja src/android/entry.ts.
    change(
      /entryFile = .*/.exec(contents)?.[0] ?? 'entryFile',
      'entryFile = file("../../src/android/entry.ts")',
    );
    change(
      'release {\n            // Caution!',
      `release {
            if (testVersion) sourceSets.release.res.srcDirs += 'src/teste/res'
            // Caution!`,
    );
    mod.modResults.contents = contents;
    return mod;
  });

const withFirebase = (config) =>
  withProjectBuildGradle(config, (mod) => {
    if (mod.modResults.contents.includes('google-services')) return mod;
    const anchor = "    classpath('com.android.tools.build:gradle')\n";
    mod.modResults.contents = replace(
      mod.modResults.contents,
      anchor,
      `${anchor}    classpath('com.google.gms:google-services:4.4.4')\n`,
      'build.gradle',
    );
    return mod;
  });

const PROPERTIES = { 'org.gradle.jvmargs': '-Xmx4096m -XX:MaxMetaspaceSize=1024m' };
const withProperties = (config) =>
  withGradleProperties(config, (mod) => {
    for (const item of mod.modResults)
      if (item.type === 'property' && PROPERTIES[item.key]) item.value = PROPERTIES[item.key];
    return mod;
  });

module.exports = (config) =>
  [
    withManifest,
    withAppearance,
    withResources,
    withPosition,
    withoutDiskCache,
    withBuild,
    withFirebase,
    withProperties,
  ].reduce((next, change) => change(next), config);
