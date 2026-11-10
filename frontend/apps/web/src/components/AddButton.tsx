import { forwardRef } from 'react';
import { Button, Icon, type ButtonProps } from '@orvya/ui';

/**
 * Ação de adicionar das páginas: ícone "+" e rótulo visível que descreve a função.
 * Serve também de gatilho de menu, com o mesmo comportamento das ações diretas.
 */
export const AddButton = forwardRef<HTMLButtonElement, Omit<ButtonProps, 'icon' | 'iconRight' | 'children'> & { label: string }>(function AddButton(
  { label, title, className, variant = 'default', size = 'default', ...props }, ref,
) {
  // `title` (ex.: motivo de estar desabilitado) substitui a dica; o nome acessível continua sendo o rótulo.
  return (
    <AddActionButton ref={ref} text={label} label={label} title={title ?? label} variant={variant} size={size === 'icon' ? 'default' : size === 'icon-sm' ? 'sm' : size === 'icon-xs' ? 'xs' : size === 'icon-lg' ? 'lg' : size} className={className} {...props} />
  );
});

/**
 * Ação principal do cabeçalho das páginas: fundo primário, "+" de 16 px e texto. Como gatilho de `Dropdown` ganha o
 * chevron de 20 px; sem menu, é ação direta. `label` detalha o nome acessível quando o texto é genérico ("Adicionar").
 */
export const AddActionButton = forwardRef<HTMLButtonElement, Omit<ButtonProps, 'icon' | 'iconRight' | 'children'> & { text: string; label?: string }>(function AddActionButton(
  { text, label, ...props }, ref,
) {
  return (
    <Button
      ref={ref}
      aria-label={label}
      icon={<Icon name="add" size={16} className="size-4" aria-hidden />}
      iconRight={props['aria-haspopup'] ? <Icon name="keyboard_arrow_down" size={20} className="size-5" aria-hidden /> : undefined}
      {...props}
    >
      {text}
    </Button>
  );
});
