import { Dimensions, Platform } from 'react-native';

const android = Platform.OS === 'android';
/** O menor lado da tela inteira, em pontos: a mesma medida que o Android usa para dizer o que é um tablet. */
const TABLET = 600;
const { width, height } = Dimensions.get('screen');
const tablet = android ? Math.min(width, height) >= TABLET : Platform.OS === 'ios' && Platform.isPad;

/** O aparelho em uso, para os textos que falam dele. */
export const THIS_DEVICE = android ? (tablet ? 'tablet' : 'celular') : tablet ? 'iPad' : 'iPhone';

/** Onde se muda uma permissão, com o nome que o sistema dá. */
export const SETTINGS = android
  ? { name: 'Configurações', inside: 'nas Configurações', open: 'Abrir configurações' }
  : { name: 'Ajustes', inside: 'nos Ajustes', open: 'Abrir Ajustes' };

/**
 * Faixa da esquerda em que o arrasto puxa o menu lateral. No Android, o comecinho dela é do gesto de voltar do sistema, e o
 * menu precisa de uma faixa mais larga.
 */
export const DRAWER_EDGE = android ? 72 : 24;

/** A letra do Android (a Inter) é um pouco mais larga: vale para as colunas de largura fixa. */
export const LETTER_WIDTH = android ? 1.08 : 1;

/** Do Android 13 em diante, o sistema mostra embaixo da tela o que foi copiado. */
export const COPY_SHOWN_BY_SYSTEM = android && Number(Platform.Version) >= 33;

/** Sistema do aparelho, para o suporte e a lista de acessos. */
export const SYSTEM = android ? 'Android' : 'iOS';
