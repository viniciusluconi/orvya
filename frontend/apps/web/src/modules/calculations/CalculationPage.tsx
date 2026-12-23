import {
  TableHeader as MatrixHeader,
  TableRow as MatrixRow,
  TableHead as MatrixHead,
  TableBody as MatrixBody,
  TableCell as MatrixCell,
} from '@orvya/ui/shadcn/table';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AddLink,
  Autocomplete,
  Banner,
  Button,
  Card,
  Checkbox,
  DateInput,
  Field,
  FormRow,
  FormStack,
  Icon,
  IconButton,
  MoneyInput,
  PageHeader,
  PercentInput,
  Select,
  PageLoading,
  TableSurface,
  TextInput,
  useConfirm,
  useToast,
  type AcOption,
  type ToastId,
} from '@orvya/ui';
import type {
  CalculationInput,
  CalculationItemInput,
  InterestKind,
  InterestRule,
} from '@orvya/shared/calc/engine/types';
import type { ComputeResponse } from '@orvya/shared/calc/contracts';
import { defaultInput } from '@orvya/shared/calc/presentation/defaults';
import { currencySymbol } from '@orvya/shared/calc/engine/currency';
import { INDEX_CODES } from '@orvya/shared/calc/engine/types';
import {
  INDEX_LABELS,
  UI_TEXT,
  warningMessage,
  warningNotes,
} from '@orvya/shared/calc/presentation/messages';
import { isValidLocalDate, plusMonthsClamped } from '@orvya/shared/calc/engine/local-date';
import { ErrorCard } from '@/components/ErrorCard';
import { api, ApiError, errorMessage } from '@/lib/api';
import { date, plural } from '@/lib/format';
import { suggest } from '@/lib/lookups';
import { usePerms } from '@/lib/auth';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { STATUS } from './CalculationsPage';

const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const INTEREST: Record<InterestKind, string> = {
  NONE: 'Sem juros',
  COUNTING: 'Taxa personalizada',
  LEGAL_RATE_TEMA1368: 'Taxa Legal — Tema 1368',
  LEGAL_RATE_12_6: '6% / 12% / Taxa Legal',
  SAVINGS: 'Poupança',
  SELIC_DAILY: 'SELIC diária',
};
const INTEREST_OPTIONS = Object.entries(INTEREST).map(([value, label]) => ({ value, label }));
const PERIODS = [
  { value: 'DAY', label: 'Dia' },
  { value: 'MONTH', label: 'Mês' },
  { value: 'YEAR', label: 'Ano' },
];
const FEE_TYPES = [
  { value: 'PERCENT', label: 'Percentual' },
  { value: 'FIXED', label: 'Valor fixo' },
];
const ARTICLE_523 = [
  { value: 'NONE', label: 'Não aplicar' },
  { value: 'FINE', label: 'Multa de 10%' },
  { value: 'FINE_AND_FEES', label: 'Multa e honorários de 10%' },
];
const ITEM_KINDS = [
  { value: 'DEBIT', label: 'Débito / pagamento' },
  { value: 'COST', label: 'Custas' },
];
/** Limite de parcelas aceito pelo motor de cálculo. */
const MAX_ITEMS = 480;

/** Opções de cada grupo de campos, abaixo deles. */
const checks = 'flex flex-wrap items-center gap-x-6 gap-y-3';
/** Parcela em cartão no celular: duas colunas, com o tipo subindo para o lado dos juros (`dense`). */
/** Linha da parcela: sem o fundo de hover/foco das listas, porque é um formulário e não uma linha clicável. */
const itemCard =
  'hover:bg-transparent focus-within:bg-transparent has-aria-expanded:bg-transparent max-md:grid max-md:grid-flow-row-dense max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2 max-md:rounded-md max-md:border! max-md:border-border max-md:p-3';
/** Campo da parcela no cartão, com o nome da coluna como rótulo visível acima. */
const itemCell =
  'max-md:block max-md:min-w-0 max-md:p-0! max-md:whitespace-normal max-md:before:mb-1 max-md:before:block max-md:before:text-xs max-md:before:font-semibold max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)]';

