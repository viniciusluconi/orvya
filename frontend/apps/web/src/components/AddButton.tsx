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
 * Ação principal do cabeçalho das páginas: o "+" no fundo primário, só com o ícone (16/12/2026; antes, o texto e, com
 * menu, a seta), sempre o primeiro botão das ações. O nome vai para a dica e para o leitor de tela (`label` ou `text`).
 * `withText` mantém o texto e a seta (o "Adicionar" do cabeçalho do app, que não é de uma página).
 */
export const AddActionButton = forwardRef<
  HTMLButtonElement,
  Omit<ButtonProps, 'icon' | 'iconRight' | 'children'> & { text: string; label?: string; withText?: boolean }
>(function AddActionButton({ text, label, withText, size, title, ...props }, ref) {
  if (!withText) {
    const name = label ?? text;
    return (
      <Button
        ref={ref}
        aria-label={name}
        title={title ?? name}
        size={size === 'xs' ? 'icon-xs' : size === 'lg' ? 'icon-lg' : 'icon-sm'}
        {...props}
      >
        <Icon name="plus" aria-hidden />
      </Button>
    );
  }
  return (
    <Button
      ref={ref}
      aria-label={label}
      title={title}
      size={size}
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
