import { TableHeader as MatrixHeader, TableRow as MatrixRow, TableHead as MatrixHead, TableBody as MatrixBody, TableCell as MatrixCell } from '@orvya/ui/shadcn/table';
import { TableSurface } from '@orvya/ui';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Autocomplete,
  Banner,
  Button,
  Card,
  Checkbox,
  Field,
  Icon,
  IconButton,
  PageHeader,
  Select,
  Spinner,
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
import { INDEX_CODES } from '@orvya/shared/calc/engine/types';
import { INDEX_LABELS } from '@orvya/shared/calc/presentation/messages';
import { plusMonthsClamped } from '@orvya/shared/calc/engine/local-date';
import { api, ApiError, errorMessage } from '@/lib/api';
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
const row = (): CalculationItemInput => ({
  seq: 1,
  date: null,
  value: null,
  interestFrom: null,
  description: '',
  kind: 'DEBIT',
});
export default function CalculationPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate(),
    toast = useToast(),
    confirm = useConfirm(),
    qc = useQueryClient(),
    perms = usePerms();
  const [input, setInput] = useState(() => defaultInput(today()));
  const [matter, setMatter] = useState<AcOption | null>(null),
    [contact, setContact] = useState<AcOption | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [count, setCount] = useState(12);
  const detail = useQuery({
    queryKey: ['calculation', id],
    enabled: !!id,
    queryFn: ({ signal }) => api.get<Detail>(`/calculations/${id}`, undefined, { signal }),
  });
  const indices = useQuery({
    queryKey: ['calculation-indices'],
    queryFn: ({ signal }) =>
      api.get<{ items: { code: string; coveredThrough: string | null; available?: boolean; unavailableReason?: string | null }[] }>(
        '/calculations/indices',
        undefined,
        { signal },
      ),
  });
  const selectedIndex = indices.data?.items.find((i) => i.code === input.index);
  const loadedId = useRef<string | undefined>(undefined);
  const editor = useEditorGuard({ input, matter, contact }, busy, !id || !!detail.data, detail.data);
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
    const m = params.get('matterId'),
      c = params.get('contactId');
    if (m)
      void api
        .get<{ id: string; title: string }>(`/matters/${m}`)
        .then((r) => {
          if (active) {
            editor.hydrate();
            setMatter({ id: r.id, label: r.title });
          }
        })
        .catch((e) => {
          if (active) setError(errorMessage(e));
        });
    if (c)
      void api
        .get<{ id: string; name: string }>(`/contacts/${c}`)
        .then((r) => {
          if (active) {
            editor.hydrate();
            setContact({ id: r.id, label: r.name });
          }
        })
        .catch((e) => {
          if (active) setError(errorMessage(e));
        });
    return () => {
      active = false;
    };
  }, [id, params]);
  const editable = !perms.readOnly && (!id || detail.data?.canManage === true);
  const change = (patch: Partial<CalculationInput>) => {
    setInput((i) => ({ ...i, ...patch }));
  };
  const changeItem = (n: number, patch: Partial<CalculationItemInput>) =>
    change({ items: input.items.map((it, i) => (i === n ? { ...it, ...patch } : it)) });
  /** Processando → resultado no mesmo aviso; `fn` devolve a mensagem de conclusão e pode atualizar a etapa. */
  const action = async (loading: string, fn: (toastId: ToastId) => Promise<string>) => {
    setBusy(true);
    setError('');
    const toastId = toast.loading(loading);
    try {
      toast.success(await fn(toastId), { id: toastId });
    } catch (e) {
      const errors =
        e instanceof ApiError
          ? (e.details?.errors as { message: string; seq?: number }[] | undefined)
          : undefined;
      // Os erros de cada parcela ficam junto ao formulário; o aviso informa a falha da ação.
      if (errors?.length) setError(errors.map((e) => `${e.seq ? `Parcela ${e.seq}: ` : ''}${e.message}`).join('\n'));
      toast.error(errorMessage(e), { id: toastId });
    } finally {
      setBusy(false);
    }
  };
  /** Grava o cálculo; `stay` mantém a navegação com quem chamou (o "Salvar e calcular" segue para a memória). */
  const save = async (stay = false) => {
    const body = { input, matterId: matter?.id ?? null, contactId: contact?.id ?? null, expectedUpdatedAt: id ? detail.data?.updatedAt : undefined };
    const r = id
      ? await api.put<{ id: string }>(`/calculations/${id}`, body)
      : await api.post<{ id: string }>('/calculations', body);
    editor.commit();
    await qc.invalidateQueries({ queryKey: ['calculations'] });
    if (!id && !stay) navigate(`/app/calculos/${r.id}`, { replace: true });
    return r.id;
  };
  const interest = input.interest;
  const switchInterest = (kind: InterestKind) =>
    change({
      interest:
        kind === 'COUNTING'
          ? { kind, ratePct: '1', period: 'MONTH', compound: false, proRata: true }
          : kind === 'LEGAL_RATE_12_6'
            ? { kind, cutover12Date: '2003-02-12', legalRateStartDate: '2024-08-30' }
            : ({ kind } as InterestRule),
    });
  if (id && detail.isPending) return <Spinner />;
  if (detail.error) return <Banner tone="danger">{errorMessage(detail.error)}</Banner>;
  return (
    // `calc-module` não tem estilo: é o escopo da auditoria de acessibilidade do E2E (34-calculations).
    <div className="calc-module grid min-w-0 gap-3">
      <PageHeader
        title={id ? 'Cálculo de débitos' : 'Novo cálculo'}
        subtitle={
          id
            ? STATUS[detail.data?.status ?? 'DRAFT']
            : 'Preencha as parcelas e escolha as regras de atualização.'
        }
        actions={
          id && (
            <>
              <IconButton
                label="Duplicar"
                disabled={busy || perms.readOnly}
                onClick={() =>
                  action('Duplicando cálculo…', async () => {
                    const r = await api.post<{ id: string }>(`/calculations/${id}/duplicate`);
                    editor.commit();
                    navigate(`/app/calculos/${r.id}`);
                    return 'Cálculo duplicado.';
                  })
                }
              >
                <Icon name="content_copy" size={18} />
              </IconButton>
              {editable && (
                <IconButton
                  label="Excluir"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      !(await confirm({
                        title: 'Excluir cálculo?',
                        message: 'As parcelas e os resultados salvos serão excluídos.',
                        confirmLabel: 'Excluir',
                        danger: true,
                      }))
                    )
                      return;
                    await action('Excluindo cálculo…', async () => {
                      await api.del(`/calculations/${id}`);
                      editor.commit();
                      navigate('/app/calculos');
                      return 'Cálculo excluído.';
                    });
                  }}
                >
                  <Icon name="delete" size={18} />
                </IconButton>
              )}
              {detail.data?.lastResult && (
                <Button variant="outline" icon={<Icon name="receipt_long" size={18} />} onClick={() => navigate(`/app/calculos/${id}/memoria`)}>
                  Ver memória de cálculo
                </Button>
              )}
            </>
          )
        }
      />
      {editor.remoteChanged && <Banner tone="warning">O cálculo foi atualizado em outra sessão. Suas alterações locais foram preservadas; confira a versão atual antes de salvar.</Banner>}
      {error && (
        <Banner tone="danger">
          <span style={{ whiteSpace: 'pre-line' }}>{error}</span>
        </Banner>
      )}
      {detail.data?.status === 'STALE' && (
        <Banner tone="warning">
          Os índices utilizados foram revisados. O resultado salvo permanece disponível; recalcule para usar
          as séries atuais.
        </Banner>
      )}
      <fieldset disabled={!editable || busy} className="m-0 grid min-w-0 gap-3 border-0 p-0">
        <Card title="Dados do cálculo">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] items-center gap-3">
            <Field label="Descrição" htmlFor="calc-description">
              <TextInput
                id="calc-description"
                maxLength={400}
                value={input.description}
                onChange={(e) => change({ description: e.target.value })}
              />
            </Field>
            <Field label="Atualizar até" htmlFor="calc-date">
              <TextInput
                id="calc-date"
                type="date"
                value={input.updateDate}
                onChange={(e) => change({ updateDate: e.target.value })}
              />
            </Field>
            <Field label="Processo">
              <Autocomplete
                aria-label="Processo"
                value={matter}
                onChange={setMatter}
                load={suggest('matter')}
                placeholder="Vincular processo"
              />
            </Field>
            <Field label="Pessoa">
              <Autocomplete
                aria-label="Pessoa"
                value={contact}
                onChange={setContact}
                load={suggest('contact')}
                placeholder="Vincular pessoa"
              />
            </Field>
            <Field label="Índice de correção" htmlFor="calc-index">
              <Select
                id="calc-index"
                value={input.index}
                onChange={(e) => change({ index: e.target.value as CalculationInput['index'] })}
                options={INDEX_CODES.map((value) => {
                  // Índice sem fonte (IPC-IBGE): indisponível na escolha; um cálculo que já o usa continua exibindo-o.
                  const unavailable = indices.data?.items.find((i) => i.code === value)?.available === false;
                  return {
                    value,
                    label: unavailable ? `${INDEX_LABELS[value]} — indisponível` : INDEX_LABELS[value],
                    disabled: unavailable && value !== input.index,
                  };
                })}
              />
              <small>
                {input.index !== 'NONE' &&
                  (selectedIndex?.available === false
                    ? selectedIndex.unavailableReason
                    : selectedIndex?.coveredThrough
                      ? `Série disponível até ${selectedIndex.coveredThrough}`
                      : 'Série ainda sem cobertura. Consulte a atualização no painel.')}
              </small>
            </Field>
            <Checkbox
              label="Aplicar deflação"
              checked={input.deflate}
              onCheckedChange={(checked) => change({ deflate: (checked === true) })}
            />
          </div>
        </Card>
        <Card title="Juros">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] items-center gap-3">
            <Field label="Modalidade" htmlFor="calc-interest">
              <Select
                id="calc-interest"
                value={interest.kind}
                onChange={(e) => switchInterest(e.target.value as InterestKind)}
                options={Object.entries(INTEREST).map(([value, label]) => ({ value, label }))}
              />
            </Field>
            {interest.kind === 'COUNTING' && (
              <>
                <Field label="Taxa (%)" htmlFor="calc-rate">
                  <TextInput
                    id="calc-rate"
                    type="number"
                    step="any"
                    value={interest.ratePct}
                    onChange={(e) => change({ interest: { ...interest, ratePct: e.target.value } })}
                  />
                </Field>
                <Field label="Período" htmlFor="calc-period">
                  <Select
                    id="calc-period"
                    value={interest.period}
                    onChange={(e) =>
                      change({
                        interest: { ...interest, period: e.target.value as 'DAY' | 'MONTH' | 'YEAR' },
                      })
                    }
                    options={[
                      { value: 'DAY', label: 'Dia' },
                      { value: 'MONTH', label: 'Mês' },
                      { value: 'YEAR', label: 'Ano' },
                    ]}
                  />
                </Field>
                <Checkbox
                  label="Juros compostos"
                  checked={interest.compound}
                  onCheckedChange={(checked) => change({ interest: { ...interest, compound: (checked === true) } })}
                />
                <Checkbox
                  label="Proporcional aos dias"
                  checked={interest.proRata}
                  onCheckedChange={(checked) => change({ interest: { ...interest, proRata: (checked === true) } })}
                />
              </>
            )}
            {interest.kind === 'LEGAL_RATE_12_6' && (
              <>
                <Field label="Início dos juros de 12%" htmlFor="calc-cutover">
                  <TextInput
                    type="date"
                    id="calc-cutover"
                    value={interest.cutover12Date ?? '2003-02-12'}
                    onChange={(e) => change({ interest: { ...interest, cutover12Date: e.target.value } })}
                  />
                </Field>
                <Field label="Início da Taxa Legal" htmlFor="calc-legal">
                  <TextInput
                    type="date"
                    id="calc-legal"
                    value={interest.legalRateStartDate ?? '2024-08-30'}
                    onChange={(e) =>
                      change({ interest: { ...interest, legalRateStartDate: e.target.value } })
                    }
                  />
                </Field>
              </>
            )}
          </div>
        </Card>
        <Card title="Multas, honorários e ajustes">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] items-center gap-3">
            <Field label="Multa (%)" htmlFor="calc-penalty">
              <TextInput
                type="number"
                step="any"
                id="calc-penalty"
                value={input.penalty.percent}
                onChange={(e) => change({ penalty: { ...input.penalty, percent: e.target.value } })}
              />
            </Field>
            <Checkbox
              label="Multa sobre juros"
              checked={input.penalty.onInterest}
              onCheckedChange={(checked) => change({ penalty: { ...input.penalty, onInterest: (checked === true) } })}
            />
            <Checkbox
              label="Multa nas parcelas futuras"
              checked={input.penalty.onFutureInstallments}
              onCheckedChange={(checked) =>
                change({ penalty: { ...input.penalty, onFutureInstallments: (checked === true) } })}
            />
            <Field label="Honorários" htmlFor="calc-fee-type">
              <Select
                id="calc-fee-type"
                value={input.attorneyFee.type}
                onChange={(e) =>
                  change({
                    attorneyFee: { ...input.attorneyFee, type: e.target.value as 'PERCENT' | 'FIXED' },
                  })
                }
                options={[
                  { value: 'PERCENT', label: 'Percentual' },
                  { value: 'FIXED', label: 'Valor fixo' },
                ]}
              />
            </Field>
            <Field label="Valor dos honorários" htmlFor="calc-fee">
              <TextInput
                type="number"
                step="any"
                id="calc-fee"
                value={input.attorneyFee.value}
                onChange={(e) => change({ attorneyFee: { ...input.attorneyFee, value: e.target.value } })}
              />
            </Field>
            <Checkbox
              label="Honorários sobre multa"
              checked={input.attorneyFee.onPenalty}
              onCheckedChange={(checked) =>
                change({ attorneyFee: { ...input.attorneyFee, onPenalty: (checked === true) } })}
            />
            <Field label="Art. 523" htmlFor="calc-523">
              <Select
                id="calc-523"
                value={input.article523}
                onChange={(e) => change({ article523: e.target.value as CalculationInput['article523'] })}
                options={[
                  { value: 'NONE', label: 'Não aplicar' },
                  { value: 'FINE', label: 'Multa de 10%' },
                  { value: 'FINE_AND_FEES', label: 'Multa e honorários de 10%' },
                ]}
              />
            </Field>
            <Field label="Descrição do ajuste livre" htmlFor="calc-free-label">
              <TextInput
                id="calc-free-label"
                maxLength={100}
                value={input.freeField?.description ?? ''}
                onChange={(e) =>
                  change({ freeField: { description: e.target.value, value: input.freeField?.value ?? '0' } })
                }
              />
            </Field>
            <Field label="Valor do ajuste livre" htmlFor="calc-free-value">
              <TextInput
                type="number"
                step="0.01"
                id="calc-free-value"
                value={input.freeField?.value ?? ''}
                onChange={(e) =>
                  change({
                    freeField: e.target.value
                      ? { description: input.freeField?.description ?? '', value: e.target.value }
                      : null,
                  })
                }
              />
            </Field>
          </div>
        </Card>
        <Card title="Parcelas, pagamentos e custas">
          <p>
            Use valores negativos para pagamentos e abatimentos. Custas recebem apenas correção monetária.
          </p>
          <div className="max-w-full overflow-auto">
            <TableSurface compact className="[&_select]:min-w-[140px] [&_input]:min-w-[140px] [&_th]:bg-muted" caption="Parcelas do cálculo">
              <MatrixHeader>
                <MatrixRow>
                  <MatrixHead>Data</MatrixHead>
                  <MatrixHead>Valor (R$)</MatrixHead>
                  <MatrixHead>Juros a partir de</MatrixHead>
                  <MatrixHead>Descrição</MatrixHead>
                  <MatrixHead>Tipo</MatrixHead>
                  <MatrixHead>Ação</MatrixHead>
                </MatrixRow>
              </MatrixHeader>
              <MatrixBody>
                {input.items.map((it, n) => (
                  <MatrixRow key={n}>
                    <MatrixCell>
                      <TextInput
                        aria-label={`Data da parcela ${n + 1}`}
                        type="date"
                        value={it.date ?? ''}
                        onChange={(e) => changeItem(n, { date: e.target.value || null })}
                      />
                    </MatrixCell>
                    <MatrixCell>
                      <TextInput
                        aria-label={`Valor da parcela ${n + 1}`}
                        type="number"
                        step="0.01"
                        value={it.value ?? ''}
                        onChange={(e) => changeItem(n, { value: e.target.value || null })}
                      />
                    </MatrixCell>
                    <MatrixCell>
                      <TextInput
                        aria-label={`Juros da parcela ${n + 1}`}
                        type="date"
                        value={it.interestFrom ?? ''}
                        onChange={(e) => changeItem(n, { interestFrom: e.target.value || null })}
                      />
                    </MatrixCell>
                    <MatrixCell>
                      <TextInput
                        aria-label={`Descrição da parcela ${n + 1}`}
                        maxLength={50}
                        value={it.description}
                        onChange={(e) => changeItem(n, { description: e.target.value })}
                      />
                    </MatrixCell>
                    <MatrixCell>
                      <Select
                        aria-label={`Tipo da parcela ${n + 1}`}
                        value={it.kind}
                        onChange={(e) => changeItem(n, { kind: e.target.value as 'DEBIT' | 'COST' })}
                        options={[
                          { value: 'DEBIT', label: 'Débito / pagamento' },
                          { value: 'COST', label: 'Custas' },
                        ]}
                      />
                    </MatrixCell>
                    <MatrixCell>
                      <Button
                        variant="outline"
                        aria-label={`Remover parcela ${n + 1}`}
                        disabled={input.items.length === 1}
                        onClick={() => change({ items: input.items.filter((_, i) => i !== n) })}
                      >
                        Remover
                      </Button>
                    </MatrixCell>
                  </MatrixRow>
                ))}
              </MatrixBody>
            </TableSurface>
          </div>
          <div className="my-2 flex flex-wrap items-center gap-2 [&>input]:max-w-[120px]">
            <Button
              variant="outline"
              disabled={input.items.length >= 480}
              onClick={() => change({ items: [...input.items, row()] })}
            >
              Adicionar parcela
            </Button>
            <TextInput
              aria-label="Quantidade de parcelas mensais"
              type="number"
              min={1}
              max={480}
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
            />
            <Button
              variant="outline"
              disabled={!input.items[0]?.date || count < 1 || count > 480 || !Number.isInteger(count)}
              onClick={() => {
                const first = input.items[0];
                change({
                  items: Array.from({ length: count }, (_, i) => ({
                    ...first,
                    seq: i + 1,
                    date: plusMonthsClamped(first.date!, i),
                  })),
                });
              }}
            >
              Gerar parcelas mensais
            </Button>
          </div>
        </Card>
      </fieldset>
      <div className="my-2 flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="outline"
          disabled={!editable || busy}
          onClick={() =>
            action('Salvando cálculo…', async () => {
              await save();
              if (id) await detail.refetch();
              return 'Cálculo salvo.';
            })
          }
        >
          Salvar rascunho
        </Button>
        <Button
          disabled={!editable || busy}
          onClick={() =>
            action('Salvando cálculo…', async (toastId) => {
              const savedId = await save(true);
              toast.loading('Cálculo salvo. Calculando os valores…', { id: toastId });
              await api.post<ComputeResponse>(`/calculations/${savedId}/run`);
              await qc.invalidateQueries({ queryKey: ['calculation', savedId] });
              navigate(`/app/calculos/${savedId}/memoria`, { replace: !id });
              return 'Cálculo salvo e calculado.';
            })
          }
        >
          Salvar e calcular
        </Button>
      </div>
    </div>
  );
}
