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
 * Ação principal do cabeçalho das páginas, como o "Adicionar contatos" do HubSpot: pílula no fundo primário com o nome da
 * ação (`label` ou `text`, ex.: "Adicionar contato"), sem o "+" e, quando abre um menu, com a seta para baixo depois do
 * texto (17/12/2026, pedido do dono; antes, "+" na frente em todas). `withText` mostra só o texto e a seta (o
 * "Adicionar" do cabeçalho do app, que não é de uma página).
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
        title={title ?? name}
        size={size === 'xs' || size === 'icon-xs' ? 'xs' : size === 'lg' || size === 'icon-lg' ? 'lg' : 'sm'}
        data-add-action=""
        // Seta de 16 px só quando o botão abre um menu; as ações diretas (formulário, cadastro) ficam só com o texto.
        iconRight={
          props['aria-haspopup'] ? <Icon name="angle-down" aria-hidden className="size-4!" /> : undefined
        }
        {...props}
      >
        {name}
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
