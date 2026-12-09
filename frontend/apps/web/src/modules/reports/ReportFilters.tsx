import { SearchBox } from '@orvya/ui';
import { useQuery } from '@tanstack/react-query';
import { Autocomplete, Checkbox, Chip, Field, Select, TextInput, type AcOption } from '@orvya/ui';
import {
  ACTIVITY_TYPE_LABEL,
  ACTIVITY_TYPES,
  CONTACT_NOTIFICATION_TYPE_LABEL,
  INSTANCE_LABEL,
  LAST_MOVEMENT_KIND_LABEL,
  MONITOR_STATUS_LABEL,
  CHARGE_BILLING_TYPE_LABEL,
  CHARGE_GROUP_LABEL,
} from '@orvya/shared';
import { api } from '@/lib/api';
import { ErrorCard } from '@/components/ErrorCard';
import { suggest, useMembers, useTeams, type SuggestType } from '@/lib/lookups';
import type { Account, CostCenter } from '@/modules/financial/api';
import { type Filters, type ReportType } from './config';
import { customFilterCount } from './filterUtils';
import { FilterFields, MoreFilters, ReportMultiSelect, ReportPeriod } from './FilterSections';

type Option = { value: string; label: string };
const entries = (obj: Record<string, string>): Option[] =>
  Object.entries(obj).map(([value, label]) => ({ value, label }));
const all = [{ value: '', label: 'Todos' }];