type Detail = {
  id: string;
  status: string;
  input: CalculationInput;
  matter: { id: string; title: string } | null;
  contact: { id: string; name: string } | null;
  canManage: boolean;
  updatedAt: string;
  lastResult: ComputeResponse | null;
};
type IndexInfo = {
  code: string;
  coveredThrough: string | null;
  available?: boolean;
  unavailableReason?: string | null;
};
type SectionProps = { input: CalculationInput; change: (patch: Partial<CalculationInput>) => void };

/**
 * Motivos que o servidor detalha, um por linha. A mensagem já começa por "Parcela N" quando o erro é de uma parcela: o
 * número só entra quando ela não o traz.
 */
const reasons = (e: unknown): string =>
  e instanceof ApiError
    ? [
        ...((e.details?.errors ?? []) as { message: string; seq?: number }[]).map(({ message, seq }) =>
          seq && /^Parcela (\d+)/.exec(message)?.[1] !== String(seq) ? `Parcela ${seq}: ${message}` : message,
        ),
        ...Object.values(e.fieldErrors),
      ].join('\n')
    : '';

const row = (): CalculationItemInput => ({
  seq: 1,
  date: null,
  value: null,
  interestFrom: null,
  description: '',
  kind: 'DEBIT',
});

/** Cálculo de débitos: dados, juros, multas e honorários, e as parcelas; salva como rascunho ou calcula. */
export default function CalculationPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const perms = usePerms();
  const [input, setInput] = useState(() => defaultInput(today()));
  const [matter, setMatter] = useState<AcOption | null>(null);
  const [contact, setContact] = useState<AcOption | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(() => (location.state as { error?: string } | null)?.error ?? '');
  const detail = useQuery({
    queryKey: ['calculation', id],
    enabled: !!id,
    queryFn: ({ signal }) => api.get<Detail>(`/calculations/${id}`, undefined, { signal }),
  });
  const indices = useQuery({
    queryKey: ['calculation-indices'],
    queryFn: ({ signal }) => api.get<{ items: IndexInfo[] }>('/calculations/indices', undefined, { signal }),
  });
  const loadedId = useRef<string | undefined>(undefined);
  const editor = useEditorGuard({ input, matter, contact }, busy, !id || !!detail.data, detail.data);
  const latest = useRef(editor);
  latest.current = editor;
  useEffect(() => {
    // O motivo trazido do cálculo novo vale só para esta abertura: recarregar a página ou voltar a ela não o repete.
    if (location.state) navigate(`${location.pathname}${location.search}`, { replace: true });
  }, []);
  useEffect(() => {
    if (!detail.data || (editor.dirty && loadedId.current === id)) return;
    loadedId.current = id;
    editor.hydrate();
    setInput(detail.data.input);
    setMatter(detail.data.matter ? { id: detail.data.matter.id, label: detail.data.matter.title } : null);
    setContact(detail.data.contact ? { id: detail.data.contact.id, label: detail.data.contact.name } : null);
  }, [detail.data]);
  useEffect(() => {
    if (id) return;
    let active = true;
    // O vínculo do endereço não conta como alteração, mas também não apaga o aviso do que já foi digitado.
    const link = (apply: () => void) => {
      if (!active) return;
      if (!latest.current.dirty) latest.current.hydrate();
      apply();
    };
    const matterId = params.get('matterId');
    const contactId = params.get('contactId');
    if (matterId)
      void api
        .get<{ id: string; title: string }>(`/matters/${matterId}`)
        .then((r) => link(() => setMatter({ id: r.id, label: r.title })))
        .catch((e) => {
          if (active) setError(errorMessage(e));
        });
    if (contactId)
      void api
        .get<{ id: string; name: string }>(`/contacts/${contactId}`)
        .then((r) => link(() => setContact({ id: r.id, label: r.name })))
        .catch((e) => {
          if (active) setError(errorMessage(e));
        });
    return () => {
      active = false;
    };
  }, [id, params]);
  const editable = !perms.readOnly && (!id || detail.data?.canManage === true);
  const change = (patch: Partial<CalculationInput>) => setInput((i) => ({ ...i, ...patch }));

  /** Processando → resultado no mesmo aviso; `fn` devolve a mensagem de conclusão e pode atualizar a etapa. */
  const action = async (loading: string, fn: (toastId: ToastId) => Promise<string>) => {
    setBusy(true);
    setError('');
    const toastId = toast.loading(loading);
    try {
      toast.success(await fn(toastId), { id: toastId });
    } catch (e) {
      // Os motivos ficam junto ao formulário; o aviso informa a falha da ação.
      setError(reasons(e));
      toast.error(errorMessage(e), { id: toastId });
    } finally {
      setBusy(false);
    }
  };
  /** Grava o cálculo; `stay` mantém a navegação com quem chamou (o "Salvar e calcular" segue para a memória). */
  const save = async (stay = false) => {
    const body = {
      input,
      matterId: matter?.id ?? null,
      contactId: contact?.id ?? null,
      expectedUpdatedAt: id ? detail.data?.updatedAt : undefined,
    };
    const r = id
      ? await api.put<{ id: string }>(`/calculations/${id}`, body)
      : await api.post<{ id: string }>('/calculations', body);
    editor.commit();
    await qc.invalidateQueries({ queryKey: ['calculations'] });
    // Cada gravação muda a versão: sem relê-la, a seguinte levaria a antiga e seria recusada como de outra sessão.
    if (id) await detail.refetch();
    else if (!stay) navigate(`/app/calculos/${r.id}`, { replace: true });
    return r.id;
  };
  const duplicate = async () => {
    if (editor.dirty) {
      const ok = await confirm({
        title: 'Duplicar sem as alterações?',
        message:
          'A cópia sai do cálculo como ele está salvo. As alterações não salvas desta tela serão perdidas.',
        confirmLabel: 'Duplicar',
        danger: true,
      });
      if (!ok) return;
    }
    await action('Duplicando cálculo…', async () => {
      const r = await api.post<{ id: string }>(`/calculations/${id}/duplicate`);
      editor.commit();
      navigate(`/app/calculos/${r.id}`);
      return 'Cálculo duplicado.';
    });
  };
  const remove = async () => {
    const ok = await confirm({
      title: 'Excluir cálculo?',
      message: 'As parcelas e os resultados salvos serão excluídos.',
      confirmLabel: 'Excluir',
      danger: true,
    });
    if (!ok) return;
    await action('Excluindo cálculo…', async () => {
      await api.del(`/calculations/${id}`);
      editor.commit();
      navigate('/app/calculos');
      return 'Cálculo excluído.';
    });
  };
  const saveDraft = () =>
    action('Salvando cálculo…', async () => {
      await save();
      return 'Cálculo salvo.';
    });
  const saveAndRun = () =>
    action('Salvando cálculo…', async (toastId) => {
      const savedId = await save(true);
      toast.loading('Cálculo salvo. Calculando os valores…', { id: toastId });
      const { result } = await api.post<ComputeResponse>(`/calculations/${savedId}/run`).catch((e) => {
        // O cálculo novo já existe: segue para a tela dele, com o motivo, para a próxima tentativa não criar outro.
        if (!id) {
          latest.current.commit();
          navigate(`/app/calculos/${savedId}`, { replace: true, state: { error: reasons(e) } });
        } else void detail.refetch(); // a resposta pode ter se perdido com o cálculo já gravado
        throw e;
      });
      await qc.invalidateQueries({ queryKey: ['calculation', savedId] });
      latest.current.commit();
      navigate(`/app/calculos/${savedId}/memoria`, { replace: !id });
      return warningNotes(result.warnings).length
        ? 'Cálculo salvo e calculado. Confira os avisos na memória.'
        : 'Cálculo salvo e calculado.';
    });

  if (id && detail.isPending) return <PageLoading />;
  if (detail.error)
    return (
      <>
        <PageHeader title="Cálculo de débitos" />
        <ErrorCard error={detail.error} onRetry={() => detail.refetch()} />
      </>
    );
  return (
    // `calc-module` não tem estilo: é o escopo da auditoria de acessibilidade do E2E (34-calculations).
    <div className="calc-module min-w-0">
      <PageHeader
        title={id ? 'Cálculo de débitos' : 'Novo cálculo'}
        subtitle={id ? STATUS[detail.data?.status ?? 'DRAFT'] : undefined}
        actions={
          id && (
            <>
              <IconButton label="Duplicar" disabled={busy || perms.readOnly} onClick={duplicate}>
                <Icon name="copy" />
              </IconButton>
              {editable && (
                <IconButton label="Excluir" disabled={busy} onClick={remove}>
                  <Icon name="trash-alt" />
                </IconButton>
              )}
              {detail.data?.lastResult && (
                <Button
                  variant="outline"
                  icon={<Icon name="receipt" />}
                  onClick={() => navigate(`/app/calculos/${id}/memoria`)}
                >
                  Ver memória de cálculo
                </Button>
              )}
            </>
          )
        }
      />
      <div className="stack">
        {editor.remoteChanged && (
          <Banner tone="warning">
            O cálculo mudou em outra sessão. Suas alterações foram mantidas; confira antes de salvar.
          </Banner>
        )}
        {error && (
          <Banner tone="danger">
            <span className="whitespace-pre-line">{error}</span>
          </Banner>
        )}
        {detail.data?.status === 'STALE' && (
          <Banner tone="warning">Os índices foram revisados. Recalcule para usar as séries atuais.</Banner>
        )}
        <fieldset disabled={!editable || busy} className="stack m-0 min-w-0 border-0 p-0">
          <CalculationDataCard
            input={input}
            change={change}
            matter={matter}
            onMatterChange={setMatter}
            contact={contact}
            onContactChange={setContact}
            indices={indices.data?.items}
          />
          <InterestCard input={input} change={change} />
          <AdjustmentsCard input={input} change={change} />
          <InstallmentsCard input={input} change={change} />
        </fieldset>
      </div>
      <div className="form-actions">
        <Button variant="outline" disabled={!editable || busy} onClick={saveDraft}>
          Salvar rascunho
        </Button>
        <Button disabled={!editable || busy} onClick={saveAndRun}>
          Salvar e calcular
        </Button>
      </div>
    </div>
  );
}

