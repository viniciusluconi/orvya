import { FieldSeparator } from '@orvya/ui/shadcn/field';
import { cn } from '@orvya/ui/lib/utils';

/** Links das telas de conta com a cor de ação do tema público e sublinhado no hover e no foco por teclado. */
const linkStyles = '[&_a]:font-medium [&_a]:text-primary-text [&_a]:underline-offset-4 [&_a]:hover:text-primary-text-hover [&_a]:hover:underline [&_a]:focus-visible:underline';

/** Classes compartilhadas pelas telas de conta. */
export const accountStyles = {
  /** Título da etapa (font-heading). */
  title: 'm-0 font-heading text-2xl font-normal tracking-tight text-balance sm:text-3xl',
  /** Texto de apoio logo abaixo do título. */
  lead: 'm-0 text-base leading-relaxed text-muted-foreground',
  /** Texto curto de rodapé do formulário (e-mail da conta, contagem do reenvio). */
  note: 'm-0 text-sm leading-relaxed text-muted-foreground',
  /** Aviso legal (Termos de Uso e Política de Privacidade), em texto pequeno como no login. */
  legal: cn('m-0 text-center text-xs leading-snug text-muted-foreground', linkStyles),
  /** Link de navegação centralizado abaixo do formulário ("Voltar ao login"). */
  centerLink: cn('m-0 text-center text-sm', linkStyles),
  /** Ações em texto (reenviar, alterar, voltar), sem a altura dos botões. */
  textAction: 'h-auto px-0 py-1 text-sm font-medium underline-offset-4 hover:underline focus-visible:underline',
};

/** Contador da etapa ("2 / 3"); o leitor de tela ouve "Etapa 2 de 3". */
export function StepCount({ current, total }: { current: number; total: number }) {
  return (
    <p className="m-0 text-xs font-medium text-muted-foreground tabular-nums" data-slot="step-count">
      <span className="sr-only">Etapa {current} de {total}</span>
      <span aria-hidden="true">{current} / {total}</span>
    </p>
  );
}

/** Separador "OU" entre a forma principal e as alternativas, o mesmo no login, no cadastro, na senha e no convite. */
export function OrSeparator() {
  return <FieldSeparator className="my-0">OU</FieldSeparator>;
}
