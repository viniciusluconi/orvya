import { DynamicColorIOS, Platform } from 'react-native';
import type { Color } from './themed';

/** Cor do sistema com uma versão por tema. No Android, que ainda não tem o app, vale a clara. */
export const dynamicColor = (light: string, dark: string): Color =>
  Platform.OS === 'ios' ? (DynamicColorIOS({ light, dark }) as Color) : light;
