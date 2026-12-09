import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';

/** Um link da seção que toma o menu lateral (ex.: as abas das Configurações). */
export interface AdminSectionLink {
  key: string;
  label: string;
  to: string;
  icon?: ReactNode;
  active: boolean;
}

/** Seção que troca os links do menu lateral pelos dela, com "Voltar" para o menu principal (como no Chatwoot). */
export interface AdminSectionNav {
  label: string;
  items: AdminSectionLink[];
}

const SectionContext = createContext<(nav: AdminSectionNav | null) => void>(() => undefined);

export const AdminSectionProvider = SectionContext.Provider;

/**
 * A página publica a própria seção no menu lateral enquanto está aberta (a partir de 1024 px o menu mostra só os links
 * dela; abaixo disso a página continua com as abas). Ao sair da página, o menu principal volta.
 */
export function useAdminSectionNav(nav: AdminSectionNav | null) {
  const publish = useContext(SectionContext);
  const latest = useRef(nav);
  latest.current = nav;
  const signature = nav
    ? JSON.stringify([nav.label, nav.items.map((item) => [item.key, item.label, item.to, item.active])])
    : '';
  useEffect(() => {
    publish(latest.current);
  }, [publish, signature]);
  useEffect(() => () => publish(null), [publish]);
}
