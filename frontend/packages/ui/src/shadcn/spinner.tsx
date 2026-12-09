import { LoaderCircle } from '@orvya/ui/icons';
import { cn } from 'cn';

// Sem tamanho próprio: segue o contexto como os demais ícones (o do botão, no lugar do ícone dele) ou fica em 18 px.
// Só o desenho, decorativo por padrão: quem anuncia o carregamento é o `Spinner` de `@orvya/ui` (rótulo em pt-BR e
// `role="status"`) ou o `aria-busy` do controle que o contém, sem um segundo "status" aninhado.
function Spinner({ className, ...props }: React.ComponentProps<typeof LoaderCircle>) {
  return (
    <LoaderCircle
      data-slot="spinner"
      aria-hidden
      className={cn('animate-spin motion-reduce:animate-none', className)}
      {...props}
    />
  );
}

export { Spinner };
