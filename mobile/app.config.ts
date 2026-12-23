import type { ExpoConfig } from 'expo/config';

/**
 * Configuração do app. O projeto nativo do iPhone fica versionado em ios/ e é gerado daqui com
 * `npx expo prebuild --platform ios`: mudou algo desta página (permissão, ícone, biblioteca nativa), gere de novo e
 * confira o resultado antes de versionar.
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

const config: ExpoConfig = {
  name: 'Orvya',
  slug: 'orvya',
  version: VERSION,
  scheme: 'orvya',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  backgroundColor: '#FFFFFF',
  icon: './assets/imagens/icone.png',
  ios: {
    bundleIdentifier: 'net.orvya.ios',
    buildNumber: BUILD,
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
      // Barras e folhas planas, como o web, também no iOS 26.
      UIDesignRequiresCompatibility: true,
      UISupportedInterfaceOrientations: [PORTRAIT],
      'UISupportedInterfaceOrientations~ipad': ALL_ORIENTATIONS,
      LSApplicationQueriesSchemes: ['whatsapp', 'tel', 'mailto', 'webcal'],
    },
  },
  // Prévia no navegador, só para desenvolvimento.
  web: { output: 'single', bundler: 'metro' },
  plugins: [
    'expo-router',
    [
      'expo-font',
      {
        fonts: ['Light', 'Regular', 'Medium', 'SemiBold', 'Italic'].map(
          (style) => `./assets/fontes/Inter-${style}.ttf`,
        ),
      },
    ],
    [
      'expo-splash-screen',
      {
        image: './assets/imagens/abertura.png',
        imageWidth: 96,
        resizeMode: 'contain',
        backgroundColor: '#FFFFFF',
      },
    ],
    ['expo-build-properties', { ios: { deploymentTarget: '17.0' } }],
    ['expo-secure-store', { faceIDPermission: FACE_ID }],
    ['expo-local-authentication', { faceIDPermission: FACE_ID }],
    [
      'expo-image-picker',
      { photosPermission: PHOTOS, cameraPermission: CAMERA, microphonePermission: false },
    ],
    'expo-apple-authentication',
    'expo-notifications',
    'expo-web-browser',
    'expo-image',
    'expo-sharing',
    '@react-native-community/datetimepicker',
    './plugins/sem-cache-em-disco.js',
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
};

export default config;
