import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { api } from '@/lib/api';
import { Logo } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { BlackNovemberLogin, useBlackNovember } from '@/components/BlackNovember';
import './PublicLayout.css';

/** A versão vem da instalação em execução e acompanha as alterações do painel. */
function PublicVersion() {
  const { data } = useQuery({
    queryKey: ['public', 'version'],
    queryFn: ({ signal }) => api.get<{ version: string }>('/version', undefined, { signal }),
    retry: false,
  });
  return data?.version ? <p className="m-0 text-center text-xs text-muted-foreground">Versão {data.version}</p> : null;
}

/**
 * Layout das páginas públicas (login, senha, convite, cadastro, instalação): painel da marca
 * à esquerda e o conteúdo centralizado à direita. A campanha usa uma versão compacta no celular.
 */
export function PublicLayout({ children, below, wide }: { children: ReactNode; below?: ReactNode; wide?: boolean }) {
  const promotion = useBlackNovember();
  const { pathname } = useLocation();
  const showVersion = pathname === '/login' || pathname === '/signup';
  return (
    <div className={cn('flex min-h-svh bg-background', showVersion && 'auth-page-fitted')}>
      <aside aria-label="Orvya" className="auth-visual sticky top-0 hidden h-svh w-[44%] max-w-[680px] shrink-0 self-start p-4 pr-0 lg:block">
        {promotion.active ? <BlackNovemberLogin remaining={promotion} /> : <div className="auth-brand-panel">
          <div className="auth-brand-art" aria-hidden="true">
            <div className="auth-brand-orbit" />
            <img src="/brand/orvya-symbol-white.svg" alt="" width={100} height={100} className="auth-brand-watermark" />
          </div>
          <div className="auth-brand-logo"><Logo height={32} inverted /></div>
          <div className="auth-brand-copy">
            <p className="auth-brand-eyebrow"><span aria-hidden="true" /> Gestão jurídica</p>
            <p className="auth-brand-headline">Menos rotina.<br /><span>Mais advocacia.</span></p>
            <p className="auth-brand-description">Espaço para o que realmente importa.</p>
          </div>
          <div className="auth-brand-footer" aria-hidden="true"><span /> Simples. Conectado. Orvya.</div>
        </div>}
      </aside>
      <div className="auth-column flex min-w-0 flex-1 flex-col">
        <main className="auth-main flex min-w-0 flex-1 flex-col items-center justify-center px-4 py-10 sm:px-8">
          <div className={cn('auth-content flex w-full flex-col gap-8', wide ? 'max-w-[720px]' : 'max-w-[400px]')}>
            <div className="flex justify-center">
              <Logo height={40} />
            </div>
            {promotion.active && pathname !== '/signup' && <div className="lg:hidden"><BlackNovemberLogin remaining={promotion} compact /></div>}
            <div className="auth-fields flex flex-col gap-6">{children}</div>
            {below && <div className="text-center text-sm text-muted-foreground [&_a]:font-normal [&_a]:text-primary-text [&_a]:transition-colors [&_a]:hover:text-primary-text-hover">{below}</div>}
          </div>
        </main>
        {showVersion && <footer className="auth-version flex shrink-0 justify-center px-4 pt-2 pb-4"><PublicVersion /></footer>}
      </div>
    </div>
  );
}

/** Classes compartilhadas pelas páginas públicas. */
export const publicStyles = {
  /** Título centralizado do formulário. */
  title: 'm-0 text-center text-xl font-normal',
  /** Texto de apoio centralizado. */
  text: 'm-0 text-center text-[length:var(--text-xs)] leading-relaxed text-muted-foreground',
  /** Links de texto com realce no hover e no foco por teclado. */
  link: 'underline-offset-4 hover:underline focus-visible:underline',
  /** Aviso legal abaixo do formulário. */
  legal: 'm-0 text-center text-sm leading-snug text-muted-foreground [&_a]:text-primary-text [&_a]:no-underline [&_a]:underline-offset-4 [&_a]:transition-colors [&_a]:hover:text-primary-text-hover [&_a]:hover:underline [&_a]:focus-visible:underline',
};
