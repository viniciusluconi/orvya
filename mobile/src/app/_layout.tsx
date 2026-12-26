import { DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { setBackgroundColorAsync } from 'expo-system-ui';
import { useEffect, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ConnectionNotice } from '@/components/ConnectionNotice';
import { stackHeaderOptions } from '@/components/Header';
import { LockScreen } from '@/components/LockScreen';
import { ScreenError } from '@/components/ScreenError';
import { ToastProvider } from '@/components/Toast';
// Já na abertura, antes das telas de dentro: a sessão pode terminar sem elas, e os avisos deste iPhone param junto.
import '@/features/notificacoes/push';
import { AuthProvider, useAuthState, viewOf } from '@/lib/auth';
import { connectQueryManagers } from '@/lib/query';
import { colors, SchemeProvider, useScheme, useShade } from '@/theme';

/** Falha ao desenhar uma tela não derruba o app: vale para todas as telas, também as das pilhas de dentro. */
export const unstable_settings = { screenErrorBoundary: ScreenError };

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  useEffect(() => connectQueryManagers(), []);
  return (
    <GestureHandlerRootView style={styles.root}>
      <SchemeProvider>
        <SystemTheme>
          <SafeAreaProvider>
            <KeyboardProvider>
              <AuthProvider>
                <ToastProvider>
                  <RootNavigator />
                  <ConnectionNotice />
                  <LockScreen />
                </ToastProvider>
              </AuthProvider>
            </KeyboardProvider>
          </SafeAreaProvider>
        </SystemTheme>
      </SchemeProvider>
    </GestureHandlerRootView>
  );
}

/** Leva o tema do aparelho ao que não é tela do app: a barra do iPhone, o relógio e o fundo da janela, atrás das folhas. */
function SystemTheme({ children }: { children: ReactNode }) {
  const dark = useScheme() === 'dark';
  const shade = useShade();
  const background = shade(colors.background);
  useEffect(() => void setBackgroundColorAsync(background), [background]);
  return (
    <ThemeProvider
      value={{
        ...DefaultTheme,
        dark,
        colors: {
          primary: shade(colors.action),
          background,
          card: background,
          text: shade(colors.text),
          border: shade(colors.border),
          notification: colors.danger,
        },
      }}
    >
      <StatusBar style={dark ? 'light' : 'dark'} />
      {children}
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.background } });

/** Tela de cada situação do acesso. Sem dizer qual, o roteador abriria a de nome mais curto entre as liberadas. */
const HOME = {
  opening: 'index',
  signedOut: 'entrar',
  app: '(app)',
  restricted: 'acesso-restrito',
} as const;

/** Mostra só as telas que a situação do acesso permite; mudou a situação, a pilha troca sozinha. */
function RootNavigator() {
  const state = useAuthState();
  const view = viewOf(state);
  // Quem teve a sessão encerrada vai direto à entrada, com o aviso; quem chega ou sai vê a apresentação.
  const arriving = state.status === 'signedOut' && !state.expired;
  const home = arriving ? 'boas-vindas' : HOME[view];
  const loading = state.status === 'loading';
  useEffect(() => {
    if (!loading) void SplashScreen.hideAsync();
  }, [loading]);
  return (
    <Stack screenOptions={{ ...stackHeaderOptions, headerShown: false, animation: 'fade' }}>
      <Stack.Protected guard={view === 'opening'} redirectTo={home}>
        <Stack.Screen name="index" />
      </Stack.Protected>
      <Stack.Protected guard={view === 'app'} redirectTo={home}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      <Stack.Protected guard={view === 'signedOut'} redirectTo={home}>
        <Stack.Screen name="boas-vindas" />
        <Stack.Screen name="entrar" options={{ animation: 'default' }} />
      </Stack.Protected>
      <Stack.Protected guard={view === 'restricted'} redirectTo={home}>
        <Stack.Screen name="acesso-restrito" />
      </Stack.Protected>
      {/* Também para quem já entrou: definir a primeira senha e excluir a conta sem lembrar a senha passam por aqui. */}
      <Stack.Screen name="recuperar-senha" options={{ animation: 'default' }} />
    </Stack>
  );
}
