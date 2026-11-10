import icons from '../fa5-symbols.json';

export type SemanticIconName = keyof typeof icons;

/** Nome oficial, caractere e estilo (Regular ou Solid) da fonte Font Awesome Free 5.15.4. */
export interface FaGlyph { name: string; char: string; style: 'regular' | 'solid' }
/**
 * Nomes semânticos do app → catálogo Font Awesome Free 5.15.4.
 * Regular quando o ícone existe nesse estilo; Solid nos demais e sempre nos chevrons e no "fechar".
 * O site institucional segue com o catálogo 3.2.1 próprio (packages/ui/fa-symbols.json).
 * O teste de cobertura confere nomes, caracteres e estilos nos metadados oficiais instalados.
 */
export const FA_ICONS = icons as Record<SemanticIconName, FaGlyph>;
