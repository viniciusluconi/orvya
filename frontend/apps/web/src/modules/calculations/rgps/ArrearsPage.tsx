import { useState, type ComponentProps } from 'react';
import { useSearchParams } from 'react-router-dom';
import { TableHeader, TableRow, TableHead, TableBody, TableCell } from '@orvya/ui/shadcn/table';
import {
  AddLink,
  Badge,
  Banner,
  Card,
  Checkbox,
  DateInput,
  Disclosure,
  Field,
  FormRow,
  FormStack,
  Icon,
  IconButton,
  MoneyInput,
  PageHeader,
  PageLoading,
  PercentInput,
  Segmented,
  Select,
  TableSurface,
  TextInput,
  useConfirm,
} from '@orvya/ui';
import {
  BASE_HONORARIOS_OPTIONS,
  BASE_REAJUSTE_OPTIONS,
  CRITERIO_ABONO_OPTIONS,
  CRITERIO_ALCADA_OPTIONS,
  ENCADEAMENTO_CORRECAO_OPTIONS,
  ENCADEAMENTO_JUROS_OPTIONS,
  ESPECIE_OPTIONS,
  especieLabel,
  INICIO_SELIC_OPTIONS,
  TERMINO_SELIC_OPTIONS,
  VALOR_CAUSA_SITUACAO,
} from '@orvya/shared/calc/rgps/labels';
import { ErrorCard } from '@/components/ErrorCard';
import { plural } from '@/lib/format';
import { brl, dateBR, num, todayIso, ymBR, type RgpsKind } from './api';
import {
  ReadingButton,
  RgpsFormActions,
  RgpsHeaderActions,
  RgpsLinksFields,
  RgpsNotices,
  RgpsOutputs,
  useRgpsEditor,
  type ReadingOutcome,
  type RgpsEditor,
} from './RgpsEditor';

// ------------------------------------------------------------------ entrada (contrato CalculoAtrasadosApi)

type Consectarios = {
  encadeamentoCorrecao: string;
  encadeamentoJuros: string;
  opcaoInicioSelicEc113: string;
  opcaoTerminoSelicEc113: string;
  [extra: string]: unknown;
};
type Beneficio = {
  id?: string;
  especie: number | null;
  nb?: string;
  dib: string;
  dcb?: string | null;
  dadosRmi: {
    baseReajuste: string;
    valor: number | null;
    sb?: number | null;
    coeficiente?: number | null;
    irt?: number | null;
  };
  dadosReajuste: Record<string, string | number | boolean | null | undefined>;
  observacao?: string;
  excluido?: boolean;
  [extra: string]: unknown;
};
type OutroDebito = {
  data: string;
  valor: number | null;
  descricao: string;
  inicioJuros?: string | null;
  baseHonorariosMulta?: boolean;
};

export interface ArrearsInput {
  dadosProcesso: {
    numero: string;
    protocolo: string;
    citacao?: string | null;
    transito?: string | null;
    valorCausa?: number | null;
  };
  opcoesCalculo: {
    dataAtualizacao: string;
    consectariosPrincipal: Consectarios;
    consectariosAcessorios: Consectarios;
    inicioDiferencas?: string | null;
    terminoDiferencas?: string | null;
    aplicarPrescricao?: boolean;
    criterioDeducaoAlcada: string;
    deduzirExcedenteAlcada: boolean;
    percentualAcordo?: number | null;
  };
  beneficiosDevidos: Beneficio[];
  beneficiosPagos: Beneficio[];
  periodosBeneficioVantajoso: unknown[];
  descontos: unknown[];
  acrescimos: unknown[];
  outroDebitos: OutroDebito[];
  honorarios: {
    baseIncidencia: string;
    percentual?: number | null;
    valorArbitrado?: number | null;
    dataArbitramento?: string | null;
    termoFinal?: string | null;
    limite?: number | null;
    limiteEmSalariosMinimos?: number | null;
    descontarBeneficio: boolean;
    aplicarFaixasArt85Cpc: boolean;
    dataSentenca?: string | null;
  };
  honorariosContratuais?: { destacar: boolean; percentual?: number | null };
  multa: {
    baseIncidencia: string;
    percentual?: number | null;
    valorArbitrado?: number | null;
    dataArbitramento?: string | null;
    limite?: number | null;
  };
}

const consectarios = (): Consectarios => ({
  encadeamentoCorrecao: 'MANUAL_EM_VIGOR_PREVIDENCIARIO',
  encadeamentoJuros: 'MANUAL_EM_VIGOR_PREVIDENCIARIO',
  opcaoInicioSelicEc113: 'DEZEMBRO_2021',
  opcaoTerminoSelicEc113: 'DATA_ATUALIZACAO',
});
const newBenefit = (): Beneficio => ({
  id: Math.random().toString(36).slice(2, 10),
  especie: 42,
  nb: '',
  dib: '',
  dcb: null,
  dadosRmi: { baseReajuste: 'BENEFICIO_INDEPENDENTE', valor: null },
  dadosReajuste: {},
});

const defaults = (): ArrearsInput => ({
  dadosProcesso: { numero: '', protocolo: '', citacao: null, transito: null, valorCausa: null },
  opcoesCalculo: {
    dataAtualizacao: todayIso().slice(0, 7),
    consectariosPrincipal: consectarios(),
    consectariosAcessorios: consectarios(),
    aplicarPrescricao: true,
    criterioDeducaoAlcada: 'VENCIDAS_MAIS_12_VINCENDAS',
    deduzirExcedenteAlcada: false,
  },
  beneficiosDevidos: [newBenefit()],
  beneficiosPagos: [],
  periodosBeneficioVantajoso: [],
  descontos: [],
  acrescimos: [],
  outroDebitos: [],
  honorarios: { baseIncidencia: 'NAO_APURAR', descontarBeneficio: true, aplicarFaixasArt85Cpc: false },
  multa: { baseIncidencia: 'NAO_APURAR' },
});

/**
 * O valor da causa não mostra honorários, multa nem outros débitos: preenchidos antes de trocar o objetivo ou trazidos
 * por um arquivo de atrasados, iriam escondidos ao cálculo.
 */
const relevantInput = (input: ArrearsInput, kind: RgpsKind): ArrearsInput => {
  if (kind !== 'VALOR_CAUSA') return input;
  const { honorarios, multa, outroDebitos } = defaults();
  return { ...input, honorarios, multa, outroDebitos, honorariosContratuais: undefined };
};

