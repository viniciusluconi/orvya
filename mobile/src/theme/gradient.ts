import type { ViewStyle } from 'react-native';
import type { Color } from './themed';

/** Cor de um degradê e, se não for a das pontas, onde ela fica ("70%"). */
export type Stop = Color | [color: Color, position: string];

/** Degradê de fundo. Em lista, e não em texto: só assim ele aceita as cores que mudam com o tema. */
export const gradient = (direction: string, ...stops: Stop[]): ViewStyle => ({
  backgroundImage: [
    {
      type: 'linear-gradient',
      direction,
      colorStops: stops.map((stop) =>
        Array.isArray(stop) ? { color: stop[0], positions: [stop[1]] } : { color: stop },
      ),
    },
  ],
});
