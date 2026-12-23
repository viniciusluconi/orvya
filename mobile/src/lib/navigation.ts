import { router } from 'expo-router';

/** Volta uma tela; sem tela anterior (abertura por aviso), vai para o Início. */
export function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/inicio');
}
