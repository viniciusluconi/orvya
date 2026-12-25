const base = require('./jest.config.js');
const preset = require('jest-expo/android/jest-preset');

const [source, [babel, options]] = Object.entries(preset.transform).find(([, value]) => Array.isArray(value));

const ONLY_IPHONE = [
  'src/components/(Calendar|DateFields|Header|Illustration|RichText|Surface)\\.test',
  'src/lib/(api|files)\\.test',
  'src/theme/nativeStyles\\.test',
  'telas/(acesso-bloqueio|atividades-formulario|configuracoes-assistente|navegacao|notificacoes-avisos)\\.test',
  'telas/(perfil|perfil-avisos|processos-andamentos|suporte)\\.test',
];

/** Os mesmos testes na variante do Android, com os componentes pintados do jeito que o Metro os monta. */
module.exports = {
  ...base,
  // Só destes: os textos, os controles e as cores do próprio iPhone. O que o Android tem no lugar está em test/android.
  testPathIgnorePatterns: ['/node_modules/', '/ios/', ...ONLY_IPHONE],
  preset: 'jest-expo/android',
  resolver: '<rootDir>/test/android/resolver.js',
  transform: {
    [source]: [babel, { ...options, caller: { ...options.caller, supportsReactCompiler: true } }],
  },
  setupFilesAfterEnv: [...base.setupFilesAfterEnv, '<rootDir>/test/android/preparo.ts'],
};
