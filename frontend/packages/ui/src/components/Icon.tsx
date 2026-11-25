import { forwardRef } from 'react';
import { SymbolIcon, type AppIconProps, type IconName } from '@orvya/ui/icons';

/**
 * Nome de um ícone do catálogo: o nome do arquivo no pacote Light do Orvya, como `angle-down`, `plus` ou `trash-alt`,
 * ou, com prefixo, no Phosphor (`ph-trend-up`) e no Fluent (`fl-mail-checkmark`), para o que o pacote não tem, e na
 * Font Awesome 4 (`fa4-exclamation`), quando o dono pede o desenho da v4 sem trocar o ícone de mesmo nome. O
 * catálogo, só com os ícones em uso, está em `ICON_PATHS`, e os desenhos cheios de `filled`, em `ICON_PATHS_FILLED`
 * (src/icon-paths.ts, gerado por scripts/icons.mjs).
 */
export type { IconName };
export interface IconProps extends AppIconProps {
  name: IconName;
}

/**
 * Ícone do app. Sem `size`, segue o contexto (botão, menu, campo, menu lateral) ou usa `sm` (18 px), o tamanho junto de
 * texto de 14 px; fora desses contextos, escolha o degrau pelo papel (`xs`, `sm`, `md`, `lg`, `xl`, `2xl`).
 */
export const Icon = forwardRef<HTMLSpanElement, IconProps>(function Icon({ name, ...props }, ref) {
  return <SymbolIcon {...props} ref={ref} name={name} data-icon={name} />;
});