/** Descrição, vínculos e regra de correção monetária. */
function CalculationDataCard({
  input,
  change,
  matter,
  onMatterChange,
  contact,
  onContactChange,
  indices,
}: SectionProps & {
  matter: AcOption | null;
  onMatterChange: (value: AcOption | null) => void;
  contact: AcOption | null;
  onContactChange: (value: AcOption | null) => void;
  indices: IndexInfo[] | undefined;
}) {
  const selected = indices?.find((i) => i.code === input.index);
  const coverage =
    input.index === 'NONE'
      ? undefined
      : selected?.available === false
        ? (selected.unavailableReason ?? undefined)
        : selected?.coveredThrough
          ? `Série disponível até ${date(selected.coveredThrough)}`
          : 'Série ainda sem cobertura.';
  const indexOptions = INDEX_CODES.map((value) => {
    // Índice sem fonte (IPC-IBGE): indisponível na escolha; um cálculo que já o usa continua exibindo-o.
    const unavailable = indices?.find((i) => i.code === value)?.available === false;
    return {
      value,
      label: unavailable ? `${INDEX_LABELS[value]} — indisponível` : INDEX_LABELS[value],
      disabled: unavailable && value !== input.index,
    };
  });
  return (
    <Card title="Dados do cálculo">
      <FormStack>
        <FormRow cols={3}>
          <Field label="Descrição" htmlFor="calc-description">
            <TextInput
              id="calc-description"
              maxLength={400}
              value={input.description}
              onChange={(e) => change({ description: e.target.value })}
            />
          </Field>
          <Field label="Processo">
            <Autocomplete
              aria-label="Processo"
              value={matter}
              onChange={onMatterChange}
              load={suggest('matter')}
              placeholder="Vincular processo"
            />
          </Field>
          <Field label="Pessoa">
            <Autocomplete
              aria-label="Pessoa"
              value={contact}
              onChange={onContactChange}
              load={suggest('contact')}
              placeholder="Vincular pessoa"
            />
          </Field>
        </FormRow>
        <FormRow cols={3}>
          <Field label="Atualizar até" htmlFor="calc-date">
            <DateInput
              id="calc-date"
              value={input.updateDate}
              onChange={(value) => change({ updateDate: value ?? '' })}
            />
          </Field>
          <Field label="Índice de correção" htmlFor="calc-index" hint={coverage}>
            <Select
              id="calc-index"
              value={input.index}
              onChange={(e) => change({ index: e.target.value as CalculationInput['index'] })}
              options={indexOptions}
            />
          </Field>
        </FormRow>
        <div className={checks}>
          <Checkbox
            label="Aplicar deflação"
            checked={input.deflate}
            onCheckedChange={(checked) => change({ deflate: checked === true })}
          />
        </div>
      </FormStack>
    </Card>
  );
}

