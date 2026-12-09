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
  const setSection = (next: K) =>
    setParams(
      (previous) => {
        const query = new URLSearchParams(previous);
        if (next === fallback) query.delete('secao');
        else query.set('secao', next);
        return query;
      },
      { replace: true },
    );
  return [section, setSection] as const;
}

/**
 * Menu lateral secundário de uma página com várias seções: lista vertical fixa à esquerda a partir de 1024 px e faixa
 * rolável no topo abaixo disso. O conteúdo da seção ativa fica à direita, em coluna, com o mesmo espaço entre os blocos
 * das demais páginas (gap-5). `title` é o rótulo cinza acima da lista (ex.: "Situação"), só na lista vertical.
 */
export function SectionLayout<K extends string>({
  label,
  title,
  items,
  value,
  onChange,
  children,
}: {
  label: string;
  title?: string;
  items: SectionNavItem<K>[];
  value: K;
  onChange: (key: K) => void;
  children: ReactNode;
}) {
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
      <nav aria-label={label} className="min-w-0 lg:sticky lg:top-[calc(var(--shell-header-h)+2rem)]">
        {title && (
          <p className="m-0 mb-1.5 px-2.5 text-xs font-medium tracking-wider text-(--sa-faint) uppercase max-lg:hidden">
            {title}
          </p>
        )}
        <ul className="m-0 flex list-none gap-1 overflow-x-auto p-0 max-lg:-mx-1 max-lg:px-1 max-lg:pb-1 lg:flex-col lg:gap-0.5">
          {items.map((item) => {
            const active = item.key === value;
            return (
              <li key={item.key} className="shrink-0">
                <button
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onChange(item.key)}
                  // Item do menu do console do Chatwoot: 32 px, fundo translúcido no hover e no atual, ícone azul no atual.
                  className={cn(
                    'group flex min-h-8 w-full cursor-pointer items-center gap-2.5 whitespace-nowrap rounded-lg border-0 bg-transparent px-2.5 text-left text-sm transition-colors outline-none hover:bg-(--sa-alpha-2) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-lg:border max-lg:border-solid max-lg:border-border max-lg:h-9 [&_:is(svg,[data-symbol])]:size-4 [&_:is(svg,[data-symbol])]:shrink-0 [&_:is(svg,[data-symbol])]:text-(--sa-faint) aria-[current=page]:[&_:is(svg,[data-symbol])]:text-primary',
                    active
                      ? 'bg-(--sa-alpha-2) font-medium text-foreground max-lg:border-primary-soft-border max-lg:bg-primary-soft max-lg:text-primary-soft-foreground'
                      : 'text-muted-foreground',
                  )}
                >
                  {item.icon}
                  {/* Rótulo longo (ex.: "Em aberto, em análise ou vencidas") termina em reticências; o nome inteiro fica na dica. */}
                  <span className="min-w-0 flex-1 truncate" title={item.label}>
                    {item.label}
                  </span>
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
 * Lista com um grupo de escolha única (em geral, a Situação) em fichas acima da lista, como os filtros do console do
 * Chatwoot (03/12/2026): "Todas as situações" primeiro, uma ficha por opção com o total quando a API manda (`count`) e
 * a escolhida em azul. A escolha fica no mesmo parâmetro do endereço (`group.key`), então a consulta à API não muda. A
 * tela tira o grupo do botão de filtros e das etiquetas e passa a chave em `keep` no `useQueryFilters`, para o "Limpar
 * filtros" e o vazio "Nenhum resultado encontrado" não contarem a escolha como filtro.
 */
export function FilterSectionLayout({
  group,
  value,
  onChange,
  children,
}: {
  group: FilterGroup;
  value: string | null | undefined;
  onChange: (value: string | null) => void;
  children: ReactNode;
}) {
  const current = value && group.options.some((option) => option.value === value) ? value : ALL_KEY;
  const chips = [
    { key: ALL_KEY, label: group.allLabel ?? 'Todos', count: undefined as number | undefined },
    ...group.options.map((option) => ({ key: option.value, label: option.label, count: option.count })),
  ];
  return (
    <div className="flex min-w-0 flex-col">
      <div
        role="group"
        aria-label={group.title}
        className="mb-4 flex min-w-0 gap-1.5 overflow-x-auto max-lg:-mx-1 max-lg:px-1 max-lg:pb-1 lg:flex-wrap"
      >
        {chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            aria-pressed={chip.key === current}
            onClick={() => onChange(chip.key === ALL_KEY ? null : chip.key)}
            className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-solid border-(--sa-slate-6) bg-card px-3 text-sm whitespace-nowrap text-muted-foreground transition-colors outline-none hover:bg-(--sa-alpha-2) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-(--identity-primary-300) aria-pressed:bg-primary-soft aria-pressed:text-primary-soft-foreground"
          >
            {chip.label}
            {chip.count !== undefined && (
              <span className="text-xs tabular-nums opacity-75">{chip.count.toLocaleString('pt-BR')}</span>
            )}
          </button>
        ))}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
