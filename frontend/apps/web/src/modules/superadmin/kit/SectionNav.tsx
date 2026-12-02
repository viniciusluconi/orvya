import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { FilterGroup } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

export interface SectionNavItem<K extends string> {
  key: K;
  label: string;
  icon?: ReactNode;
  /** Algo pequeno à direita do rótulo: um ponto de situação ou um contador. */
  trailing?: ReactNode;
}

/**
 * Seção ativa guardada no endereço (`?secao=`), para o link e o voltar do navegador abrirem a mesma seção. As demais
 * chaves da consulta ficam como estão.
 */
export function useUrlSection<K extends string>(allowed: readonly K[], fallback: K = allowed[0]) {
  const [params, setParams] = useSearchParams();
  const requested = params.get('secao') as K | null;
  const section = requested && allowed.includes(requested) ? requested : fallback;
  const setSection = (next: K) => setParams((previous) => {
    const query = new URLSearchParams(previous);
    if (next === fallback) query.delete('secao'); else query.set('secao', next);
    return query;
  }, { replace: true });
  return [section, setSection] as const;
}

/**
 * Menu lateral secundário de uma página com várias seções: lista vertical fixa à esquerda a partir de 1024 px e faixa
 * rolável no topo abaixo disso. O conteúdo da seção ativa fica à direita, em coluna, com o mesmo espaço entre os blocos
 * das demais páginas (gap-5). `title` é o rótulo cinza acima da lista (ex.: "Situação"), só na lista vertical.
 */
export function SectionLayout<K extends string>({ label, title, items, value, onChange, children }: {
  label: string;
  title?: string;
  items: SectionNavItem<K>[];
  value: K;
  onChange: (key: K) => void;
  children: ReactNode;
}) {
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-8">
      <nav aria-label={label} className="min-w-0 lg:sticky lg:top-[calc(var(--shell-header-h)+2rem)]">
        {title && <p className="m-0 mb-2 px-3 text-sm text-muted-foreground max-lg:hidden">{title}</p>}
        <ul className="m-0 flex list-none gap-1 overflow-x-auto p-0 max-lg:-mx-1 max-lg:px-1 max-lg:pb-1 lg:flex-col">
          {items.map((item) => {
            const active = item.key === value;
            return (
              <li key={item.key} className="shrink-0">
                <button
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onChange(item.key)}
                  className={cn(
                    'flex w-full items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors outline-none hover:bg-action-hover focus-visible:ring-2 focus-visible:ring-ring [&_:is(svg,[data-symbol])]:size-4 [&_:is(svg,[data-symbol])]:shrink-0',
                    active ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {item.icon}
                  {/* Rótulo longo (ex.: "Em aberto, em análise ou vencidas") termina em reticências; o nome inteiro fica na dica. */}
                  <span className="min-w-0 flex-1 truncate" title={item.label}>{item.label}</span>
                  {item.trailing}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </div>
  );
}

/** Chave do item "Todos…" do menu lateral de um filtro (sem valor no endereço). */
const ALL_KEY = '__all__';

/**
 * Lista com um grupo de escolha única no menu lateral secundário (`SectionLayout`), no lugar do grupo nos filtros: em
 * geral, a Situação, com "Todas as situações" no topo, uma linha por opção e o total quando a API manda (`count`). A
 * escolha fica no mesmo parâmetro do endereço (`group.key`), então a consulta à API não muda. A tela tira o grupo do
 * botão de filtros e das etiquetas e passa a chave em `keep` no `useQueryFilters`, para o "Limpar filtros" e o vazio
 * "Nenhum resultado encontrado" não contarem a escolha do menu como filtro.
 */
export function FilterSectionLayout({ group, value, onChange, children }: {
  group: FilterGroup;
  value: string | null | undefined;
  onChange: (value: string | null) => void;
  children: ReactNode;
}) {
  const current = value && group.options.some((option) => option.value === value) ? value : ALL_KEY;
  return (
    <SectionLayout
      label={group.title}
      title={group.title}
      items={[
        { key: ALL_KEY, label: group.allLabel ?? 'Todos' },
        ...group.options.map((option) => ({
          key: option.value,
          label: option.label,
          trailing: option.count === undefined ? undefined : <span className="text-xs text-muted-foreground tabular-nums">{option.count.toLocaleString('pt-BR')}</span>,
        })),
      ]}
      value={current}
      onChange={(key) => onChange(key === ALL_KEY ? null : key)}
    >
      <div className="min-w-0">{children}</div>
    </SectionLayout>
  );
}
