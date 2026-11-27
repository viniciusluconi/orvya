import { forwardRef } from 'react';
import { SymbolIcon, type AppIconProps, type IconName } from '@orvya/ui/icons';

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
