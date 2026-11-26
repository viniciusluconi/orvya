import { forwardRef } from 'react';
import { SymbolIcon, type AppIconProps, type IconName } from '@orvya/ui/icons';

/**
 * Nome de um ícone do catálogo: o nome do app (como `angle-down`, `plus` ou `trash-alt`), desenhado pelo ícone de 20 × 20
 * do Fluent UI System Icons indicado em FLUENT (scripts/icons.mjs), como `chevron_down`, `add` e `delete`. O catálogo, só
 * com os ícones em uso, está em `ICON_PATHS` (Regular) e os desenhos cheios de `filled` (Filled), em `ICON_PATHS_FILLED`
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
