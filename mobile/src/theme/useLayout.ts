import { useSafeAreaFrame } from 'react-native-safe-area-context';

/** Larguras em que o arranjo muda. Abaixo delas estão todos os iPhones e o iPad dividido em partes estreitas. */
const WIDE = 700;
const DOCKED = 1000;

export interface Layout {
  /** Janela de iPad: a folha vira um cartão no meio da tela, e o que é curto fica lado a lado. */
  wide: boolean;
  /** O menu lateral fica sempre à vista, ao lado da tela: o iPad deitado e, em pé, só o de 13 polegadas. */
  docked: boolean;
}

/** Arranjo da tela pela largura da janela, que no iPad muda ao girar, dividir a tela ou redimensionar o app. */
export function useLayout(): Layout {
  const { width } = useSafeAreaFrame();
  return { wide: width >= WIDE, docked: width >= DOCKED };
}