export function ReportFilters({
  type,
  value: f,
  onChange,
  labels,
  onLabel,
}: {
  type: ReportType;
  value: Filters;
  onChange: (f: Filters) => void;
  labels: Record<string, string>;
  onLabel: (id: string, label: string) => void;
}) {
  const { members } = useMembers();
  const { teams } = useTeams();
  const taskLists = useQuery({
    queryKey: ['reports', 'task-lists'],
    queryFn: ({ signal }) => api.get<{ id: string; name: string }[]>('/task-lists', undefined, { signal }),
    enabled: type === 'activities',
  });
  const patch = (key: string, value: unknown) =>
    onChange({ ...f, [key]: value === '' || value === null ? undefined : value });
  const str = (key: string) => (f[key] === undefined || f[key] === null ? '' : String(f[key]));
  const array = (key: string) => (Array.isArray(f[key]) ? (f[key] as string[]) : []);
  const select = (key: string, label: string, options: Option[], allowAll = true) => (
    <Field label={label} htmlFor={`rp-${key}`}>
      <Select
        id={`rp-${key}`}
        value={str(key)}
        onChange={(e) => patch(key, e.target.value)}
        options={[...(allowAll ? all : []), ...options]}
      />
    </Field>
  );
  // A página já tem uma confirmação geral: selecionar no popover altera apenas o rascunho.
  const multi = (key: string, label: string, options: Option[]) => (
    <ReportMultiSelect
      label={label}
      value={array(key)}
      options={options}
      onChange={(value) => patch(key, value)}
    />
  );
  const lookup = (key: string, label: string, source: SuggestType, multiple = false, required = false) => (
    <Lookup
      key={key}
      label={label}
      source={source}
      required={required}
      value={multiple ? array(key) : str(key)}
      onChange={(v) => patch(key, v)}
      labels={labels}
      onLabel={onLabel}
    />
  );
  const period = (
    <ReportPeriod
      value={{ from: str('from'), to: str('to') }}
      onChange={(range) => onChange({ ...f, from: range.from, to: range.to })}
      label={type === 'consultations' ? 'Período de criação' : 'Período das atividades'}
    />
  );
  // Com rótulo, a busca ocupa uma célula da grade alinhada aos demais campos.
  const search = (
    <Field label="Pesquisar" htmlFor="rp-q">
      <SearchBox inputLabel="Pesquisar" id="rp-q" value={str('q')} onChange={(value) => patch('q', value)} />
    </Field>
  );

  const users = members.map((member) => ({ value: member.userId, label: member.name }));
  const advancedCount = (keys: string[]) => customFilterCount(type, f, keys);

  if (type === 'matters') {
    const lm = f.lastMovement as { kind: string; from?: string; to?: string } | undefined;
    const model = select(
      'model',
      'Modelo do relatório',
      [
        { value: 'LISTA', label: 'Lista de processos' },
        { value: 'FICHA', label: 'Fichas completas' },
        { value: 'RESUMO', label: 'Resumo por tipo, responsável e instância' },
        { value: 'DETAIL', label: 'Relatório completo de um processo' },
      ],
      false,
    );
    // O modelo é sempre o primeiro campo da mesma grade: trocar de modelo não recria o campo (o foco fica nele).
    return (
      <>
        <FilterFields>
          {model}
          {f.model === 'DETAIL' ? (
            lookup('matterId', 'Processo', 'matter', false, true)
          ) : (
            <>
              {search}
              {select(
                'status',
                'Situação',
                [
                  { value: 'ACTIVE', label: 'Ativos' },
                  { value: 'CLOSED', label: 'Encerrados' },
                  { value: 'ALL', label: 'Todos' },
                ],
                false,
              )}
              {select(
                'type',
                'Tipo de processo',
                [
                  { value: 'ALL', label: 'Todos' },
                  { value: 'LAWSUIT', label: 'Processo judicial' },
                  { value: 'CASE', label: 'Caso extrajudicial' },
                ],
                false,
              )}
              {lookup('clientIds', 'Clientes', 'client', true)}
              {multi('responsibleIds', 'Responsáveis', users)}
              <Field label="Filtrar por data de" htmlFor="rp-period-kind">
                <Select
                  id="rp-period-kind"
                  value={lm?.kind ?? ''}
                  options={[{ value: '', label: 'Sem filtro de data' }, ...entries(LAST_MOVEMENT_KIND_LABEL)]}
                  onChange={(event) =>
                    patch(
                      'lastMovement',
                      event.target.value ? { ...lm, kind: event.target.value } : undefined,
                    )
                  }
                />
              </Field>
              {lm && (
                <ReportPeriod
                  key={lm.kind}
                  label="Período dos processos"
                  value={{ from: lm.from, to: lm.to }}
                  onChange={(range) => patch('lastMovement', { kind: lm.kind, ...range })}
                />
              )}
            </>
          )}
        </FilterFields>
        {f.model !== 'DETAIL' && (
          <MoreFilters count={advancedCount(['teamId', 'important', 'monitorStatus', 'instances', 'sort'])}>
            {select(
              'teamId',
              'Equipe',
              teams.map((team) => ({ value: team.id, label: team.name })),
            )}
            <Field label="Importância" htmlFor="rp-important">
              <Select
                id="rp-important"
                value={str('important')}
                onChange={(e) =>
                  patch('important', e.target.value === '' ? undefined : e.target.value === 'true')
                }
                options={[
                  ...all,
                  { value: 'true', label: 'Importantes' },
                  { value: 'false', label: 'Sem marcação de importante' },
                ]}
              />
            </Field>
            {multi('monitorStatus', 'Vínculo com o tribunal', entries(MONITOR_STATUS_LABEL))}
            {multi('instances', 'Grau do processo', entries(INSTANCE_LABEL))}
            {select(
              'sort',
              'Ordenação',
              [
                { value: 'title:asc', label: 'Título A–Z' },
                { value: 'title:desc', label: 'Título Z–A' },
                { value: 'lastMovementAt:desc', label: 'Movimentação mais recente' },
                { value: 'lastMovementAt:asc', label: 'Movimentação mais antiga' },
                { value: 'createdAt:desc', label: 'Cadastros mais recentes' },
                { value: 'createdAt:asc', label: 'Cadastros mais antigos' },
                { value: 'distributedAt:desc', label: 'Distribuição mais recente' },
                { value: 'distributedAt:asc', label: 'Distribuição mais antiga' },
              ],
              false,
            )}
          </MoreFilters>
        )}
      </>
    );
  }
  if (type === 'activities')
    return (
      <>
        <FilterFields>
          {search}
          {select(
            'status',
            'Situação',
            [
              { value: 'ALL', label: 'Todas' },
              { value: 'OPEN', label: 'A concluir' },
              { value: 'OVERDUE', label: 'Atrasadas' },
              { value: 'DONE', label: 'Concluídas' },
              { value: 'CANCELED', label: 'Canceladas' },
            ],
            false,
          )}
          {multi(
            'types',
            'Tipos de atividade',
            ACTIVITY_TYPES.map((t) => ({ value: t, label: ACTIVITY_TYPE_LABEL[t] })),
          )}
          {multi('people', 'Pessoas', users)}
          {period}
        </FilterFields>
        <MoreFilters
          count={advancedCount([
            'roles',
            'matterId',
            'consultationId',
            'taskListId',
            'priority',
            'sort',
            'includeOverdue',
          ])}
        >
          {multi('roles', 'Atribuições das pessoas', [
            { value: 'RESPONSIBLE', label: 'Responsáveis' },
            { value: 'PARTICIPANT', label: 'Envolvidos' },
            { value: 'CREATOR', label: 'Quem criou' },
          ])}
          {lookup('matterId', 'Processo ou caso', 'matter')}
          {lookup('consultationId', 'Atendimento', 'consultation')}
          {select(
            'taskListId',
            'Lista de tarefas',
            (taskLists.data ?? []).map((list) => ({ value: list.id, label: list.name })),
          )}
          {select('priority', 'Prioridade', [
            { value: '0', label: 'Sem prioridade' },
            { value: '1', label: 'Baixa' },
            { value: '2', label: 'Média' },
            { value: '3', label: 'Alta' },
          ])}
          {select(
            'sort',
            'Ordenação',
            [
              { value: 'dueDate:asc', label: 'Data crescente' },
              { value: 'dueDate:desc', label: 'Data decrescente' },
              { value: 'priority:desc', label: 'Prioridade' },
              { value: 'title:asc', label: 'Título' },
              { value: 'createdAt:desc', label: 'Mais recentes' },
            ],
            false,
          )}
          <div className="self-end py-2">
            <Checkbox
              label="Incluir atrasadas anteriores ao período"
              checked={!!f.includeOverdue}
              onCheckedChange={(v) => patch('includeOverdue', v === true)}
            />
          </div>
        </MoreFilters>
      </>
    );
  if (type === 'contacts')
    return (
      <>
        <FilterFields>
          {search}
          {select('isClient', 'Perfil', [
            { value: 'true', label: 'Cliente' },
            { value: 'false', label: 'Contato' },
          ])}
        </FilterFields>
        <MoreFilters count={advancedCount(['letter', 'notifications', 'notificationType', 'ids'])}>
          {select(
            'letter',
            'Inicial do nome',
            'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((value) => ({ value, label: value })),
          )}
          {select('notifications', 'Notificações', [
            { value: 'WITH', label: 'Com notificação' },
            { value: 'WITHOUT', label: 'Sem notificação' },
          ])}
          {select('notificationType', 'Tipo de notificação', entries(CONTACT_NOTIFICATION_TYPE_LABEL))}
          {lookup('ids', 'Contatos específicos', 'contact', true)}
        </MoreFilters>
      </>
    );
  if (type === 'consultations')
    return (
      <>
        <FilterFields>
          {search}
          {select(
            'status',
            'Situação',
            [
              { value: 'ACTIVE', label: 'Ativos' },
              { value: 'CLOSED', label: 'Encerrados' },
              { value: 'ALL', label: 'Todos' },
            ],
            false,
          )}
          {lookup('clientId', 'Cliente', 'contact')}
          {period}
        </FilterFields>
        <MoreFilters count={advancedCount(['matterId'])}>
          {lookup('matterId', 'Processo ou caso', 'matter')}
        </MoreFilters>
      </>
    );
  if (type === 'parties' || type === 'values')
    return <FilterFields>{lookup('matterId', 'Processo', 'matter', false, true)}</FilterFields>;
  return <FinancialFilters type={type} value={f} onChange={onChange} />;
}

