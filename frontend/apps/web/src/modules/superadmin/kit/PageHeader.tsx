import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from '@orvya/ui/icons';
import { cn } from '@orvya/ui/lib/utils';

/**
 * Cabeçalho das páginas do painel: título grande à esquerda e os botões da página à direita, dentro do conteúdo
 * (o cabeçalho fixo do shell fica só com a pesquisa e o menu do usuário).
 */
export function AdminPageHeader({ title, subtitle, actions, back, className }: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  /** Volta para a listagem de origem (páginas de detalhe). */
  back?: { to: string; label: string };
  className?: string;
}) {
  return (
    <div className={cn('mb-6 min-w-0', className)}>
      {back && <BackLink to={back.to} label={back.label} />}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="m-0 font-heading text-[length:var(--size-sa-title)] leading-[var(--size-sa-title-line)] font-semibold [overflow-wrap:anywhere]">{title}</h1>
          {subtitle && <p className="mt-1 mb-0 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground no-underline hover:text-foreground">
      <ArrowLeft size={16} aria-hidden />
      {label}
    </Link>
  );
}

/**
 * Cabeçalho das páginas de detalhe: avatar ou ícone, nome, selos, linha de dados e as ações principais. O título
 * da página continua sendo o `h1` (nome da entidade).
 */
export function DetailHeader({ media, title, badges, meta, alert, actions }: {
  media: ReactNode;
  title: ReactNode;
  badges?: ReactNode;
  meta?: ReactNode;
  /** Situação que exige atenção (suspenso, excluído). */
  alert?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section aria-label="Resumo" className="mb-6 flex flex-wrap items-start gap-5 rounded-lg border border-border bg-background p-6">
      {media}
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="m-0 font-heading text-2xl font-semibold [overflow-wrap:anywhere]">{title}</h1>
          {badges}
        </div>
        {meta && <p className="mt-1 mb-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{meta}</p>}
        {alert && <p className="mt-1 mb-0 text-sm text-destructive">{alert}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </section>
  );
}