/** Modalidade de juros e os parâmetros de cada uma. */
function InterestCard({ input, change }: SectionProps) {
  const interest = input.interest;
  const hint =
    interest.kind === 'SELIC_DAILY' && input.index !== 'NONE'
      ? warningMessage({ code: 'SELIC_WITH_CORRECTION' })
      : interest.kind === 'SAVINGS'
        ? 'Uma taxa mensal a cada virada de mês, sem proporcional aos dias.'
        : undefined;
  const switchInterest = (kind: InterestKind) =>
    change({
      interest:
        kind === 'COUNTING'
          ? { kind, ratePct: '1', period: 'MONTH', compound: false, proRata: true }
          : kind === 'LEGAL_RATE_12_6'
            ? { kind, cutover12Date: '2003-02-12', legalRateStartDate: '2024-08-30' }
            : ({ kind } as InterestRule),
    });
  return (
    <Card title="Juros">
      <FormStack>
        <FormRow cols={3}>
          <Field label="Modalidade" htmlFor="calc-interest" hint={hint}>
            <Select
              id="calc-interest"
              value={interest.kind}
              onChange={(e) => switchInterest(e.target.value as InterestKind)}
              options={INTEREST_OPTIONS}
            />
          </Field>
          {interest.kind === 'COUNTING' && (
            <>
              <Field label="Taxa" htmlFor="calc-rate">
                <PercentInput
                  id="calc-rate"
                  value={interest.ratePct}
                  onChange={(value) => change({ interest: { ...interest, ratePct: value ?? '' } })}
                />
              </Field>
              <Field label="Período" htmlFor="calc-period">
                <Select
                  id="calc-period"
                  value={interest.period}
                  onChange={(e) =>
                    change({ interest: { ...interest, period: e.target.value as 'DAY' | 'MONTH' | 'YEAR' } })
                  }
                  options={PERIODS}
                />
              </Field>
            </>
          )}
          {interest.kind === 'LEGAL_RATE_12_6' && (
            <>
              <Field label="Início dos juros de 12%" htmlFor="calc-cutover">
                <DateInput
                  id="calc-cutover"
                  value={interest.cutover12Date ?? '2003-02-12'}
                  onChange={(value) => change({ interest: { ...interest, cutover12Date: value ?? '' } })}
                />
              </Field>
              <Field label="Início da Taxa Legal" htmlFor="calc-legal">
                <DateInput
                  id="calc-legal"
                  value={interest.legalRateStartDate ?? '2024-08-30'}
                  onChange={(value) => change({ interest: { ...interest, legalRateStartDate: value ?? '' } })}
                />
              </Field>
            </>
          )}
        </FormRow>
        {interest.kind === 'COUNTING' && (
          <div className={checks}>
            <Checkbox
              label="Juros compostos"
              checked={interest.compound}
              onCheckedChange={(checked) => change({ interest: { ...interest, compound: checked === true } })}
            />
            <Checkbox
              label="Proporcional aos dias"
              checked={interest.proRata}
              onCheckedChange={(checked) => change({ interest: { ...interest, proRata: checked === true } })}
            />
          </div>
        )}
      </FormStack>
    </Card>
  );
}

