import { router } from 'expo-router';

/** Volta uma tela; sem tela anterior (abertura por aviso), vai para a Agenda, a tela inicial. */
export function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/agenda');
}
