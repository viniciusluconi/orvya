import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';
import { hideFromRecents } from './recents';
import { storage } from './storage';

/** Bloqueio do app com Face ID ou Touch ID, opcional, por aparelho. */
const KEY = 'bloqueio-biometrico';

/** No Android, um aparelho pode ter os dois, e quem escolhe é a pessoa, na pergunta do sistema. */
export type BiometricLabel = 'Face ID' | 'Touch ID' | 'biometria';

/** O nome a usar quando o aparelho não diz qual é o recurso dele. */
export const ANY_BIOMETRICS: BiometricLabel = Platform.OS === 'android' ? 'biometria' : 'Face ID';

export const biometricLock = {
  enabled: () => storage.get<boolean>(KEY) === true,
  set: (value: boolean) => {
    if (value) storage.set(KEY, true);
    else storage.remove(KEY);
    hideFromRecents(value);
  },
};

/** Nome do recurso deste aparelho; `null` sem o recurso ou sem rosto ou digital cadastrados. */
export async function biometricLabel(): Promise<BiometricLabel | null> {
  if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync()))
    return null;
  if (Platform.OS === 'android') return 'biometria';
  const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
  return types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION) ? 'Face ID' : 'Touch ID';
}

/** Pede o rosto, a digital ou, na falta deles, o código do aparelho. */
export async function confirmIdentity(reason: string): Promise<boolean> {
  const result = await LocalAuthentication.authenticateAsync({
    promptMessage: reason,
    cancelLabel: 'Cancelar',
    fallbackLabel: 'Usar código',
  });
  // Sem código no aparelho (retirado depois), não há o que pedir: o bloqueio nunca mais abriria.
  return result.success || result.error === (Platform.OS === 'android' ? 'not_enrolled' : 'passcode_not_set');
}