/** Multa, art. 523, honorários e o ajuste livre. */
function AdjustmentsCard({ input, change }: SectionProps) {
  const { penalty, attorneyFee, freeField } = input;
  const changeFree = (patch: Partial<NonNullable<CalculationInput['freeField']>>) => {
    const next = { description: '', value: '', ...freeField, ...patch };
    change({ freeField: next.description || next.value ? next : null });
  };
  return (
    <Card title="Multas, honorários e ajustes">
      <FormStack>
        <FormRow cols={3}>
          <Field label="Multa" htmlFor="calc-penalty">
            <PercentInput
              id="calc-penalty"
              value={penalty.percent}
              onChange={(value) => change({ penalty: { ...penalty, percent: value ?? '' } })}
            />
          </Field>
          <Field label="Art. 523" htmlFor="calc-523">
            <Select
              id="calc-523"
              value={input.article523}
              onChange={(e) => change({ article523: e.target.value as CalculationInput['article523'] })}
              options={ARTICLE_523}
            />
          </Field>
        </FormRow>
        <div className={checks}>
          <Checkbox
            label="Multa sobre juros"
            checked={penalty.onInterest}
            onCheckedChange={(checked) => change({ penalty: { ...penalty, onInterest: checked === true } })}
          />
          <Checkbox
            label="Multa nas parcelas futuras"
            checked={penalty.onFutureInstallments}
            onCheckedChange={(checked) =>
              change({ penalty: { ...penalty, onFutureInstallments: checked === true } })
            }
          />
        </div>
        <FormRow cols={3}>
          <Field label="Honorários" htmlFor="calc-fee-type">
            <Select
              id="calc-fee-type"
              value={attorneyFee.type}
              onChange={(e) =>
                change({ attorneyFee: { ...attorneyFee, type: e.target.value as 'PERCENT' | 'FIXED' } })
              }
              options={FEE_TYPES}
            />
          </Field>
          <Field label="Valor dos honorários" htmlFor="calc-fee">
            {attorneyFee.type === 'PERCENT' ? (
              <PercentInput
                id="calc-fee"
                value={attorneyFee.value}
                onChange={(value) => change({ attorneyFee: { ...attorneyFee, value: value ?? '' } })}
              />
            ) : (
              <MoneyInput
                id="calc-fee"
                value={attorneyFee.value}
                onChange={(value) => change({ attorneyFee: { ...attorneyFee, value: value ?? '' } })}
              />
            )}
          </Field>
        </FormRow>
        <div className={checks}>
          <Checkbox
            label="Honorários sobre multa"
            checked={attorneyFee.onPenalty}
            onCheckedChange={(checked) =>
              change({ attorneyFee: { ...attorneyFee, onPenalty: checked === true } })
            }
          />
        </div>
        <FormRow cols={3}>
          <Field label="Descrição do ajuste livre" htmlFor="calc-free-label">
            <TextInput
              id="calc-free-label"
              maxLength={100}
              value={freeField?.description ?? ''}
              onChange={(e) => changeFree({ description: e.target.value })}
            />
          </Field>
          <Field
            label="Valor do ajuste livre"
            htmlFor="calc-free-value"
            hint={
              freeField?.description && !Number(freeField.value)
                ? 'Sem valor, o ajuste não é salvo.'
                : undefined
            }
          >
            <MoneyInput
              id="calc-free-value"
              allowNegative
              value={freeField?.value ?? ''}
              onChange={(value) => changeFree({ value: value ?? '' })}
            />
          </Field>
        </FormRow>
      </FormStack>
    </Card>
  );
}

