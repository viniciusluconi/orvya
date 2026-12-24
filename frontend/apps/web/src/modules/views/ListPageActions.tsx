import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ColumnsMenu } from './ColumnsMenu';

/**
 * Ações das páginas de lista (Contatos, Processos, Atendimentos e Cobranças), usadas dentro da barra da pesquisa: a ação
 * principal e o ⋮ da página vão para o cabeçalho (`page-header-actions`), por portal, e na barra fica só o "Colunas", à
 * direita. Sem o cabeçalho na página, tudo fica no lugar. Desde 24/12/2026 (pedido do dono), sem as abas de visões e o
 * "+" que o `SavedViewTabs` punha nessas páginas.
 */
export function ListPageActions({
  primaryAction,
  extraActions,
  columns,
}: {
  /** Ação principal da página (ex.: "Adicionar contato"). */
  primaryAction?: ReactNode;
  /** Botões da página antes da ação principal (ex.: o "Mais ações" dos Contatos). */
  extraActions?: ReactNode;
  /** Colunas que se pode esconder (menu "Colunas"). */
  columns?: { key: string; label: string }[];
}) {
  // Lugar das ações no cabeçalho da página (PageHeader), achado depois de montar.
  const anchor = useRef<HTMLSpanElement>(null);
  const [slot, setSlot] = useState<Element | null>(null);
  useLayoutEffect(() => {
    const page = anchor.current?.closest('[data-page-content]') ?? document;
    setSlot(page.querySelector('[data-slot=page-header] [data-slot=page-header-actions]'));
  }, []);
  const actions = (extraActions || primaryAction) && (
    <>
      {extraActions}
      {primaryAction}
    </>
  );
  return (
    <>
      <span ref={anchor} hidden />
      {slot && actions && createPortal(actions, slot)}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {!slot && actions}
        {columns && <ColumnsMenu columns={columns} />}
      </div>
    </>
  );
}