const INPUT_KEYS = [
  'dadosProcesso',
  'opcoesCalculo',
  'beneficiosDevidos',
  'beneficiosPagos',
  'periodosBeneficioVantajoso',
  'descontos',
  'acrescimos',
  'outroDebitos',
  'honorarios',
  'honorariosContratuais',
  'multa',
] as const;

/** Fração da API (0,1) ↔ percentual do campo ("10"). */
const toPct = (fraction: number | null | undefined) =>
  fraction == null ? null : String(Math.round(fraction * 1_000_000) / 10_000);
const fromPct = (pct: string | null) =>
  pct == null || pct === '' ? null : Math.round(Number(pct) * 10_000) / 1_000_000;
const toMoney = (value: number | null | undefined) => (value == null ? null : value.toFixed(2));
const fromMoney = (value: string | null) => (value == null || value === '' ? null : Number(value));

/** Ano com quatro algarismos plausíveis: "05/03/2024" colado inteiro não vale como maio do ano 320. */
const MONTH = /^((?:19|20)\d{2})-(0[1-9]|1[0-2])$/;
/** Texto digitado → MM/AAAA. O teclado numérico do celular não tem barra, e "3/2024" vale como "03/2024". */
const monthText = (raw: string) => {
  const digits = raw
    .replace(/^(\d)\//, '0$1')
    .replace(/^[2-9]/, '0$&')
    .replace(/\D/g, '');
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2, 6)}` : digits;
};

/**
 * Competência AAAA-MM num campo MM/AAAA. Como nas datas, o texto incompleto ou inválido segue no valor, para o servidor
 * recusar: nunca vale o mês que estava antes.
 */
function MonthInput({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const valid = MONTH.test(value);
  const shown = value.replace(MONTH, '$2/$1');
  const change = (text: string) => onChange(text.replace(/^(0[1-9]|1[0-2])\/((?:19|20)\d{2})$/, '$2-$1'));
  return (
    <div>
      <TextInput
        id={id}
        inputMode="numeric"
        placeholder="MM/AAAA"
        invalid={!valid}
        aria-describedby={valid ? undefined : `${id}-erro`}
        value={shown}
        onChange={(e) => {
          const raw = e.target.value.trim();
          if (MONTH.test(raw)) onChange(raw);
          // A máscara só completa o que cresce no fim: ao apagar ou corrigir no meio, ela formaria outro mês.
          else if (raw.length > shown.length && raw.startsWith(shown)) change(monthText(raw));
          else change(raw.replace(/[^\d/]/g, ''));
        }}
        onBlur={() => {
          if (/^(\d\/|\d{2})\d{4}$/.test(shown)) change(monthText(shown));
        }}
      />
      {!valid && (
        <span id={`${id}-erro`} role="alert" className="text-xs text-destructive">
          Informe o mês no formato mm/aaaa.
        </span>
      )}
    </div>
  );
}

const decimalValue = (text: string) => (/\d/.test(text) ? Number(text.replace(',', '.')) : null);

/** Número com casas decimais livres (índice, quantidade de salários mínimos): guarda o texto enquanto se digita. */
function DecimalInput({
  value,
  onChange,
  ...rest
}: Omit<ComponentProps<typeof TextInput>, 'value' | 'onChange'> & {
  value: number | null | undefined;
  onChange: (v: number | null) => void;
}) {
  const [text, setText] = useState('');
  const shown = decimalValue(text) === (value ?? null) ? text : String(value ?? '').replace('.', ',');
  return (
    <TextInput
      {...rest}
      inputMode="decimal"
      value={shown}
      onChange={(e) => {
        const [int, ...decimals] = e.target.value
          .replace(/\./g, ',')
          .replace(/[^\d,]/g, '')
          .split(',');
        const next = decimals.length ? `${int},${decimals.join('')}` : int;
        setText(next);
        onChange(decimalValue(next));
      }}
    />
  );
}

/** RGPS Atrasados: liquidação de benefícios em atraso (devidos menos pagos) e valor da causa, pela Fábrica de Cálculos. */
export default function ArrearsPage() {
  const [params] = useSearchParams();
  const [kind, setKind] = useState<'ATRASADOS' | 'VALOR_CAUSA'>(
    params.get('tipo') === 'valor-causa' ? 'VALOR_CAUSA' : 'ATRASADOS',
  );
  const editor = useRgpsEditor<ArrearsInput>(kind, defaults, relevantInput);
  const confirm = useConfirm();
  const { input, patch } = editor;
  if (editor.id && editor.detail.isPending) return <PageLoading />;
  if (editor.detail.error)
    return (
      <>
        <PageHeader title="RGPS Atrasados" />
        <ErrorCard error={editor.detail.error} onRetry={() => editor.detail.refetch()} />
      </>
    );
  const currentKind = editor.currentKind as 'ATRASADOS' | 'VALOR_CAUSA';
  const liquidation = currentKind === 'ATRASADOS';
  const processo = input.dadosProcesso;
  const setProcesso = (value: Partial<ArrearsInput['dadosProcesso']>) =>
    patch({ dadosProcesso: { ...processo, ...value } });
  const o = input.opcoesCalculo;
  const setO = (value: Partial<ArrearsInput['opcoesCalculo']>) =>
    patch({ opcoesCalculo: { ...o, ...value } });
  // Critérios separados podem coincidir por um tempo; sem guardar a escolha, voltariam a seguir o principal.
  const setSeparateAccessories = (separate: boolean) =>
    editor.setOptions((current) => ({ ...current, acessoriosSeparados: separate || undefined }));
  const sameAccessories =
    editor.options.acessoriosSeparados !== true &&
    JSON.stringify(o.consectariosPrincipal) === JSON.stringify(o.consectariosAcessorios);
  const setPrincipal = (value: Partial<Consectarios>) => {
    const principal = { ...o.consectariosPrincipal, ...value };
    setSeparateAccessories(!sameAccessories);
    setO({
      consectariosPrincipal: principal,
      ...(sameAccessories ? { consectariosAcessorios: principal } : {}),
    });
  };
  const applyCalc = async (r: Record<string, unknown> | null): Promise<ReadingOutcome> => {
    if (!r || typeof r !== 'object') return 'empty';
    const source = (r.dados && typeof r.dados === 'object' ? r.dados : r) as Record<string, unknown>;
    const picked = Object.fromEntries(
      INPUT_KEYS.filter((k) => source[k] !== undefined).map((k) => [k, source[k]]),
    );
    if (!Object.keys(picked).length) return 'empty';
    if (
      !(await confirm({
        title: 'Abrir o arquivo da Fábrica?',
        message: 'Os dados do arquivo .calc vão substituir os dados atuais do cálculo.',
        confirmLabel: 'Abrir',
      }))
    )
      return 'cancelled';
    setSeparateAccessories(false);
    editor.setInput({ ...defaults(), ...(picked as Partial<ArrearsInput>) } as ArrearsInput);
    return 'imported';
  };

  return (
    <div className="calc-module min-w-0">
      <PageHeader
        title={
          editor.id
            ? editor.description || (liquidation ? 'RGPS Atrasados' : 'Valor da causa (RGPS)')
            : 'RGPS Atrasados'
        }
        actions={<RgpsHeaderActions editor={editor} />}
      />
      <div className="stack">
        <RgpsNotices editor={editor} />
        {!editor.id && (
          <Segmented
            ariaLabel="Objetivo do cálculo"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'ATRASADOS', label: 'Liquidação dos atrasados' },
              { value: 'VALOR_CAUSA', label: 'Valor da causa (alçada)' },
            ]}
          />
        )}
        <fieldset
          disabled={!editor.editable || editor.busy || editor.running}
          className="stack m-0 min-w-0 border-0 p-0"
        >
          <Card
            title="Dados do cálculo"
            action={
              <ReadingButton<Record<string, unknown>>
                type="calc-atrasados"
                label="Abrir arquivo .calc"
                accept=".calc,.json"
                onResult={applyCalc}
                disabled={!editor.integration.data?.active}
              />
            }
          >
            <FormStack>
              <RgpsLinksFields editor={editor} />
            </FormStack>
          </Card>

          <Card title="Processo">
            <FormRow cols={liquidation ? 5 : 4}>
              <Field label="Número do processo" required htmlFor="rgps-cnj">
                <TextInput
                  id="rgps-cnj"
                  placeholder="0000000-00.0000.0.00.0000"
                  maxLength={25}
                  value={processo.numero}
                  onChange={(e) => setProcesso({ numero: e.target.value.trim() })}
                />
              </Field>
              <Field label="Ajuizamento" required htmlFor="rgps-protocolo">
                <DateInput
                  id="rgps-protocolo"
                  value={processo.protocolo || null}
                  onChange={(v) => setProcesso({ protocolo: v ?? '' })}
                />
              </Field>
              {liquidation && (
                <Field label="Citação" required htmlFor="rgps-citacao">
                  <DateInput
                    id="rgps-citacao"
                    value={processo.citacao ?? null}
                    onChange={(v) => setProcesso({ citacao: v })}
                  />
                </Field>
              )}
              <Field label="Trânsito em julgado" htmlFor="rgps-transito">
                <DateInput
                  id="rgps-transito"
                  value={processo.transito ?? null}
                  onChange={(v) => setProcesso({ transito: v })}
                />
              </Field>
              <Field label="Valor da causa" htmlFor="rgps-valor-causa">
                <MoneyInput
                  id="rgps-valor-causa"
                  value={toMoney(processo.valorCausa)}
                  onChange={(v) => setProcesso({ valorCausa: fromMoney(v) })}
                />
              </Field>
            </FormRow>
          </Card>

          <Card title="Correção monetária e juros">
            <FormStack>
              <FormRow cols={3}>
                <Field label="Atualizar até" required htmlFor="rgps-atualizacao">
                  <MonthInput
                    id="rgps-atualizacao"
                    value={o.dataAtualizacao ?? ''}
                    onChange={(v) => setO({ dataAtualizacao: v })}
                  />
                </Field>
                <Field label="Início das diferenças" htmlFor="rgps-ini-dif">
                  <DateInput
                    id="rgps-ini-dif"
                    value={o.inicioDiferencas ?? null}
                    onChange={(v) => setO({ inicioDiferencas: v })}
                  />
                </Field>
                <Field label="Término das diferenças" htmlFor="rgps-fim-dif">
                  <DateInput
                    id="rgps-fim-dif"
                    value={o.terminoDiferencas ?? null}
                    onChange={(v) => setO({ terminoDiferencas: v })}
                  />
                </Field>
              </FormRow>
              <ConsectariosFields
                prefix="principal"
                title="Principal"
                value={o.consectariosPrincipal}
                onChange={setPrincipal}
              />
              <Checkbox
                label="Acessórios com os mesmos critérios do principal"
                checked={sameAccessories}
                onCheckedChange={(c) => {
                  setSeparateAccessories(c !== true);
                  setO({
                    consectariosAcessorios:
                      c === true
                        ? o.consectariosPrincipal
                        : { ...o.consectariosAcessorios, encadeamentoJuros: 'SEM_JUROS' },
                  });
                }}
              />
              {!sameAccessories && (
                <ConsectariosFields
                  prefix="acessorios"
                  title="Acessórios (honorários, multa e outros débitos)"
                  value={o.consectariosAcessorios}
                  onChange={(v) => {
                    setSeparateAccessories(true);
                    setO({ consectariosAcessorios: { ...o.consectariosAcessorios, ...v } });
                  }}
                />
              )}
              <FormRow cols={3}>
                <Field label="Critério da alçada" htmlFor="rgps-alcada">
                  <Select
                    id="rgps-alcada"
                    value={o.criterioDeducaoAlcada}
                    onChange={(e) => setO({ criterioDeducaoAlcada: e.target.value })}
                    options={CRITERIO_ALCADA_OPTIONS}
                  />
                </Field>
                <Field label="Acordo (percentual pago)" htmlFor="rgps-acordo" hint="Em branco, sem acordo.">
                  <PercentInput
                    id="rgps-acordo"
                    value={toPct(o.percentualAcordo)}
                    onChange={(v) => setO({ percentualAcordo: fromPct(v) })}
                  />
                </Field>
                <div className="flex flex-col justify-end gap-3">
                  <Checkbox
                    label="Aplicar a prescrição quinquenal"
                    checked={o.aplicarPrescricao === true}
                    onCheckedChange={(c) => setO({ aplicarPrescricao: c === true })}
                  />
                  <Checkbox
                    label="Deduzir o excedente de alçada (renúncia)"
                    checked={o.deduzirExcedenteAlcada}
                    onCheckedChange={(c) => setO({ deduzirExcedenteAlcada: c === true })}
                  />
                </div>
              </FormRow>
            </FormStack>
          </Card>

          <BenefitsEditor
            title="Benefícios devidos"
            items={input.beneficiosDevidos}
            onChange={(beneficiosDevidos) => patch({ beneficiosDevidos })}
          />
          <BenefitsEditor
            title="Benefícios pagos (a descontar)"
            paid
            items={input.beneficiosPagos}
            onChange={(beneficiosPagos) => patch({ beneficiosPagos })}
          />

          {liquidation && <FeesCard editor={editor} />}
          {liquidation && <DebtsCard editor={editor} />}
          {(input.descontos.length > 0 ||
            input.acrescimos.length > 0 ||
            input.periodosBeneficioVantajoso.length > 0) && (
            <Banner tone="info">
              O arquivo da Fábrica trouxe{' '}
              {new Intl.ListFormat('pt-BR').format(
                [
                  input.descontos.length > 0 && plural(input.descontos.length, 'desconto', 'descontos'),
                  input.acrescimos.length > 0 && plural(input.acrescimos.length, 'acréscimo', 'acréscimos'),
                  input.periodosBeneficioVantajoso.length > 0 &&
                    `${plural(input.periodosBeneficioVantajoso.length, 'período', 'períodos')} de benefício mais vantajoso`,
                ].filter((item) => item !== false),
              )}
              . Esses dados seguem no cálculo; para revisá-los, reabra o arquivo na Fábrica.
            </Banner>
          )}
        </fieldset>
        {currentKind === 'ATRASADOS' ? <ArrearsResult editor={editor} /> : <CauseResult editor={editor} />}
        <RgpsOutputs editor={editor} />
      </div>
      <RgpsFormActions
        editor={editor}
        runLabel={liquidation ? 'Salvar e calcular' : 'Salvar e apurar o valor da causa'}
      />
    </div>
  );
}

function ConsectariosFields({
  prefix,
  title,
  value,
  onChange,
}: {
  prefix: string;
  title: string;
  value: Consectarios;
  onChange: (v: Partial<Consectarios>) => void;
}) {
  return (
    <fieldset className="m-0 min-w-0 space-y-3 border-0 p-0">
      <legend className="mb-2 text-sm font-medium">{title}</legend>
      <FormRow cols={4}>
        <Field label="Correção monetária" htmlFor={`rgps-${prefix}-correcao`}>
          <Select
            id={`rgps-${prefix}-correcao`}
            value={value.encadeamentoCorrecao}
            onChange={(e) => onChange({ encadeamentoCorrecao: e.target.value })}
            options={ENCADEAMENTO_CORRECAO_OPTIONS.filter(
              (op) =>
                op.value !== 'CONFIGURADO_MANUALMENTE' ||
                value.encadeamentoCorrecao === 'CONFIGURADO_MANUALMENTE',
            )}
          />
        </Field>
        <Field label="Juros de mora" htmlFor={`rgps-${prefix}-juros`}>
          <Select
            id={`rgps-${prefix}-juros`}
            value={value.encadeamentoJuros}
            onChange={(e) => onChange({ encadeamentoJuros: e.target.value })}
            options={ENCADEAMENTO_JUROS_OPTIONS.filter(
              (op) =>
                op.value !== 'CONFIGURADO_MANUALMENTE' ||
                value.encadeamentoJuros === 'CONFIGURADO_MANUALMENTE',
            )}
          />
        </Field>
        <Field label="SELIC (EC 113/2021): início" htmlFor={`rgps-${prefix}-selic-ini`}>
          <Select
            id={`rgps-${prefix}-selic-ini`}
            value={value.opcaoInicioSelicEc113}
            onChange={(e) => onChange({ opcaoInicioSelicEc113: e.target.value })}
            options={INICIO_SELIC_OPTIONS}
          />
        </Field>
        <Field label="SELIC: término" htmlFor={`rgps-${prefix}-selic-fim`}>
          <Select
            id={`rgps-${prefix}-selic-fim`}
            value={value.opcaoTerminoSelicEc113}
            onChange={(e) => onChange({ opcaoTerminoSelicEc113: e.target.value })}
            options={TERMINO_SELIC_OPTIONS}
          />
        </Field>
      </FormRow>
      {(value.encadeamentoCorrecao === 'CONFIGURADO_MANUALMENTE' ||
        value.encadeamentoJuros === 'CONFIGURADO_MANUALMENTE') && (
        <p className="m-0 text-xs text-muted-foreground">
          Encadeamento configurado manualmente no arquivo da Fábrica: os períodos seguem como vieram.
        </p>
      )}
    </fieldset>
  );
}

function BenefitsEditor({
  title,
  items,
  onChange,
  paid,
}: {
  title: string;
  items: Beneficio[];
  onChange: (items: Beneficio[]) => void;
  paid?: boolean;
}) {
  const set = (i: number, value: Partial<Beneficio>) =>
    onChange(items.map((b, j) => (j === i ? { ...b, ...value } : b)));
  const setRmi = (i: number, value: Partial<Beneficio['dadosRmi']>) =>
    set(i, { dadosRmi: { ...items[i].dadosRmi, ...value } });
  const setReaj = (i: number, value: Beneficio['dadosReajuste']) =>
    set(i, { dadosReajuste: { ...items[i].dadosReajuste, ...value } });
  /** Os reajustes que só existem em DIB antiga caem com a data; o texto ainda incompleto não conta. */
  const setDib = (i: number, dib: string) => {
    const since = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(dib) && dib >= day;
    set(i, {
      dib,
      dadosReajuste: {
        ...items[i].dadosReajuste,
        ...(since('1992-07-01') ? { aplicarOs121: null } : {}),
        ...(since('1991-09-01') ? { aplicarReajuste147EmSet91: null } : {}),
      },
    });
  };
  return (
    <Card title={title} meta={paid ? 'Administrativos ou por tutela, recebidos no período.' : undefined}>
      <div className="space-y-4">
        {items.map((b, i) => {
          const r = b.dadosReajuste;
          return (
            <div key={b.id ?? i} className="space-y-3 rounded-md border border-border p-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">
                  {paid ? 'Benefício pago' : 'Benefício devido'} {i + 1}
                </span>
                <IconButton
                  className="ml-auto"
                  label={`Remover ${paid ? 'o benefício pago' : 'o benefício devido'} ${i + 1}`}
                  onClick={() => onChange(items.filter((_, j) => j !== i))}
                >
                  <Icon name="trash-alt" />
                </IconButton>
              </div>
              <FormRow cols={4}>
                <Field label="Espécie" required>
                  <Select
                    aria-label={`Espécie do benefício ${i + 1}`}
                    value={b.especie == null ? '' : String(b.especie)}
                    placeholder="Escolha"
                    onChange={(e) => set(i, { especie: e.target.value ? Number(e.target.value) : null })}
                    options={ESPECIE_OPTIONS.map((op) => ({ value: String(op.value), label: op.label }))}
                  />
                </Field>
                <Field label="NB">
                  <TextInput
                    aria-label={`NB do benefício ${i + 1}`}
                    maxLength={20}
                    value={b.nb ?? ''}
                    onChange={(e) => set(i, { nb: e.target.value })}
                  />
                </Field>
                <Field label="DIB" required>
                  <DateInput
                    aria-label={`DIB do benefício ${i + 1}`}
                    value={b.dib || null}
                    onChange={(v) => setDib(i, v ?? '')}
                  />
                </Field>
                <Field label="DCB">
                  <DateInput
                    aria-label={`DCB do benefício ${i + 1}`}
                    value={b.dcb ?? null}
                    onChange={(v) => set(i, { dcb: v })}
                  />
                </Field>
              </FormRow>
              <FormRow cols={4}>
                <Field label="RMI" required>
                  <MoneyInput
                    aria-label={`RMI do benefício ${i + 1}`}
                    value={toMoney(b.dadosRmi.valor)}
                    onChange={(v) => setRmi(i, { valor: fromMoney(v) })}
                  />
                </Field>
                <Field label="Base de reajuste">
                  <Select
                    aria-label={`Base de reajuste do benefício ${i + 1}`}
                    value={b.dadosRmi.baseReajuste}
                    onChange={(e) =>
                      setRmi(i, {
                        baseReajuste: e.target.value,
                        ...(e.target.value === 'SB_ORIGINARIO' ? {} : { sb: null, coeficiente: null }),
                      })
                    }
                    options={BASE_REAJUSTE_OPTIONS}
                  />
                </Field>
                <Field label="Índice de reposição do teto" hint="IRT, quando a RMI foi limitada ao teto.">
                  <DecimalInput
                    aria-label={`IRT do benefício ${i + 1}`}
                    value={b.dadosRmi.irt}
                    onChange={(irt) => setRmi(i, { irt })}
                  />
                </Field>
                <Field label="Computar a partir de" hint="Início dos efeitos financeiros.">
                  <DateInput
                    aria-label={`Efeitos financeiros do benefício ${i + 1}`}
                    value={(r.computarAPartirDe as string | undefined) ?? null}
                    onChange={(v) => setReaj(i, { computarAPartirDe: v })}
                  />
                </Field>
              </FormRow>
              {b.dadosRmi.baseReajuste === 'SB_ORIGINARIO' && (
                <FormRow cols={4}>
                  <Field label="Salário de benefício">
                    <MoneyInput
                      aria-label={`Salário de benefício ${i + 1}`}
                      value={toMoney(b.dadosRmi.sb)}
                      onChange={(v) => setRmi(i, { sb: fromMoney(v) })}
                    />
                  </Field>
                  <Field label="Coeficiente">
                    <PercentInput
                      aria-label={`Coeficiente ${i + 1}`}
                      value={toPct(b.dadosRmi.coeficiente)}
                      onChange={(v) => setRmi(i, { coeficiente: fromPct(v) })}
                    />
                  </Field>
                </FormRow>
              )}
              <Disclosure title="Reajuste, abono e acumulação">
                <div className="space-y-3 pt-2">
                  <FormRow cols={4}>
                    <Field label="Início do adicional de 25%">
                      <DateInput
                        aria-label={`Adicional de 25% do benefício ${i + 1}`}
                        value={(r.inicioAdicional25PorCento as string | undefined) ?? null}
                        onChange={(v) => setReaj(i, { inicioAdicional25PorCento: v })}
                      />
                    </Field>
                    <Field label="Referência do 1º reajuste" hint="DIB anterior.">
                      <DateInput
                        aria-label={`Referência do primeiro reajuste ${i + 1}`}
                        value={(r.referenciaPrimeiroReajuste as string | undefined) ?? null}
                        onChange={(v) => setReaj(i, { referenciaPrimeiroReajuste: v })}
                      />
                    </Field>
                    <Field label="Piso (percentual do mínimo)" hint="Para benefícios abaixo do mínimo.">
                      <PercentInput
                        aria-label={`Percentual do piso ${i + 1}`}
                        value={toPct(r.percentualPiso as number | undefined)}
                        onChange={(v) => setReaj(i, { percentualPiso: fromPct(v) })}
                      />
                    </Field>
                    <Field label="Abono nas extremidades">
                      <Select
                        aria-label={`Abono nas extremidades ${i + 1}`}
                        value={(r.criterioApuracaoAbono as string | undefined) ?? ''}
                        placeholder="Padrão da Fábrica"
                        onChange={(e) => setReaj(i, { criterioApuracaoAbono: e.target.value || null })}
                        options={CRITERIO_ABONO_OPTIONS}
                      />
                    </Field>
                  </FormRow>
                  <div className="flex flex-wrap gap-x-6 gap-y-3">
                    <Checkbox
                      label="Limitar a base de reajuste ao teto"
                      checked={r.limitarBaseReajuste === true}
                      onCheckedChange={(c) => setReaj(i, { limitarBaseReajuste: c === true })}
                    />
                    <Checkbox
                      label="Apurar a antecipação do abono"
                      checked={r.anteciparAbono === true}
                      onCheckedChange={(c) => setReaj(i, { anteciparAbono: c === true })}
                    />
                    <Checkbox
                      label="Acumulação (EC 103, art. 24, § 2º)"
                      checked={r.acumulacaoEc103 === true}
                      onCheckedChange={(c) => setReaj(i, { acumulacaoEc103: c === true })}
                    />
                    {paid && (
                      <Checkbox
                        label="Limitar os descontos ao benefício devido"
                        checked={r.limitarDescontos === true}
                        onCheckedChange={(c) => setReaj(i, { limitarDescontos: c === true })}
                      />
                    )}
                    {paid && (
                      <Checkbox
                        label="Reconstituir o desconto administrativo por acumulação"
                        checked={r.reconstituirDescontoAdmAcumulacao === true}
                        onCheckedChange={(c) => setReaj(i, { reconstituirDescontoAdmAcumulacao: c === true })}
                      />
                    )}
                    {b.dib && b.dib < '1992-07-01' && (
                      <Checkbox
                        label="Reajustes da OS 121 do INSS"
                        checked={r.aplicarOs121 === true}
                        onCheckedChange={(c) => setReaj(i, { aplicarOs121: c === true })}
                      />
                    )}
                    {b.dib && b.dib < '1991-09-01' && (
                      <Checkbox
                        label="Reajuste de 147,06% em set/91"
                        checked={r.aplicarReajuste147EmSet91 === true}
                        onCheckedChange={(c) => setReaj(i, { aplicarReajuste147EmSet91: c === true })}
                      />
                    )}
                  </div>
                </div>
              </Disclosure>
            </div>
          );
        })}
        <AddLink onClick={() => onChange([...items, newBenefit()])}>
          {paid ? 'Incluir benefício pago' : 'Incluir benefício devido'}
        </AddLink>
      </div>
    </Card>
  );
}

const isProportional = (base: string) => base === 'VALOR_DA_CONDENACAO' || base === 'VALOR_DA_CAUSA';

function FeesCard({ editor }: { editor: RgpsEditor<ArrearsInput> }) {
  const { input, patch } = editor;
  const h = input.honorarios;
  const m = input.multa;
  const setH = (value: Partial<ArrearsInput['honorarios']>) => patch({ honorarios: { ...h, ...value } });
  const setM = (value: Partial<ArrearsInput['multa']>) => patch({ multa: { ...m, ...value } });
  const contract = input.honorariosContratuais ?? { destacar: false };
  const proportional = isProportional(h.baseIncidencia);
  /** A base nova só leva os campos que ela mostra: os do critério abandonado iriam ao cálculo escondidos. */
  const setHBase = (baseIncidencia: string) =>
    patch({
      honorarios:
        proportional && isProportional(baseIncidencia)
          ? { ...h, baseIncidencia }
          : { ...defaults().honorarios, baseIncidencia },
    });
  const setMBase = (baseIncidencia: string) =>
    patch({
      multa:
        isProportional(m.baseIncidencia) && isProportional(baseIncidencia)
          ? { ...m, baseIncidencia }
          : { baseIncidencia },
    });
  return (
    <Card title="Honorários e multa">
      <FormStack>
        <FormRow cols={4}>
          <Field label="Honorários sobre" htmlFor="rgps-hon-base">
            <Select
              id="rgps-hon-base"
              value={h.baseIncidencia}
              onChange={(e) => setHBase(e.target.value)}
              options={BASE_HONORARIOS_OPTIONS}
            />
          </Field>
          {proportional && (
            <Field label="Percentual" htmlFor="rgps-hon-pct">
              <PercentInput
                id="rgps-hon-pct"
                value={toPct(h.percentual)}
                onChange={(v) => setH({ percentual: fromPct(v) })}
              />
            </Field>
          )}
          {proportional && (
            <Field
              label="Termo final"
              htmlFor="rgps-hon-termo"
              hint="Ex.: data da sentença (Súmula 111/STJ)."
            >
              <DateInput
                id="rgps-hon-termo"
                value={h.termoFinal ?? null}
                onChange={(v) => setH({ termoFinal: v })}
              />
            </Field>
          )}
          {proportional && (
            <Field label="Data da sentença" htmlFor="rgps-hon-sentenca">
              <DateInput
                id="rgps-hon-sentenca"
                value={h.dataSentenca ?? null}
                onChange={(v) => setH({ dataSentenca: v })}
              />
            </Field>
          )}
          {h.baseIncidencia === 'VALOR_ARBITRADO' && (
            <Field label="Valor arbitrado" htmlFor="rgps-hon-valor">
              <MoneyInput
                id="rgps-hon-valor"
                value={toMoney(h.valorArbitrado)}
                onChange={(v) => setH({ valorArbitrado: fromMoney(v) })}
              />
            </Field>
          )}
          {h.baseIncidencia === 'VALOR_ARBITRADO' && (
            <Field label="Data do arbitramento" htmlFor="rgps-hon-data">
              <DateInput
                id="rgps-hon-data"
                value={h.dataArbitramento ?? null}
                onChange={(v) => setH({ dataArbitramento: v })}
              />
            </Field>
          )}
        </FormRow>
        {proportional && (
          <FormRow cols={4}>
            <Field label="Limite (R$)" htmlFor="rgps-hon-limite">
              <MoneyInput
                id="rgps-hon-limite"
                value={toMoney(h.limite)}
                onChange={(v) => setH({ limite: fromMoney(v) })}
              />
            </Field>
            <Field label="Limite em salários mínimos" htmlFor="rgps-hon-sm">
              <DecimalInput
                id="rgps-hon-sm"
                value={h.limiteEmSalariosMinimos}
                onChange={(limiteEmSalariosMinimos) => setH({ limiteEmSalariosMinimos })}
              />
            </Field>
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3 md:col-span-2">
              <Checkbox
                label="Descontar os benefícios pagos da base"
                checked={h.descontarBeneficio}
                onCheckedChange={(c) => setH({ descontarBeneficio: c === true })}
              />
              <Checkbox
                label="Faixas do art. 85, § 3º, do CPC"
                checked={h.aplicarFaixasArt85Cpc}
                onCheckedChange={(c) => setH({ aplicarFaixasArt85Cpc: c === true })}
              />
            </div>
          </FormRow>
        )}
        <FormRow cols={4}>
          <div className="flex items-end md:col-span-2">
            <Checkbox
              label="Destacar os honorários contratuais do resultado"
              checked={contract.destacar}
              onCheckedChange={(c) =>
                patch({
                  honorariosContratuais: c === true ? { ...contract, destacar: true } : { destacar: false },
                })
              }
            />
          </div>
          {contract.destacar && (
            <Field label="Honorários contratuais" htmlFor="rgps-hon-contrato">
              <PercentInput
                id="rgps-hon-contrato"
                value={toPct(contract.percentual)}
                onChange={(v) => patch({ honorariosContratuais: { ...contract, percentual: fromPct(v) } })}
              />
            </Field>
          )}
        </FormRow>
        <FormRow cols={4}>
          <Field label="Multa sobre" htmlFor="rgps-multa-base">
            <Select
              id="rgps-multa-base"
              value={m.baseIncidencia}
              onChange={(e) => setMBase(e.target.value)}
              options={BASE_HONORARIOS_OPTIONS}
            />
          </Field>
          {isProportional(m.baseIncidencia) && (
            <Field label="Percentual da multa" htmlFor="rgps-multa-pct">
              <PercentInput
                id="rgps-multa-pct"
                value={toPct(m.percentual)}
                onChange={(v) => setM({ percentual: fromPct(v) })}
              />
            </Field>
          )}
          {isProportional(m.baseIncidencia) && (
            <Field label="Limite da multa (R$)" htmlFor="rgps-multa-limite">
              <MoneyInput
                id="rgps-multa-limite"
                value={toMoney(m.limite)}
                onChange={(v) => setM({ limite: fromMoney(v) })}
              />
            </Field>
          )}
          {m.baseIncidencia === 'VALOR_ARBITRADO' && (
            <Field label="Valor arbitrado" htmlFor="rgps-multa-valor">
              <MoneyInput
                id="rgps-multa-valor"
                value={toMoney(m.valorArbitrado)}
                onChange={(v) => setM({ valorArbitrado: fromMoney(v) })}
              />
            </Field>
          )}
          {m.baseIncidencia === 'VALOR_ARBITRADO' && (
            <Field label="Data do arbitramento" htmlFor="rgps-multa-data">
              <DateInput
                id="rgps-multa-data"
                value={m.dataArbitramento ?? null}
                onChange={(v) => setM({ dataArbitramento: v })}
              />
            </Field>
          )}
        </FormRow>
      </FormStack>
    </Card>
  );
}

function DebtsCard({ editor }: { editor: RgpsEditor<ArrearsInput> }) {
  const { input, patch } = editor;
  const items = input.outroDebitos;
  const set = (i: number, value: Partial<OutroDebito>) =>
    patch({ outroDebitos: items.map((d, j) => (j === i ? { ...d, ...value } : d)) });
  return (
    <Card
      title="Outros débitos"
      meta="Custas, multas e outros valores corrigidos pelo critério das condenações em geral."
    >
      <div className="space-y-3">
        {items.map((d, i) => (
          <FormRow key={i} cols={5}>
            <Field label="Data">
              <DateInput
                aria-label={`Data do débito ${i + 1}`}
                value={d.data || null}
                onChange={(v) => set(i, { data: v ?? '' })}
              />
            </Field>
            <Field label="Valor">
              <MoneyInput
                aria-label={`Valor do débito ${i + 1}`}
                value={toMoney(d.valor)}
                onChange={(v) => set(i, { valor: fromMoney(v) })}
              />
            </Field>
            <Field label="Descrição">
              <TextInput
                aria-label={`Descrição do débito ${i + 1}`}
                maxLength={200}
                value={d.descricao}
                onChange={(e) => set(i, { descricao: e.target.value })}
              />
            </Field>
            <Field label="Juros desde">
              <DateInput
                aria-label={`Início dos juros do débito ${i + 1}`}
                value={d.inicioJuros ?? null}
                onChange={(v) => set(i, { inicioJuros: v })}
              />
            </Field>
            <div className="flex items-end gap-2">
              <Checkbox
                label="Entra na base de honorários e multa"
                checked={d.baseHonorariosMulta === true}
                onCheckedChange={(c) => set(i, { baseHonorariosMulta: c === true })}
              />
              <IconButton
                label={`Remover o débito ${i + 1}`}
                onClick={() => patch({ outroDebitos: items.filter((_, j) => j !== i) })}
              >
                <Icon name="trash-alt" />
              </IconButton>
            </div>
          </FormRow>
        ))}
        <AddLink
          onClick={() => patch({ outroDebitos: [...items, { data: '', valor: null, descricao: '' }] })}
        >
          Incluir débito
        </AddLink>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ resultado

type Valor = { principal?: number; jurosMora?: number; selic?: number; somaJuros?: number; total?: number };
type LinhaAtualizacao = {
  competencia: string;
  principal: number;
  indice: number;
  principalAtualizado: number;
  percentualJurosMora: number;
  valorJurosMora: number;
  percentualSelic: number;
  valorSelic: number;
  valorDevido: number;
  nota?: string | number;
};
type ArrearsResultData = {
  dataAtualizacao?: string;
  totalDevido?: Valor;
  atrasados?: {
    valorDevido?: Valor;
    atrasadosSemDeducoes?: Valor;
    atrasadosAposDeducaoAlcada?: Valor;
    atrasadosAposAcordo?: Valor;
    tabelaAtualizacao?: LinhaAtualizacao[];
    dadosRra?: {
      mesesAnteriores?: number;
      totalAnteriores?: number;
      mesesCorrente?: number;
      totalCorrente?: number;
    };
  };
  honorarios?: { valorDevido?: Valor; percentual?: number };
  honorariosContratuais?: { percentual?: number; honorarios?: Valor; autor?: Valor };
  multa?: { valorDevido?: Valor };
  outrosDebitos?: { valorDevido?: Valor };
  inicioDiferencas?: string;
  terminoDiferencas?: string;
  marcoPrescricional?: string;
  beneficiosDevidos?: { beneficio?: { especie?: number } }[];
  dadosAlcada?: {
    valorAlcada?: number;
    vencidas?: { valorVencidas?: Valor };
    vincendas?: { valorVincendas?: number };
    deducao?: { limite?: number };
  };
  motivoAlcadaNaoApurada?: string;
  alerta?: string[];
};

function ArrearsResult({ editor }: { editor: RgpsEditor<ArrearsInput> }) {
  const d = editor.detail.data;
  if (!d || d.status !== 'COMPUTED' || !d.result) return null;
  const r = d.result as ArrearsResultData;
  const rows: [string, Valor | undefined][] = [
    ['Atrasados (principal e juros)', r.atrasados?.valorDevido],
    ['Honorários de sucumbência', r.honorarios?.valorDevido],
    ['Multa', r.multa?.valorDevido],
    ['Outros débitos', r.outrosDebitos?.valorDevido],
  ];
  const table = r.atrasados?.tabelaAtualizacao ?? [];
  return (
    <Card
      title="Resultado da liquidação"
      meta={`Atualizado até ${ymBR(r.dataAtualizacao)}${r.marcoPrescricional ? ` · marco prescricional ${dateBR(r.marcoPrescricional)}` : ''}${r.inicioDiferencas ? ` · diferenças de ${dateBR(r.inicioDiferencas)} a ${dateBR(r.terminoDiferencas)}` : ''}`}
    >
      <div className="space-y-4">
        {r.alerta?.length ? (
          <Banner tone="warning">
            <ul className="m-0 list-disc pl-5">
              {r.alerta.map((a, i) => (
                <li key={i}>{a}</li>
              ))}
            </ul>
          </Banner>
        ) : null}
        <TableSurface caption="Resumo da liquidação" compact>
          <TableHeader>
            <TableRow>
              <TableHead>Parcela</TableHead>
              <TableHead className="text-right">Principal</TableHead>
              <TableHead className="text-right">Juros de mora</TableHead>
              <TableHead className="text-right">SELIC</TableHead>
              <TableHead className="text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows
              .filter(([, v]) => v && (v.total ?? 0) !== 0)
              .map(([label, v]) => (
                <TableRow key={label}>
                  <TableCell>{label}</TableCell>
                  <TableCell className="text-right tabular-nums">{brl(v?.principal)}</TableCell>
                  <TableCell className="text-right tabular-nums">{brl(v?.jurosMora)}</TableCell>
                  <TableCell className="text-right tabular-nums">{brl(v?.selic)}</TableCell>
                  <TableCell className="text-right tabular-nums">{brl(v?.total)}</TableCell>
                </TableRow>
              ))}
            <TableRow className="bg-field">
              <TableCell className="font-medium">Total devido</TableCell>
              <TableCell className="text-right tabular-nums">{brl(r.totalDevido?.principal)}</TableCell>
              <TableCell className="text-right tabular-nums">{brl(r.totalDevido?.jurosMora)}</TableCell>
              <TableCell className="text-right tabular-nums">{brl(r.totalDevido?.selic)}</TableCell>
              <TableCell className="text-right font-medium tabular-nums">
                {brl(r.totalDevido?.total)}
              </TableCell>
            </TableRow>
          </TableBody>
        </TableSurface>
        {r.honorariosContratuais && (
          <p className="m-0 text-sm">
            Honorários contratuais ({num((r.honorariosContratuais.percentual ?? 0) * 100, 2)}%):{' '}
            <strong className="font-medium tabular-nums">
              {brl(r.honorariosContratuais.honorarios?.total)}
            </strong>{' '}
            · parte autora:{' '}
            <strong className="font-medium tabular-nums">{brl(r.honorariosContratuais.autor?.total)}</strong>
          </p>
        )}
        {r.atrasados?.dadosRra && (
          <p className="m-0 text-sm text-muted-foreground">
            Rendimentos recebidos acumuladamente:{' '}
            {plural(r.atrasados.dadosRra.mesesAnteriores ?? 0, 'mês', 'meses')} de exercícios anteriores (
            {brl(r.atrasados.dadosRra.totalAnteriores)}) e {r.atrasados.dadosRra.mesesCorrente ?? 0} do
            exercício corrente ({brl(r.atrasados.dadosRra.totalCorrente)}).
          </p>
        )}
        {r.dadosAlcada ? (
          <p className="m-0 text-sm">
            Valor da causa (alçada):{' '}
            <strong className="font-medium tabular-nums">{brl(r.dadosAlcada.valorAlcada)}</strong>
            {r.dadosAlcada.deducao?.limite != null
              ? ` · limite de 60 salários mínimos: ${brl(r.dadosAlcada.deducao.limite)}`
              : ''}
          </p>
        ) : r.motivoAlcadaNaoApurada ? (
          <p className="m-0 text-sm text-muted-foreground">{r.motivoAlcadaNaoApurada}</p>
        ) : null}
        {table.length > 0 && (
          <Disclosure
            title={`Tabela de atualização (${plural(table.length, 'competência', 'competências')})`}
          >
            <TableSurface caption="Tabela de atualização dos atrasados" compact>
              <TableHeader>
                <TableRow>
                  <TableHead>Competência</TableHead>
                  <TableHead className="text-right">Principal</TableHead>
                  <TableHead className="text-right">Índice</TableHead>
                  <TableHead className="text-right">Atualizado</TableHead>
                  <TableHead className="text-right">Juros</TableHead>
                  <TableHead className="text-right">SELIC</TableHead>
                  <TableHead className="text-right">Devido</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {table.map((l, i) => (
                  <TableRow key={`${l.competencia}-${i}`}>
                    <TableCell className="tabular-nums">{ymBR(l.competencia)}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(l.principal)}</TableCell>
                    <TableCell className="text-right tabular-nums">{num(l.indice, 6)}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(l.principalAtualizado)}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(l.valorJurosMora)}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(l.valorSelic)}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(l.valorDevido)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </TableSurface>
          </Disclosure>
        )}
        {r.beneficiosDevidos?.length ? (
          <p className="m-0 text-xs text-muted-foreground">
            Benefícios devidos:{' '}
            {r.beneficiosDevidos.map((b) => especieLabel(b.beneficio?.especie)).join('; ')}.
          </p>
        ) : null}
      </div>
    </Card>
  );
}

function CauseResult({ editor }: { editor: RgpsEditor<ArrearsInput> }) {
  const d = editor.detail.data;
  if (!d || d.status !== 'COMPUTED' || !d.result) return null;
  const r = d.result as {
    situacao?: string;
    valor?: number;
    limite?: number;
    excedente?: number;
    motivoNaoApurada?: string;
  };
  const tone = r.situacao === 'acima' ? 'warning' : r.situacao === 'indisponivel' ? 'neutral' : 'success';
  return (
    <Card
      title="Valor da causa"
      meta="Vencidas até o ajuizamento, atualizadas, mais 12 vincendas (CPC, art. 292, §§ 1º e 2º)."
    >
      <div className="space-y-2">
        <Badge tone={tone}>{VALOR_CAUSA_SITUACAO[r.situacao ?? 'indisponivel'] ?? r.situacao}</Badge>
        {r.situacao !== 'indisponivel' ? (
          <dl className="grid gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">Valor da causa</dt>
              <dd className="m-0 text-base font-medium tabular-nums">{brl(r.valor)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Limite dos JEF (60 salários mínimos)</dt>
              <dd className="m-0 text-base tabular-nums">{brl(r.limite)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Excedente</dt>
              <dd className="m-0 text-base tabular-nums">{brl(r.excedente)}</dd>
            </div>
          </dl>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">{r.motivoNaoApurada}</p>
        )}
      </div>
    </Card>
  );
}