/** Parcelas, pagamentos (valores negativos) e custas, com geração de parcelas mensais a partir da primeira. */
function InstallmentsCard({ input, change }: SectionProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [count, setCount] = useState(12);
  const items = input.items;
  /** Símbolo da moeda da parcela anterior ao Real; `undefined` em reais ou sem data válida. */
  const oldCurrency = (it: CalculationItemInput) => {
    const symbol = it.date && isValidLocalDate(it.date) ? currencySymbol(it.date) : 'R$';
    return symbol === 'R$' ? undefined : symbol;
  };
  const first = items[0];
  const changeItem = (n: number, patch: Partial<CalculationItemInput>) =>
    change({ items: items.map((it, i) => (i === n ? { ...it, ...patch } : it)) });
  const generate = async () => {
    const start = first?.date;
    const from = first?.interestFrom;
    if (!start || !isValidLocalDate(start)) {
      toast.error('Informe uma data válida na parcela 1 para gerar as demais.');
      return;
    }
    if (from && !isValidLocalDate(from)) {
      toast.error('Corrija a data de “Juros a partir de” da parcela 1 para gerar as demais.');
      return;
    }
    if (!Number.isInteger(count) || count < 1 || count > MAX_ITEMS) {
      toast.error(`Informe de 1 a ${MAX_ITEMS} parcelas.`);
      return;
    }
    if (items.slice(1).some((it) => it.date || it.value || it.interestFrom || it.description)) {
      const ok = await confirm({
        title: 'Substituir as parcelas?',
        message: `A lista atual, com os pagamentos e as custas, será trocada por ${plural(count, 'parcela mensal', 'parcelas mensais')} a partir da primeira.`,
        confirmLabel: 'Substituir',
        danger: true,
      });
      if (!ok) return;
    }
    change({
      items: Array.from({ length: count }, (_, i) => {
        const date = plusMonthsClamped(start, i);
        // Os juros não começam antes do vencimento de cada parcela: a data que acompanha a primeira avança com ela; a
        // posterior, igual para todas (citação), vale enquanto for posterior ao vencimento.
        const interestFrom =
          !from || i === 0 ? from : from <= start ? plusMonthsClamped(from, i) : from > date ? from : date;
        return { ...first, seq: i + 1, date, interestFrom: interestFrom ?? null };
      }),
    });
  };
  return (
    <Card
      title="Parcelas, pagamentos e custas"
      meta="Pagamentos e abatimentos em valor negativo. Custas só têm correção monetária."
    >
      <div className="max-w-full overflow-auto">
        {/* No celular cada parcela vira um cartão com os campos em duas colunas (a grade de ~990 px rolava na horizontal). */}
        <TableSurface
          compact
          className="md:[&_input]:min-w-[140px] md:[&_select]:min-w-[140px] max-md:block max-md:[&_tbody]:grid max-md:[&_tbody]:gap-3 max-md:[&_thead]:sr-only"
          caption="Parcelas do cálculo"
        >
          <MatrixHeader>
            <MatrixRow>
              <MatrixHead>Data</MatrixHead>
              <MatrixHead>Valor</MatrixHead>
              <MatrixHead>Juros a partir de</MatrixHead>
              <MatrixHead>Descrição</MatrixHead>
              <MatrixHead>Tipo</MatrixHead>
              <MatrixHead>
                <span className="sr-only">Ações</span>
              </MatrixHead>
            </MatrixRow>
          </MatrixHeader>
          <MatrixBody>
            {items.map((it, n) => (
              <MatrixRow key={n} className={itemCard}>
                <MatrixCell data-label="Data" className={itemCell}>
                  <DateInput
                    aria-label={`Data da parcela ${n + 1}`}
                    value={it.date}
                    onChange={(value) => changeItem(n, { date: value })}
                  />
                </MatrixCell>
                <MatrixCell data-label="Valor" className={itemCell}>
                  <MoneyInput
                    aria-label={`Valor da parcela ${n + 1}`}
                    allowNegative
                    leadingIcon={
                      oldCurrency(it) && (
                        <span className="text-sm text-muted-foreground">{oldCurrency(it)}</span>
                      )
                    }
                    value={it.value}
                    onChange={(value) => changeItem(n, { value })}
                  />
                </MatrixCell>
                <MatrixCell data-label="Juros a partir de" className={itemCell}>
                  <DateInput
                    aria-label={`Juros da parcela ${n + 1}`}
                    value={it.interestFrom}
                    onChange={(value) => changeItem(n, { interestFrom: value })}
                  />
                </MatrixCell>
                <MatrixCell data-label="Descrição" className={cn(itemCell, 'max-md:col-span-2')}>
                  <TextInput
                    aria-label={`Descrição da parcela ${n + 1}`}
                    maxLength={50}
                    value={it.description}
                    onChange={(e) => changeItem(n, { description: e.target.value })}
                  />
                </MatrixCell>
                <MatrixCell data-label="Tipo" className={itemCell}>
                  <Select
                    aria-label={`Tipo da parcela ${n + 1}`}
                    value={it.kind}
                    onChange={(e) => changeItem(n, { kind: e.target.value as CalculationItemInput['kind'] })}
                    options={ITEM_KINDS}
                  />
                </MatrixCell>
                <MatrixCell className="max-md:col-span-2 max-md:flex max-md:justify-end max-md:p-0!">
                  <IconButton
                    label={`Remover parcela ${n + 1}`}
                    disabled={items.length === 1}
                    onClick={() => change({ items: items.filter((_, i) => i !== n) })}
                  >
                    <Icon name="trash-alt" />
                  </IconButton>
                </MatrixCell>
              </MatrixRow>
            ))}
          </MatrixBody>
        </TableSurface>
      </div>
      {items.some(oldCurrency) && <Banner className="mt-3">{UI_TEXT.currencyHelp}</Banner>}
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <AddLink disabled={items.length >= MAX_ITEMS} onClick={() => change({ items: [...items, row()] })}>
          Adicionar parcela
        </AddLink>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Quantidade de parcelas" htmlFor="calc-count" className="w-44">
            <TextInput
              id="calc-count"
              type="number"
              min={1}
              max={MAX_ITEMS}
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
            />
          </Field>
          <Button variant="outline" onClick={generate}>
            Gerar parcelas mensais
          </Button>
        </div>
      </div>
    </Card>
  );
}
