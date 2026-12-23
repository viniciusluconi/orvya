import { useId, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ACTIVITY_TYPE_LABEL, ACTIVITY_TYPES } from '@orvya/shared';
import { Dropdown, Icon, IconButton, Panel, Select, Skeleton, type ButtonProps } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { useQuickAdd } from '@/app/quickAdd';
import { api } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { addDaysIso, todayIso } from '@/lib/format';
import { DEFAULT_FILTERS, type MattersPage } from '@/modules/matters/types';
import { useCardPreference } from './useCardPreference';

/**
 * Cards do resumo na lateral do Início (23/12/2026, pedido do dono): título sem ícone, "Ocultar" logo depois dele, "+" à direita e
 * cada número numa frase clicável em azul. Nos outros lugares da página, os cards são os de `WorkspaceOverview`.
 */
function RailCard({
  id,
  title,
  add,
  children,
}: {
  /** Nome da escolha de ocultar, salva na conta. */
  id: string;
  title: string;
  add?: ReactNode;
  children: ReactNode;
}) {
  const me = useMe();
  const [state, setState] = useCardPreference(
    `card_${id}`,
    ['open', 'closed'] as const,
    'open',
    `orvya.workspace.${id}:${me.user.id}:${me.tenant?.id ?? ''}`,
  );
  const open = state === 'open';
  const body = useId();
  return (
    // Folgas visíveis (de texto a texto) numa escala só: ~18 px nas bordas e abaixo do título, ~16 px entre as linhas. O texto não
    // enche a linha de 24 px (sobram ~7 px em cima e embaixo), por isso os valores das caixas são menores que as folgas.
    <Panel as="section" className="flex min-w-0 flex-col px-4 py-3" aria-label={title}>
      <div className="flex h-6 min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="m-0 min-w-0 truncate font-heading text-base leading-6 text-foreground">{title}</h2>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={body}
            aria-label={`${open ? 'Ocultar' : 'Mostrar'} ${title}`}
            className="flex shrink-0 cursor-pointer items-center gap-1 rounded-xs border-0 bg-transparent p-0 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setState(open ? 'closed' : 'open')}
          >
            {open ? 'Ocultar' : 'Mostrar'}
            <Icon
              name="angle-down"
              aria-hidden
              className={cn(
                'size-3.5! transition-transform duration-250 ease-out motion-reduce:transition-none',
                open && 'rotate-180',
              )}
            />
          </button>
        </div>
        {add}
      </div>
      {/* A altura acompanha o conteúdo pela linha da grade (0fr → 1fr). Oculto, o conteúdo sai do teclado e dos leitores de tela. */}
      <div
        id={body}
        inert={!open}
        aria-hidden={!open || undefined}
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-250 ease-out motion-reduce:transition-none',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        {/* A margem negativa dá espaço ao anel de foco, que o corte da altura esconderia nas laterais. */}
        <div className="-mx-1 min-h-0 overflow-hidden px-1">
          <div className="flex min-w-0 flex-col gap-0.5 pt-1.5">{children}</div>
        </div>
      </div>
    </Panel>
  );
}

/** O "+" do card: só o ícone em cinza escuro, sem fundo, encostado na borda do conteúdo. */
const ADD_CLASS =
  'no-fill w-6 shrink-0 justify-end border-r-0 bg-transparent! pr-0 text-secondary-foreground hover:bg-transparent! hover:text-foreground active:bg-transparent! aria-expanded:bg-transparent!';
const AddIcon = ({ label, ...props }: Omit<ButtonProps, 'size' | 'variant'> & { label: string }) => (
  <IconButton label={label} variant="ghost" size="icon-sm" {...props} className={ADD_CLASS}>
    <Icon name="plus" aria-hidden />
  </IconButton>
);

/** "1.658 não tiveram movimentação": a quantidade na frase, com o plural certo, levando à lista já filtrada. */
export function RailLine({
  value,
  one,
  many,
  to,
  loading,
  alert,
  action,
}: {
  value?: number;
  one: string;
  many: string;
  to: string;
  loading?: boolean;
  /** Em vermelho quando há algo a resolver. */
  alert?: boolean;
  action?: ReactNode;
}) {
  if (loading)
    return (
      <div className="flex h-6 items-center pointer-coarse:h-8">
        <Skeleton height={16} width={160} />
      </div>
    );
  return (
    <div className="flex min-h-6 min-w-0 items-center justify-between gap-2 pointer-coarse:min-h-8">
      <Link
        to={to}
        className={cn(
          'min-w-0 text-sm no-underline hover:underline',
          alert && value ? 'text-destructive' : 'text-primary',
        )}
      >
        {value?.toLocaleString('pt-BR') ?? '—'} {value === 1 ? one : many}
      </Link>
      {action}
    </div>
  );
}

