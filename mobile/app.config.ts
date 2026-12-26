import type { ExpoConfig } from 'expo/config';

/**
 * Configuração do app. Os projetos nativos ficam versionados em ios/ e android/ e são gerados daqui com
 * `npx expo prebuild --platform ios` (ou `android`): mudou algo desta página (permissão, ícone, biblioteca nativa), gere de
 * novo e confira o resultado antes de versionar.
 *
 * A versão e o build do envio vêm do workflow, que consulta o App Store Connect e usa números maiores que os últimos.
 */
const VERSION = process.env.ORVYA_APP_VERSION || '2.0.0';
const BUILD = process.env.ORVYA_APP_BUILD || '1';

const PORTRAIT = 'UIInterfaceOrientationPortrait';
const ALL_ORIENTATIONS = [
  PORTRAIT,
  'UIInterfaceOrientationPortraitUpsideDown',
  'UIInterfaceOrientationLandscapeLeft',
  'UIInterfaceOrientationLandscapeRight',
];

const FACE_ID = 'O Orvya usa o Face ID para proteger o acesso aos dados do escritório.';
const PHOTOS =
  'O Orvya usa suas fotos para anexar imagens a processos e atividades e para a foto do seu perfil.';
const CAMERA =
  'O Orvya usa a câmera para fotografar documentos dos processos e das atividades e a foto do seu perfil.';

/** A fonte do app web, com os três pesos do tema. O iPhone usa a dele. */
const INTER = {
  fontFamily: 'Inter',
  fontDefinitions: [
    [400, '400Regular/Inter_400Regular'],
    [500, '500Medium/Inter_500Medium'],
    [600, '600SemiBold/Inter_600SemiBold'],
    [700, '700Bold/Inter_700Bold'],
  ].map(([weight, file]) => ({
    weight: Number(weight),
    path: `./node_modules/@expo-google-fonts/inter/${file}.ttf`,
  })),
};

const config: ExpoConfig = {
  name: 'Orvya',
  slug: 'orvya',
  version: VERSION,
  scheme: 'orvya',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  icon: './assets/imagens/icone.png',
  ios: {
    bundleIdentifier: 'net.orvya.ios',
    buildNumber: BUILD,
    // Sempre claro, mesmo com o aparelho no escuro, a pedido do dono. O Android acompanha o tema do aparelho.
    userInterfaceStyle: 'light',
    // O app publicado aceita iPad, e a App Store recusa uma atualização que deixe de aceitar.
    supportsTablet: true,
    icon: {
      light: './assets/imagens/icone.png',
      dark: './assets/imagens/icone-escuro.png',
      tinted: './assets/imagens/icone-monocromatico.png',
    },
    usesAppleSignIn: true,
    config: { usesNonExemptEncryption: false },
    entitlements: { 'aps-environment': 'production' },
    infoPlist: {
      CFBundleDevelopmentRegion: 'pt-BR',
      CFBundleLocalizations: ['pt-BR'],
      UISupportedInterfaceOrientations: [PORTRAIT],
      'UISupportedInterfaceOrientations~ipad': ALL_ORIENTATIONS,
      LSApplicationQueriesSchemes: ['whatsapp', 'tel', 'mailto', 'webcal'],
    },
  },
  android: {
    package: 'net.orvya.android',
    versionCode: Number(BUILD),
    adaptiveIcon: {
      foregroundImage: './assets/imagens/android/simbolo.png',
      monochromeImage: './assets/imagens/android/simbolo.png',
      backgroundColor: '#2781F6',
    },
    allowBackup: false,
    predictiveBackGestureEnabled: false,
    softwareKeyboardLayoutMode: 'resize',
    permissions: ['android.permission.POST_NOTIFICATIONS', 'android.permission.CAMERA'],
    // Vêm das bibliotecas, e o app não usa: as fotos e os arquivos chegam pelos seletores do sistema.
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.RECORD_AUDIO',
      'android.permission.SYSTEM_ALERT_WINDOW',
    ],
    // Links do Orvya abertos no aparelho: infra/nginx/well-known/assetlinks.json confirma o app da loja.
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [{ scheme: 'https', host: 'app.orvya.net', pathPrefix: '/app' }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  // Prévia no navegador, só para desenvolvimento.
  web: { output: 'single', bundler: 'metro' },
  plugins: [
    'expo-router',
    [
      'expo-splash-screen',
      {
        image: './assets/imagens/abertura.png',
        imageWidth: 96,
        resizeMode: 'contain',
        backgroundColor: '#FFFFFF',
        dark: { backgroundColor: '#000000' },
      },
    ],
    [
      'expo-build-properties',
      // Android 8.0, o mesmo mínimo do app já publicado: a loja recusaria uma atualização para quem ficou de fora.
      { ios: { deploymentTarget: '17.0' }, android: { minSdkVersion: 26, targetSdkVersion: 36 } },
    ],
    ['expo-font', { android: { fonts: [INTER] } }],
    ['expo-secure-store', { faceIDPermission: FACE_ID, configureAndroidBackup: false }],
    ['expo-local-authentication', { faceIDPermission: FACE_ID }],
    [
      'expo-image-picker',
      { photosPermission: PHOTOS, cameraPermission: CAMERA, microphonePermission: false },
    ],
    'expo-apple-authentication',
    ['expo-notifications', { icon: './assets/imagens/android/aviso.png', color: '#2781F6' }],
    'expo-web-browser',
    'expo-image',
    'expo-sharing',
    '@react-native-community/datetimepicker',
    './plugins/icones-dos-menus.js',
    './plugins/sem-cache-em-disco.js',
    './plugins/android.js',
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
};

export default config;
