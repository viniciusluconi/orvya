import { createContext, use, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { shadesOf, type Color, type Scheme } from './themed';

const SchemeContext = createContext<Scheme>('light');

/** Acompanha o tema do aparelho, para as partes que o sistema não troca sozinho. */
export function SchemeProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  return <SchemeContext value={scheme}>{children}</SchemeContext>;
}

export const useScheme = () => use(SchemeContext);

/** Dá a cor já escolhida para o tema de agora: os desenhos em SVG e o tom do vidro não aceitam a que troca sozinha. */
export function useShade() {
  const scheme = useScheme();
  return (color: Color) => shadesOf(color)[scheme];
}
