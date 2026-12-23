import * as LocalAuthentication from 'expo-local-authentication';
import { storage } from './storage';

/** Bloqueio do app com Face ID ou Touch ID, opcional, por aparelho. */
const KEY = 'bloqueio-biometrico';

export type BiometricLabel = 'Face ID' | 'Touch ID';

export const biometricLock = {
  enabled: () => storage.get<boolean>(KEY) === true,
  set: (value: boolean) => (value ? storage.set(KEY, true) : storage.remove(KEY)),
};

/** Nome do recurso deste aparelho; `null` sem o recurso ou sem rosto ou digital cadastrados. */
export async function biometricLabel(): Promise<BiometricLabel | null> {
  if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync()))
    return null;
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
  return result.success || result.error === 'passcode_not_set';
}
