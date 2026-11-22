import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { IconButton, Logo } from '@orvya/ui';
import { BookOpen, ExternalLink, Menu, Newspaper } from '@orvya/ui/icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@orvya/ui/shadcn/dropdown-menu';
import { cn } from '@orvya/ui/lib/utils';
import { api } from '@/lib/api';
import { siteUrl } from '@/lib/siteLinks';
import { PublicNews } from './PublicNews';
import './PublicLayout.css';

/** A versão vem da instalação em execução e acompanha as alterações do painel. */
function PublicVersion() {
  const { data } = useQuery({
    queryKey: ['public', 'version'],
    queryFn: ({ signal }) => api.get<{ version: string }>('/version', undefined, { signal }),
    staleTime: 60_000,
    retry: false,
  });
  return data?.version ? <span>Versão {data.version}</span> : null;
}

/** Estrutura comum das telas de acesso, com navegação, formulário e notícias da plataforma. */
export function PublicLayout({ children, below, accountLink, wide }: { children: ReactNode; below?: ReactNode; accountLink?: ReactNode; wide?: boolean }) {
  return (
    <div className="public-page">
      <header className="public-header">
        <nav aria-label="Atalhos de acesso">
          <DropdownMenu>
            <DropdownMenuTrigger asChild><IconButton label="Menu de acesso" className="public-menu-trigger"><Menu /></IconButton></DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="public-access-menu">
              <DropdownMenuItem asChild><Link to="/login">Entrar no Orvya</Link></DropdownMenuItem>
              <DropdownMenuItem asChild><Link to="/forgot-password">Recuperar senha</Link></DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild><a href={siteUrl('/termos')} target="_blank" rel="noreferrer">Termos de Uso</a></DropdownMenuItem>
              <DropdownMenuItem asChild><a href={siteUrl('/privacidade')} target="_blank" rel="noreferrer">Política de Privacidade</a></DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="public-shortcuts">
            <a href={siteUrl('/ajuda')} target="_blank" rel="noreferrer"><BookOpen size="xs" /><span>Central de <strong>ajuda</strong></span></a>
            <a href="#noticias"><Newspaper size="xs" />Notícias</a>
          </div>
        </nav>
        {accountLink && <p className="public-account-link">{accountLink}</p>}
      </header>
      <main className="public-main">
        <div className={cn('public-access', wide && 'public-access-wide')}>
          <Link to="/login" aria-label="Orvya, ir para o login" className="public-logo"><Logo width={272} tone="white" /></Link>
          <div className="public-form">
            {children}
            {below && <div className="text-center text-sm text-muted-foreground [&_a]:text-primary-text [&_a]:hover:underline">{below}</div>}
          </div>
        </div>
      </main>
      <PublicNews />
      <footer className="public-footer">
        <a href={siteUrl()} target="_blank" rel="noreferrer">Site do Orvya<ExternalLink size="xs" /></a>
        <PublicVersion />
      </footer>
    </div>
  );
}

/** Classes compartilhadas pelas páginas públicas. */
export const publicStyles = {
  /** Título centralizado do formulário. */
  title: 'm-0 text-center font-heading text-2xl font-normal tracking-tight text-balance sm:text-3xl',
  /** Texto de apoio centralizado. */
  text: 'm-0 text-center text-[length:var(--text-xs)] leading-relaxed text-muted-foreground',
  /** Links de texto com realce no hover e no foco por teclado. */
  link: 'underline-offset-4 hover:underline focus-visible:underline',
  /** Aviso legal abaixo do formulário. */
  legal: 'm-0 text-center text-xs leading-snug text-muted-foreground [&_a]:text-primary-text [&_a]:no-underline [&_a]:underline-offset-4 [&_a]:transition-colors [&_a]:hover:text-primary-text-hover [&_a]:hover:underline [&_a]:focus-visible:underline',
};