export function RailCommitments({ children }: { children: ReactNode }) {
  const perms = usePerms();
  const quickAdd = useQuickAdd();
  const types = ACTIVITY_TYPES.filter((type) => perms.canCreateActivity(type));
  return (
    <RailCard
      id="commitments"
      title="Compromissos"
      add={
        !perms.readOnly &&
        types.length > 0 && (
          <Dropdown
            align="end"
            trigger={(props) => <AddIcon label="Adicionar compromisso" {...props} />}
            items={types.map((type) => ({
              label: ACTIVITY_TYPE_LABEL[type],
              onClick: () => quickAdd(type),
            }))}
          />
        )
      }
    >
      {children}
    </RailCard>
  );
}

const PERIODS = [
  { value: '30', label: 'Últimos 30 dias' },
  { value: '60', label: 'Últimos 60 dias' },
];

/** Seletor compacto: o texto do "Ocultar" (12 px, cinza) numa caixa de 24 px, com o respiro e a seta na mesma proporção. */
const PERIOD_CLASS =
  '[&_select]:h-6 [&_select]:py-0 [&_select]:pr-6 [&_select]:pl-2 [&_select]:text-xs [&_select]:text-muted-foreground [&_select:hover]:text-foreground [&_[data-slot=native-select-icon]]:right-1.5 [&_[data-slot=native-select-icon]]:size-3.5!';

/** Ativos com andamento no período: a mesma busca da lista de processos, para o número bater com ela. */
function useMovedMatters(from: string, to: string) {
  const lastMovement = { kind: 'LAST_MOVEMENT' as const, from, to };
  return useQuery({
    queryKey: ['matters', 'moved', from, to],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.post<MattersPage>(
        '/matters/search',
        { ...DEFAULT_FILTERS, status: 'ACTIVE', lastMovement, limit: 1 },
        undefined,
        { signal },
      ),
    select: (page) => page.total,
  });
}

function MattersBody({
  still,
  today: movedToday,
  loading,
  link,
}: {
  still: { 30?: number; 60?: number };
  today?: number;
  loading: boolean;
  link: (
    status: 'ALL' | 'ACTIVE',
    lastMovement: { kind: 'LAST_MOVEMENT' | 'NO_MOVEMENT'; from: string; to: string },
  ) => string;
}) {
  const me = useMe();
  const today = todayIso();
  const [period, setPeriod] = useCardPreference(
    'matters_period',
    ['30', '60'] as const,
    '30',
    `orvya.workspace.matters.period:${me.user.id}:${me.tenant?.id ?? ''}`,
  );
  const from = addDaysIso(today, -Number(period));
  const moved = useMovedMatters(from, today);
  return (
    <>
      {/* A caixa do seletor enche a linha: a margem repõe a folga que o texto das outras linhas já tem. */}
      <div className="my-1.5 w-fit max-w-full">
        <Select
          className={PERIOD_CLASS}
          aria-label="Período das movimentações"
          value={period}
          options={PERIODS}
          onChange={(event) => setPeriod(event.target.value as '30' | '60')}
        />
      </div>
      <RailLine
        loading={loading}
        value={still[period]}
        one="não teve movimentação"
        many="não tiveram movimentação"
        to={link('ACTIVE', { kind: 'NO_MOVEMENT', from, to: today })}
      />
      <RailLine
        loading={moved.isLoading}
        value={moved.data}
        one="teve movimentação"
        many="tiveram movimentação"
        to={link('ACTIVE', { kind: 'LAST_MOVEMENT', from, to: today })}
      />
      <RailLine
        loading={loading}
        value={movedToday}
        one="com andamento hoje"
        many="com andamento hoje"
        to={link('ALL', { kind: 'LAST_MOVEMENT', from: today, to: today })}
      />
    </>
  );
}

export function RailMatters(props: Parameters<typeof MattersBody>[0]) {
  const perms = usePerms();
  const navigate = useNavigate();
  return (
    <RailCard
      id="matters"
      title="Processos"
      add={
        !perms.readOnly &&
        perms.can('records.create') && (
          <Dropdown
            align="end"
            trigger={(trigger) => <AddIcon label="Adicionar processo" {...trigger} />}
            items={[
              {
                label: 'Busca de processos automática',
                onClick: () => navigate('/app/lawsuit-search/new'),
                hidden: !perms.feature('lawsuitSearch'),
              },
              { label: 'Processo', onClick: () => navigate('/app/matters/new') },
            ]}
          />
        )
      }
    >
      <MattersBody {...props} />
    </RailCard>
  );
}

export function RailSignatures({ children }: { children: ReactNode }) {
  const perms = usePerms();
  const navigate = useNavigate();
  return (
    <RailCard
      id="signatures"
      title="Assinatura digital"
      add={
        !perms.readOnly && (
          <AddIcon label="Enviar para assinatura" onClick={() => navigate('/app/odsign/new')} />
        )
      }
    >
      {children}
    </RailCard>
  );
}
