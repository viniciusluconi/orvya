import { DynamicColorIOS, Platform } from 'react-native';
import type { Color } from './themed';

/** Cor do sistema com uma versão por tema. A do Android está em dynamicColor.android.ts. */
export const dynamicColor = (light: string, dark: string): Color =>
  Platform.OS === 'ios' ? (DynamicColorIOS({ light, dark }) as Color) : light;
