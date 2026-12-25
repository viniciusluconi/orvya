import type { ViewStyle } from 'react-native';
import type { Stop } from './gradient';

/** Na prévia do navegador, o degradê é o do CSS. */
export const gradient = (direction: string, ...stops: Stop[]) =>
  ({
    backgroundImage: `linear-gradient(${direction}, ${stops.map((stop) => (Array.isArray(stop) ? stop.join(' ') : String(stop))).join(', ')})`,
  }) as ViewStyle;