function Lookup({
  label,
  source,
  value,
  onChange,
  labels,
  onLabel,
  required,
}: {
  label: string;
  source: SuggestType;
  value: string | string[];
  onChange: (v: string | string[]) => void;
  labels: Record<string, string>;
  onLabel: (id: string, label: string) => void;
  required?: boolean;
}) {
  const multi = Array.isArray(value);
  return (
    <Field label={label} required={required}>
      <Autocomplete
        aria-label={label}
        placeholder={
          multi ? 'Buscar e adicionar' : required ? 'Buscar e selecionar processo' : 'Buscar para filtrar'
        }
        value={multi || !value ? null : { id: value, label: labels[`${source}:${value}`] ?? 'Selecionado' }}
        load={suggest(source)}
        onChange={(option: AcOption | null) => {
          if (option) onLabel(`${source}:${option.id}`, option.label);
          onChange(multi ? (option ? [...new Set([...value, option.id])] : value) : (option?.id ?? ''));
        }}
      />
      {multi && value.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {value.map((id) => (
            <Chip key={id} filter onRemove={() => onChange(value.filter((item) => item !== id))}>
              {labels[`${source}:${id}`] ?? 'Selecionado'}
            </Chip>
          ))}
        </div>
      )}
    </Field>
  );
}

function FinancialFilters({
  type,
  value: f,
  onChange,
}: {
  type: ReportType;
  value: Filters;
  onChange: (f: Filters) => void;
}) {
  const accounts = useQuery({
    queryKey: ['financial', 'accounts'],
    queryFn: ({ signal }) => api.get<Account[]>('/financial/accounts', undefined, { signal }),
  });
  const centers = useQuery({
    queryKey: ['financial', 'cost-centers'],
    queryFn: ({ signal }) => api.get<CostCenter[]>('/financial/cost-centers', undefined, { signal }),
    enabled: type === 'cash-flow',
  });
  const patch = (key: string, value: unknown) => onChange({ ...f, [key]: value === '' ? undefined : value });
  const select = (key: string, label: string, options: Option[], allOption = true) => (
    <Field label={label} htmlFor={`rp-${key}`}>
      <Select
        id={`rp-${key}`}
        value={String(f[key] ?? '')}
        onChange={(e) => patch(key, e.target.value)}
        options={[...(allOption ? all : []), ...options]}
      />
    </Field>
  );
  if (type === 'cash-flow')
    return (
      <FilterFields>
        <Field label="Ano" htmlFor="rp-year">
          <TextInput
            id="rp-year"
            type="number"
            min={2000}
            max={2100}
            value={String(f.year ?? '')}
            onChange={(e) => patch('year', e.target.value)}
          />
        </Field>
        <ReportMultiSelect
          label="Contas"
          value={(f.accountIds as string[]) ?? []}
          options={(accounts.data ?? []).map((a) => ({ value: a.id, label: a.name }))}
          onChange={(v) => patch('accountIds', v)}
        />
        <ReportMultiSelect
          label="Centros de custo"
          value={(f.costCenterIds as string[]) ?? []}
          options={(centers.data ?? []).map((a) => ({ value: a.id, label: a.name }))}
          onChange={(v) => patch('costCenterIds', v)}
        />
      </FilterFields>
    );
  const credentialed = (accounts.data ?? []).filter(
    (a) => a.chargeEnabled && (type !== 'statement' || a.chargeProvider === 'EFI'),
  );
  return (
    <>
      <FilterFields>
        <Field
          label={type === 'statement' ? 'Conta Efí' : 'Conta de cobrança'}
          required
          htmlFor="rp-accountId"
        >
          <Select
            id="rp-accountId"
            value={String(f.accountId ?? '')}
            disabled={accounts.isLoading}
            options={[
              { value: '', label: accounts.isLoading ? 'Carregando contas…' : 'Selecione a conta' },
              ...credentialed.map((a) => ({ value: a.id, label: a.name })),
            ]}
            onChange={(event) => patch('accountId', event.target.value)}
          />
          {accounts.isSuccess && !credentialed.length && (
            <p className="m-0 text-xs text-muted-foreground">
              {type === 'statement'
                ? 'Nenhuma conta Efí habilitada. Configure uma conta no Financeiro.'
                : 'Nenhuma conta habilitada para cobranças. Configure uma conta no Financeiro.'}
            </p>
          )}
          {accounts.isError && (
            <ErrorCard
              title="Não foi possível carregar as contas."
              error={accounts.error}
              onRetry={() => void accounts.refetch()}
            />
          )}
        </Field>
        {type === 'charges'
          ? select('status', 'Situação', [
              ...entries(CHARGE_GROUP_LABEL),
              { value: 'OTHER', label: 'Outras situações' },
            ])
          : select('direction', 'Tipo de movimentação', [
              { value: 'IN', label: 'Entradas' },
              { value: 'OUT', label: 'Saídas' },
            ])}
        <ReportPeriod
          label={type === 'charges' ? 'Período de vencimento' : 'Período do extrato'}
          value={{ from: f.from as string | undefined, to: f.to as string | undefined }}
          onChange={(range) => onChange({ ...f, from: range.from, to: range.to })}
        />
      </FilterFields>
      <MoreFilters count={customFilterCount(type, f, ['q', 'billingType', 'source', 'sort', 'dir'])}>
        <Field label="Pesquisar" htmlFor="rp-q">
          <SearchBox
            inputLabel="Pesquisar"
            id="rp-q"
            value={String(f.q ?? '')}
            onChange={(value) => patch('q', value)}
          />
        </Field>
        {type === 'charges' && (
          <>
            {select('billingType', 'Forma de pagamento', entries(CHARGE_BILLING_TYPE_LABEL))}
            {select('source', 'Origem', [
              { value: 'ORVYA', label: 'Emitida pelo Orvya' },
              { value: 'PROVIDER', label: 'Emitida fora do Orvya' },
            ])}
            {select(
              'sort',
              'Ordenar por',
              [
                { value: 'dueDate', label: 'Vencimento' },
                { value: 'name', label: 'Cliente' },
                { value: 'value', label: 'Valor' },
                { value: 'description', label: 'Descrição' },
                { value: 'billingType', label: 'Forma de pagamento' },
              ],
              false,
            )}
            {select(
              'dir',
              'Ordem',
              [
                { value: 'asc', label: 'Crescente' },
                { value: 'desc', label: 'Decrescente' },
              ],
              false,
            )}
          </>
        )}
      </MoreFilters>
    </>
  );
}
