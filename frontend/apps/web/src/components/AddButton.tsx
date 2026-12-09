import { forwardRef } from 'react';
import { Button, Icon, type ButtonProps } from '@orvya/ui';

/**
 * Ação de adicionar das páginas: rótulo visível que descreve a função, sem ícone.
 * Serve também de gatilho de menu, com o mesmo comportamento das ações diretas.
 */
export const AddButton = forwardRef<
  HTMLButtonElement,
  Omit<ButtonProps, 'icon' | 'iconRight' | 'children'> & { label: string }
>(function AddButton({ label, title, className, variant = 'default', size = 'sm', ...props }, ref) {
  // `title` (ex.: motivo de estar desabilitado) substitui a dica; o nome acessível continua sendo o rótulo.
  return (
    <AddActionButton
      ref={ref}
      text={label}
      label={label}
      title={title ?? label}
      variant={variant}
      size={size === 'icon-sm' ? 'sm' : size === 'icon-xs' ? 'xs' : size === 'icon-lg' ? 'lg' : size}
      className={className}
      {...props}
    />
  );
});

/**
 * Ação principal do cabeçalho das páginas: fundo primário e texto, sem ícone. Como gatilho de `Dropdown` ganha o
 * chevron de 20 px; sem menu, é ação direta. `label` detalha o nome acessível quando o texto é genérico ("Adicionar").
 */
export const AddActionButton = forwardRef<
  HTMLButtonElement,
  Omit<ButtonProps, 'icon' | 'iconRight' | 'children'> & { text: string; label?: string }
>(function AddActionButton({ text, label, ...props }, ref) {
  return (
    <Button
      ref={ref}
      aria-label={label}
      // Seta de 16 px (cerca de 10 px de desenho), a mesma do botão do perfil no cabeçalho (desde 26/11/2026).
      iconRight={
        props['aria-haspopup'] ? <Icon name="angle-down" aria-hidden className="size-4!" /> : undefined
      }
      {...props}
    >
      {text}
    </Button>
  );
});
