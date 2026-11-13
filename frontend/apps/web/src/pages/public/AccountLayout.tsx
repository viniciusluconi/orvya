import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CircleAlertIcon } from '@orvya/ui/icons';
import { HEADER_LOGO_WIDTH, Logo } from '@orvya/ui';
import { Alert, AlertDescription } from '@orvya/ui/shadcn/alert';
import { FieldSeparator } from '@orvya/ui/shadcn/field';
import { cn } from '@orvya/ui/lib/utils';
import { PublicVersion } from '@/layouts/PublicLayout';

/**
 * Página limpa das sequências de conta (cadastro e recuperação de senha) e dos documentos legais, no padrão do teste
 * grátis do odsign: logo e atalho para entrar no topo e o conteúdo numa coluna central (`wide`: 720 px, para leitura).
 * As etapas de dados e de código do cadastro aparecem num cartão sobre o app desfocado (`SignupStage`).
 */
export function AccountPage({ aside, children, version, wide }: { aside?: ReactNode; children: ReactNode; version?: boolean; wide?: boolean }) {
  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-border px-4 sm:px-8">
        <Link to="/login" aria-label="Orvya: ir para o login" className="shrink-0 rounded-md">
          <Logo width={HEADER_LOGO_WIDTH} />
        </Link>
        {aside && <p className={cn('m-0 text-right text-sm text-muted-foreground', linkStyles)}>{aside}</p>}
      </header>
      <main className={cn('mx-auto flex w-full flex-1 flex-col gap-6 px-4 pt-12 pb-16 sm:pt-20', wide ? 'max-w-[752px]' : 'max-w-[432px]')}>{children}</main>
      {version && <footer className="flex shrink-0 justify-center px-4 pb-4"><PublicVersion /></footer>}
    </div>
  );
}

/** Links de texto das telas de conta: Azul Profundo, sublinhado no hover e no foco por teclado. */
const linkStyles = '[&_a]:font-medium [&_a]:text-primary-text [&_a]:underline-offset-4 [&_a]:hover:text-primary-text-hover [&_a]:hover:underline [&_a]:focus-visible:underline';

/** Classes compartilhadas pelas telas de conta. */
export const accountStyles = {
  /** Título da etapa (font-heading). */
  title: 'm-0 font-heading text-2xl font-semibold tracking-tight text-balance sm:text-3xl',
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

/** Separador "OU" entre a forma principal e as alternativas, como no login. */
export function OrSeparator() {
  return <FieldSeparator className="my-0">OU</FieldSeparator>;
}

/** Falha que não pertence a um campo (envio do SMS, limite de tentativas, convite inválido). */
export function ErrorNotice({ children }: { children: ReactNode }) {
  return (
    <Alert role="note" variant="destructive">
      <CircleAlertIcon />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}
