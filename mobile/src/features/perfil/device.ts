import { Platform } from 'react-native';
import type { IconName } from '@/components/Icon';

/** O aparelho em uso, para os textos que falam dele. */
export const THIS_DEVICE = Platform.OS === 'ios' && Platform.isPad ? 'iPad' : 'iPhone';

// A ordem importa: o Edge e o Opera também se dizem Chrome, e o Chrome também se diz Safari.
const BROWSERS: [RegExp, string][] = [
  [/Edg(?:A|iOS)?\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/(?:Firefox|FxiOS)\//, 'Firefox'],
  [/(?:Chrome|CriOS)\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/Windows/, 'Windows'],
  [/Android/, 'Android'],
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Mac OS X/, 'Mac'],
  [/Linux/, 'Linux'],
];
const find = (list: [RegExp, string][], agent: string) => list.find(([pattern]) => pattern.test(agent))?.[1];

/** De onde a pessoa entrou, a partir do que o aparelho informou: "App Orvya no iPhone 15", "Chrome no Windows". */
export function describeDevice(userAgent: string | null): { name: string; icon: IconName } {
  const agent = userAgent ?? '';
  const system = find(SYSTEMS, agent);
  if (agent.startsWith('Orvya/')) {
    // O nome do modelo pode ter parênteses: "iPad Air 11-inch (M2)".
    const model = /\(((?:iPhone|iPad)[^;]*);/.exec(agent)?.[1];
    return { name: `App Orvya no ${model ?? system ?? 'iPhone'}`, icon: 'mobile' };
  }
  const icon = system && ['Android', 'iPhone', 'iPad'].includes(system) ? 'mobile' : 'desktop';
  const browser = find(BROWSERS, agent);
  if (!browser && !system) return { name: 'Aparelho não identificado', icon };
  return { name: system ? `${browser ?? 'Navegador'} no ${system}` : (browser ?? 'Navegador'), icon };
}
