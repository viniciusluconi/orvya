import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { IconButton, Logo, LogoSymbol } from '@orvya/ui';
import { BookOpen, ExternalLink, Menu, Newspaper } from '@orvya/ui/icons';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@orvya/ui/shadcn/dropdown-menu';
import { cn } from '@orvya/ui/lib/utils';
import { api } from '@/lib/api';
import { siteUrl } from '@/lib/siteLinks';
import { MobileMenuButton, MobileNavigation, useMobileMenu } from './MobileNavigation';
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

/**
 * Estrutura comum das telas de acesso, com navegação, formulário e notícias da plataforma, no tema claro do app: fundo
 * branco, logo no azul da marca e os mesmos campos, botões, menus e painéis das telas internas.
 */
export function PublicLayout({ children, below, accountLink, wide }: { children: ReactNode; below?: ReactNode; accountLink?: ReactNode; wide?: boolean }) {
  const menu = useMobileMenu();
  const accessLinks = [
    <Link key="login" to="/login">Entrar no Orvya</Link>,
    <Link key="password" to="/forgot-password">Recuperar senha</Link>,
  ];
  const legalLinks = [
    <a key="terms" href={siteUrl('/termos')} target="_blank" rel="noreferrer">Termos de Uso</a>,
    <a key="privacy" href={siteUrl('/privacidade')} target="_blank" rel="noreferrer">Política de Privacidade</a>,
  ];
  // O site fica no fim dos atalhos do cabeçalho (desde 26/11/2026; antes, no rodapé); no celular, no menu de acesso.
  const siteLink = <a key="site" className="public-site-link" href={siteUrl()} target="_blank" rel="noreferrer">Site do Orvya<ExternalLink size="xs" /></a>;
  return (
    <div className="public-page">
      <a className="skip-link" href="#conteudo">Pular para o conteúdo</a>
      <header className="public-header">
        <nav aria-label="Atalhos de acesso">
          {menu.mobile
            ? <MobileMenuButton controls="public-navigation" label="Menu de acesso" open={menu.open} onClick={() => menu.setOpen(!menu.open)} />
            : <DropdownMenu>
              <DropdownMenuTrigger asChild><IconButton label="Menu de acesso"><Menu /></IconButton></DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {accessLinks.map(link => <DropdownMenuItem key={link.key} asChild>{link}</DropdownMenuItem>)}
                <DropdownMenuSeparator />
                {legalLinks.map(link => <DropdownMenuItem key={link.key} asChild>{link}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>}
          <div className="public-shortcuts">
            <a href={siteUrl('/ajuda')} target="_blank" rel="noreferrer"><BookOpen size="xs" /><span>Central de <strong>ajuda</strong></span></a>
            <a href="#noticias"><Newspaper size="xs" />Notícias</a>
            {!menu.mobile && siteLink}
          </div>
        </nav>
        {accountLink && <p className="public-account-link">{accountLink}</p>}
      </header>
      {menu.mobile && <MobileNavigation id="public-navigation" label="Menu de acesso" open={menu.open} onClose={() => menu.setOpen(false)}>
        <div className="mobile-menu-links">{accessLinks}{legalLinks}{siteLink}</div>
      </MobileNavigation>}
      <main inert={menu.open} id="conteudo" tabIndex={-1} className="public-main">
        <div className={cn('public-access', wide && 'public-access-wide')}>
          <Link to="/login" aria-label="Orvya, ir para o login" className="public-logo">
            <span className="md:hidden"><LogoSymbol size={48} /></span>
            <span className="max-md:hidden"><Logo width={272} /></span>
          </Link>
          <div className="public-form">
            {children}
            {below && <div className="text-center text-sm text-muted-foreground [&_a]:text-primary-text [&_a]:hover:underline">{below}</div>}
          </div>
        </div>
      </main>
      <PublicNews inert={menu.open} />
      <footer inert={menu.open} className="public-footer">
        <PublicVersion />
      </footer>
    </div>
  );
}

/** Classes compartilhadas pelas páginas públicas. */
export const publicStyles = {
  /** Texto de apoio centralizado. */
  text: 'm-0 text-center text-[length:var(--text-xs)] leading-relaxed text-muted-foreground',
  /** Links de texto com realce no hover e no foco por teclado. */
  link: 'underline-offset-4 hover:underline focus-visible:underline',
  /** Aviso legal abaixo do formulário. */
  legal: 'm-0 text-center text-xs leading-snug text-muted-foreground [&_a]:text-primary-text [&_a]:no-underline [&_a]:underline-offset-4 [&_a]:transition-colors [&_a]:hover:text-primary-text-hover [&_a]:hover:underline [&_a]:focus-visible:underline',
};
