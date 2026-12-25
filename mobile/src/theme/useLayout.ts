import { Dimensions, Platform } from 'react-native';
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

/** Os botões de fechar, reduzir e ampliar do iPadOS 26, com a folga deles. */
const WINDOW_CONTROLS = 72;

interface Area {
  width: number;
  height: number;
}

/** Espaço dos botões da janela: só existem do iPadOS 26 em diante, com o app menor que a tela. */
export const controlsSpace = (iPadOS: number | null, window: Area, screen: Area) =>
  iPadOS !== null && iPadOS >= 26 && (window.width < screen.width - 1 || window.height < screen.height - 1)
    ? WINDOW_CONTROLS
    : 0;

const IPAD_OS =
  Platform.OS === 'ios' && Platform.isPad ? Number.parseInt(String(Platform.Version), 10) : null;

/**
 * Espaço no canto de cima, à esquerda, para os botões da janela, quando o app não ocupa a tela toda do iPad. As barras do
 * sistema já o deixam; o cabeçalho das abas e o menu lateral, que são do app, precisam deixar.
 */
export const useWindowControls = () => controlsSpace(IPAD_OS, useSafeAreaFrame(), Dimensions.get('screen'));
