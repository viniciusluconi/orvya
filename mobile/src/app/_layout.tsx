import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { stackHeaderOptions } from '@/components/Header';
import { LockScreen } from '@/components/LockScreen';
import { ToastProvider } from '@/components/Toast';
import { AuthProvider, useAuthState, viewOf } from '@/lib/auth';
import { connectQueryManagers } from '@/lib/query';

void SplashScreen.preventAutoHideAsync();

// No iPhone as fontes já vêm no app; a prévia no navegador precisa carregá-las.
const WEB_FONTS: Record<string, number> =
  Platform.OS === 'web'
    ? {
        'Inter-Light': require('../../assets/fontes/Inter-Light.ttf'),
        'Inter-Regular': require('../../assets/fontes/Inter-Regular.ttf'),
        'Inter-Medium': require('../../assets/fontes/Inter-Medium.ttf'),
        'Inter-SemiBold': require('../../assets/fontes/Inter-SemiBold.ttf'),
        'Inter-Italic': require('../../assets/fontes/Inter-Italic.ttf'),
      }
    : {};

export default function RootLayout() {
  const [fontsReady] = useFonts(WEB_FONTS);
  useEffect(() => connectQueryManagers(), []);
  if (!fontsReady) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <KeyboardProvider>
          <AuthProvider>
            <ToastProvider>
              <StatusBar style="dark" />
              <RootNavigator />
              <LockScreen />
            </ToastProvider>
          </AuthProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/** Mostra só as telas que a situação do acesso permite; mudou a situação, a pilha troca sozinha. */
function RootNavigator() {
  const state = useAuthState();
  const view = viewOf(state);
  const loading = state.status === 'loading';
  useEffect(() => {
    if (!loading) void SplashScreen.hideAsync();
  }, [loading]);
  return (
    <Stack screenOptions={{ ...stackHeaderOptions, headerShown: false, animation: 'fade' }}>
      <Stack.Protected guard={view === 'opening'}>
        <Stack.Screen name="index" />
      </Stack.Protected>
      <Stack.Protected guard={view === 'app'}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      <Stack.Protected guard={view === 'signedOut'}>
        <Stack.Screen name="entrar" />
        <Stack.Screen name="recuperar-senha" options={{ animation: 'default' }} />
      </Stack.Protected>
      <Stack.Protected guard={view === 'restricted'}>
        <Stack.Screen name="acesso-restrito" />
      </Stack.Protected>
    </Stack>
  );
}
