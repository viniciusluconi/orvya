import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { TableHeader, TableRow, TableHead, TableBody, TableCell } from '@orvya/ui/shadcn/table';
import {
  AddLink,
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  CopyButton,
  DateInput,
  Disclosure,
  EmptyState,
  Field,
  FormRow,
  FormStack,
  Icon,
  IconButton,
  MoneyInput,
  PageHeader,
  SearchField,
  Segmented,
  Select,
  Skeleton,
  TableSurface,
  Tabs,
  Textarea,
  TextInput,
  useToast,
} from '@orvya/ui';
import { DECRETOS_TEMPO_ESPECIAL } from '@orvya/shared/calc/rgps/labels';
import {
  convertDays,
  COUNT_KINDS,
  DAYS360_METHODS,
  formatDateBR,
  formatDayCount,
  formatDuration,
  interval,
  parseTimeExpression,
  prescription,
  PRESCRIPTION_LABELS,
  specialFactor,
  type CountKind,
  type Days360Method,
  type Sex,
} from '@orvya/shared/calc/rgps/time';
import {
  projectRma,
  simulateTc,
  type LimitRow,
  type ReadjustmentRow,
  type TcPeriod,
} from '@orvya/shared/calc/rgps/simulators';
import { isValidLocalDate } from '@orvya/shared/calc/engine/local-date';
import { cn } from '@orvya/ui/lib/utils';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { brl, todayIso, useRgpsIntegration, ymBR } from './api';
import { TimeSumHelp } from './TimeSumHelp';

type Tool = 'tempo-especial' | 'calculadoras' | 'simuladores' | 'segmentador' | 'extrator';

const TOOLS: { key: Tool; label: string; icon: ReactNode }[] = [
  { key: 'tempo-especial', label: 'Tempo especial', icon: <Icon name="book-open" size="sm" /> },
  { key: 'calculadoras', label: 'Calculadoras', icon: <Icon name="calculator" size="sm" /> },
  { key: 'simuladores', label: 'Simuladores', icon: <Icon name="trend-up" size="sm" /> },
  { key: 'segmentador', label: 'Segmentador PDF', icon: <Icon name="layer-group" size="sm" /> },
  { key: 'extrator', label: 'Extrator de padrões', icon: <Icon name="brackets-curly" size="sm" /> },
];

/**
 * Utilidades (RGPS): pesquisa normativa de tempo especial (Fábrica de Cálculos) e ferramentas que rodam no Orvya —
 * soma de tempo, conversor especial, prescrição e intervalo, simuladores de tempo de contribuição e de renda mensal,
 * segmentador de PDF e extrator de padrões.
 */
export default function UtilitiesPage() {
  const [params, setParams] = useSearchParams();
  const tool = (
    TOOLS.some((t) => t.key === params.get('ferramenta')) ? params.get('ferramenta') : 'calculadoras'
  ) as Tool;
  return (
    <div className="calc-module min-w-0">
      <PageHeader title="Utilidades" />
      <Tabs
        ariaLabel="Ferramentas"
        items={TOOLS}
        value={tool}
        onChange={(key) =>
          setParams(
            (p) => {
              const c = new URLSearchParams(p);
              c.set('ferramenta', key);
              return c;
            },
            { replace: true },
          )
        }
      />
      <div className="stack mt-5">
        {tool === 'tempo-especial' && <SpecialTime />}
        {tool === 'calculadoras' && (
          // A soma de tempo tem a largura da calculadora; ao lado, o conversor e, abaixo dele, a prescrição (24/12/2026).
          <div className="grid gap-5 xl:grid-cols-[20.5rem_minmax(0,1fr)] xl:items-start">
            <TimeSum />
            <div className="grid min-w-0 gap-5">
              <Converter />
              <PrescriptionInterval />
            </div>
          </div>
        )}
        {tool === 'simuladores' && (
          <>
            <Banner tone="warning">Simulação aproximada: não substitui as calculadoras completas.</Banner>
            <TcSimulator />
            <RmaSimulator />
          </>
        )}
        {tool === 'segmentador' && <PdfSplitter />}
        {tool === 'extrator' && <PatternExtractor />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ tempo especial

type Trecho = {
  texto: string;
  introduzido?: string;
  revogado?: string;
  observacao?: string;
  notaEditorial?: string;
};
type SpecialItem = {
  entrada: {
    id: string;
    decreto?: { titulo?: string; anexo?: string; tipo?: string; fonte?: { nome?: string; url?: string } };
    secao?: { codigo?: string; titulo?: Trecho[] };
    item?: {
      codigo?: string;
      nome?: Trecho[];
      descricao?: Trecho[];
      tempoMinimo?: Trecho[];
      classificacao?: Trecho[];
      observacoes?: Trecho[];
      revogado?: Trecho[];
    };
  };
  termoCorrigido?: string;
};

const Trechos = ({ items, className }: { items?: Trecho[]; className?: string }) =>
  items?.length ? (
    <div className={className}>
      {items.map((t, i) => (
        <p key={i} className="m-0 whitespace-pre-line">
          {t.revogado ? <s>{t.texto}</s> : t.texto}
          {(t.introduzido || t.revogado || t.observacao || t.notaEditorial) && (
            <span className="block text-xs text-muted-foreground">
              {[
                t.introduzido && `Introduzido: ${t.introduzido}`,
                t.revogado && `Revogado: ${t.revogado}`,
                t.observacao,
                t.notaEditorial,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </p>
      ))}
    </div>
  ) : null;

function SpecialTime() {
  const integration = useRgpsIntegration();
  const [term, setTerm] = useState('');
  const [applied, setApplied] = useState('');
  const [decrees, setDecrees] = useState<string[]>([]);
  const [type, setType] = useState<'' | 'AGENTE_NOCIVO' | 'CATEGORIA_PROFISSIONAL'>('');
  const [page, setPage] = useState(1);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const active = integration.data?.active === true;
  const q = useQuery({
    queryKey: ['rgps', 'special-time', applied, decrees, type, page],
    enabled: active,
    queryFn: ({ signal }) =>
      api.get<{ items: SpecialItem[]; page: { current: number; last: number; count: number } }>(
        '/rgps/special-time',
        {
          termo: applied || undefined,
          decretos: decrees.length ? decrees.join(',') : undefined,
          tipos: type || undefined,
          page,
          size: 20,
        },
        { signal },
      ),
    placeholderData: (previous) => previous,
  });
  if (integration.data && !active)
    return (
      <Banner tone="warning">
        {integration.data.message ??
          'A pesquisa de tempo especial depende da integração com a Fábrica de Cálculos.'}
      </Banner>
    );
  return (
    <Card title="Enquadramento de tempo especial" meta="O enquadramento depende do caso concreto.">
      <div className="space-y-4">
        <SearchField
          inputLabel="Pesquisar agente nocivo, atividade ou código"
          value={term}
          onClear={() => {
            setTerm('');
            setApplied('');
            setPage(1);
          }}
          onChange={(v) => {
            setTerm(v);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => {
              setApplied(v.trim());
              setPage(1);
            }, 400);
          }}
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {DECRETOS_TEMPO_ESPECIAL.map((d) => (
            <Checkbox
              key={d.value}
              label={d.label}
              checked={decrees.includes(d.value)}
              onCheckedChange={(c) => {
                setDecrees((cur) => (c === true ? [...cur, d.value] : cur.filter((x) => x !== d.value)));
                setPage(1);
              }}
            />
          ))}
        </div>
        <Segmented
          ariaLabel="Tipo de enquadramento"
          value={type}
          onChange={(v) => {
            setType(v);
            setPage(1);
          }}
          options={[
            { value: '', label: 'Todos' },
            { value: 'AGENTE_NOCIVO', label: 'Agentes nocivos' },
            { value: 'CATEGORIA_PROFISSIONAL', label: 'Categorias profissionais' },
          ]}
        />
        {q.isError ? (
          <ErrorCard error={q.error} onRetry={() => q.refetch()} />
        ) : !q.data ? (
          <Skeleton count={4} height={64} />
        ) : q.data.items.length === 0 ? (
          <EmptyState compact illustration="filter" title="Nenhum trecho encontrado" />
        ) : (
          <>
            <p className="m-0 text-sm text-muted-foreground">
              {q.data.page.count} {q.data.page.count === 1 ? 'trecho' : 'trechos'}
              {q.data.items[0]?.termoCorrigido
                ? ` · pesquisado como "${q.data.items[0].termoCorrigido}"`
                : ''}
            </p>
            <div className="space-y-3">
              {q.data.items.map((it) => {
                const e = it.entrada;
                return (
                  <article key={e.id} className="space-y-2 rounded-md border border-border p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="primary">{e.item?.codigo ?? e.secao?.codigo ?? '—'}</Badge>
                      <span className="text-sm text-muted-foreground">
                        {[e.decreto?.titulo, e.decreto?.anexo].filter(Boolean).join(' · ')}
                      </span>
                      {e.decreto?.tipo && (
                        <Badge tone="neutral">
                          {e.decreto.tipo === 'AGENTE_NOCIVO' ? 'Agente nocivo' : 'Categoria profissional'}
                        </Badge>
                      )}
                    </div>
                    <Trechos items={e.item?.nome} className="text-sm font-medium" />
                    <Trechos items={e.item?.descricao} className="space-y-1 text-sm" />
                    <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                      {e.item?.tempoMinimo?.length ? (
                        <span>
                          <span className="text-muted-foreground">Tempo mínimo:</span>{' '}
                          {e.item.tempoMinimo.map((t) => t.texto).join(', ')}
                        </span>
                      ) : null}
                      {e.item?.classificacao?.length ? (
                        <span>
                          <span className="text-muted-foreground">Classificação:</span>{' '}
                          {e.item.classificacao.map((t) => t.texto).join(', ')}
                        </span>
                      ) : null}
                    </div>
                    <Trechos items={e.item?.observacoes} className="text-xs text-muted-foreground" />
                    {e.decreto?.fonte?.url?.startsWith('https://') && (
                      <a
                        className="text-xs text-primary-text"
                        href={e.decreto.fonte.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {e.decreto.fonte.nome ?? 'Fonte oficial'}
                      </a>
                    )}
                  </article>
                );
              })}
            </div>
            {q.data.page.last > 1 && (
              <div className="flex items-center justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Anterior
                </Button>
                <span className="text-sm tabular-nums">
                  {page} de {q.data.page.last}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= q.data.page.last}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Próxima
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ calculadoras

const KEYS = [
  '7',
  '8',
  '9',
  'C',
  '4',
  '5',
  '6',
  'a',
  '+',
  '1',
  '2',
  '3',
  'm',
  '−',
  '±',
  '0',
  '/',
  'd',
  '=',
] as const;

/** Unidades do teclado, por extenso. */
const UNIT_NAMES = { a: 'anos', m: 'meses', d: 'dias' } as const;

function TimeSum() {
  const [expr, setExpr] = useState('');
  const [history, setHistory] = useState<{ expr: string; result: string; days: number }[]>([]);
  const [error, setError] = useState('');
  const parsed = useMemo(() => (expr.trim() ? parseTimeExpression(expr) : null), [expr]);
  const calculate = () => {
    const r = parseTimeExpression(expr);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError('');
    setHistory((h) =>
      [
        {
          expr: r.terms
            .map((t, i) => `${i === 0 ? (t.sign < 0 ? '-' : '') : t.sign < 0 ? ' - ' : ' + '}${t.text}`)
            .join(''),
          result: formatDuration(r.days),
          days: r.days,
        },
        ...h,
      ].slice(0, 20),
    );
    setExpr('');
  };
  const press = (key: (typeof KEYS)[number]) => {
    if (key === 'C') {
      setExpr('');
      setHistory([]);
      setError('');
      return;
    }
    if (key === '=') {
      calculate();
      return;
    }
    if (key === '±') {
      setExpr((e) => {
        const i = Math.max(e.lastIndexOf('+'), e.lastIndexOf('-'));
        if (i < 0) return `- ${e.trim()}`;
        return `${e.slice(0, i)}${e[i] === '+' ? '-' : '+'}${e.slice(i + 1)}`;
      });
      return;
    }
    if (key === '+' || key === '−') {
      setExpr((e) => `${e.trim()} ${key === '+' ? '+' : '-'} `);
      return;
    }
    if (key === 'a' || key === 'm' || key === 'd') {
      setExpr((e) => `${e}${key} `);
      return;
    }
    setExpr((e) => `${e}${key}`);
  };
  const live = parsed?.ok ? parsed.days : (history[0]?.days ?? 0);
  return (
    <Card
      title={
        <>
          Soma de tempo
          <TimeSumHelp />
        </>
      }
      meta="Ex.: 3a 5m 3d ou 01/03/1990 a 01/04/1990. Ano de 360 dias e mês de 30 (DIAS360)."
      wrapperClassName="w-full max-xl:max-w-[20.5rem]"
    >
      {/* A calculadora preenche o bloco: com 5 colunas, os botões têm ~50×44 px; o "C" ocupa dois. */}
      <div className="space-y-3">
        <Field label="Expressão" htmlFor="rgps-soma" error={error || undefined}>
          <TextInput
            id="rgps-soma"
            autoComplete="off"
            value={expr}
            onChange={(e) => {
              setExpr(e.target.value);
              setError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                calculate();
              }
            }}
            placeholder="3a 5m 3d + 10a 0m 4d"
          />
        </Field>
        <div className="flex items-baseline justify-between gap-2 rounded-md bg-field px-3 py-2">
          <span className="text-xl font-medium tabular-nums" aria-live="polite">
            {formatDuration(live)}
          </span>
          <span className="text-sm text-muted-foreground tabular-nums">{formatDayCount(live)}</span>
        </div>
        <div className="grid grid-cols-5 gap-2" role="group" aria-label="Teclado da soma de tempo">
          {KEYS.map((k) => (
            <Button
              key={k}
              type="button"
              variant={
                k === '=' || k === '+' || k === '−' ? 'default' : k === 'C' ? 'destructive' : 'outline'
              }
              className={cn(
                'w-full min-w-0 border-0! p-0! text-base!',
                k === 'C' ? 'col-span-2 h-full!' : 'h-11!',
              )}
              aria-label={
                k === 'C'
                  ? 'Limpar memória'
                  : k === '±'
                    ? 'Inverter o sinal do último termo'
                    : k === 'a' || k === 'm' || k === 'd'
                      ? UNIT_NAMES[k]
                      : k
              }
              onClick={() => press(k)}
            >
              {k === 'a' || k === 'm' || k === 'd' ? (
                // A unidade por extenso embaixo da letra (24/12/2026, pedido do dono).
                <span className="flex flex-col items-center gap-0.5 leading-none">
                  <span className="text-base leading-none">{k}</span>
                  <span className="text-[10px] leading-none text-muted-foreground">{UNIT_NAMES[k]}</span>
                </span>
              ) : (
                k
              )}
            </Button>
          ))}
        </div>
        {history.length > 0 ? (
          <ul className="m-0 max-h-56 list-none space-y-1 overflow-y-auto rounded-lg border border-border p-2 text-sm">
            {history.map((h, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-2">
                <span className="text-muted-foreground">{h.expr}</span>
                <span className="tabular-nums">
                  = {h.result} · {formatDayCount(h.days)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Card>
  );
}

function Converter() {
  const [from, setFrom] = useState<CountKind>('COMUM');
  const [to, setTo] = useState<CountKind>('ESPECIAL_25');
  const [sex, setSex] = useState<Sex>('M');
  const [y, setY] = useState('');
  const [m, setM] = useState('');
  const [d, setD] = useState('');
  const days = (Number(y) || 0) * 360 + (Number(m) || 0) * 30 + (Number(d) || 0);
  const factor = specialFactor(from, to, sex);
  const converted = convertDays(days, factor);
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 5);
  return (
    <Card
      title="Conversor especial"
      meta="Fator com duas casas; dias convertidos truncados."
      action={
        <CopyButton
          iconOnly
          label="Copiar resultado"
          text={`${formatDuration(converted, 'full')} (${formatDayCount(converted)})`}
        />
      }
    >
      <FormStack>
        <FormRow cols={3}>
          <Field label="Origem" htmlFor="rgps-conv-de">
            <Select
              id="rgps-conv-de"
              value={from}
              onChange={(e) => setFrom(e.target.value as CountKind)}
              options={COUNT_KINDS}
            />
          </Field>
          <Field label="Destino" htmlFor="rgps-conv-para">
            <Select
              id="rgps-conv-para"
              value={to}
              onChange={(e) => setTo(e.target.value as CountKind)}
              options={COUNT_KINDS}
            />
          </Field>
          <Field label="Sexo" htmlFor="rgps-conv-sexo">
            <Select
              id="rgps-conv-sexo"
              value={sex}
              onChange={(e) => setSex(e.target.value as Sex)}
              options={[
                { value: 'M', label: 'Masculino' },
                { value: 'F', label: 'Feminino' },
              ]}
            />
          </Field>
        </FormRow>
        <FormRow cols={3}>
          <Field label="Anos" htmlFor="rgps-conv-a">
            <TextInput
              id="rgps-conv-a"
              inputMode="numeric"
              value={y}
              onChange={(e) => setY(digits(e.target.value))}
              placeholder="0"
            />
          </Field>
          <Field label="Meses" htmlFor="rgps-conv-m">
            <TextInput
              id="rgps-conv-m"
              inputMode="numeric"
              value={m}
              onChange={(e) => setM(digits(e.target.value))}
              placeholder="0"
            />
          </Field>
          <Field label="Dias" htmlFor="rgps-conv-d">
            <TextInput
              id="rgps-conv-d"
              inputMode="numeric"
              value={d}
              onChange={(e) => setD(digits(e.target.value))}
              placeholder="0"
            />
          </Field>
        </FormRow>
        <dl className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-md border border-border p-3">
            <dt className="text-xs text-muted-foreground">Original</dt>
            <dd className="m-0 font-medium tabular-nums">{formatDuration(days, 'full')}</dd>
            <dd className="m-0 text-xs text-muted-foreground">{formatDayCount(days)}</dd>
          </div>
          <div className="rounded-md border border-border p-3">
            <dt className="text-xs text-muted-foreground">Fator</dt>
            <dd className="m-0 font-medium tabular-nums">{factor.toFixed(2).replace('.', ',')}</dd>
          </div>
          <div className="rounded-md border border-border p-3">
            <dt className="text-xs text-muted-foreground">Convertido</dt>
            <dd className="m-0 font-medium tabular-nums">{formatDuration(converted, 'full')}</dd>
            <dd className="m-0 text-xs text-muted-foreground">{formatDayCount(converted)}</dd>
          </div>
        </dl>
      </FormStack>
    </Card>
  );
}

function PrescriptionInterval() {
  const [mode, setMode] = useState<'intervalo' | 'prescricao'>('intervalo');
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const [method, setMethod] = useState<Days360Method>('EXCEL');
  const [months, setMonths] = useState('60');
  const [firstDue, setFirstDue] = useState<string | null>(null);
  const [lastDue, setLastDue] = useState<string | null>(null);
  const [filing, setFiling] = useState<string | null>(null);
  const [interruption, setInterruption] = useState<string | null>(null);
  const [effect, setEffect] = useState<'FULL' | 'HALF'>('FULL');
  const [suspensionStart, setSuspensionStart] = useState<string | null>(null);
  const [suspensionEnd, setSuspensionEnd] = useState<string | null>(null);
  // Só calcula com as datas completas: enquanto se digita, o DateInput repassa a data pela metade, e o cálculo quebrava
  // a área inteira (26/11/2026).
  const valid = (d: string | null): d is string => !!d && isValidLocalDate(d);
  const range = valid(start) && valid(end) ? interval(start, end, method) : null;
  const presc =
    valid(firstDue) &&
    valid(lastDue) &&
    valid(filing) &&
    (!interruption || valid(interruption)) &&
    (!suspensionStart || valid(suspensionStart)) &&
    (!suspensionEnd || valid(suspensionEnd))
      ? prescription({
          months: Number(months),
          firstDue,
          lastDue,
          filing,
          interruption: interruption ? { date: interruption, effect } : null,
          suspension: suspensionStart ? { start: suspensionStart, end: suspensionEnd } : null,
        })
      : null;
  return (
    <Card
      title="Prescrição e intervalo"
      meta="Não calcula valores, decadência nem prescrição do fundo de direito."
    >
      <div className="space-y-4">
        <Segmented
          ariaLabel="Ferramenta"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'intervalo', label: 'Intervalo' },
            { value: 'prescricao', label: 'Prescrição' },
          ]}
        />
        {mode === 'intervalo' ? (
          <>
            <FormRow cols={3}>
              <Field label="Data inicial" htmlFor="rgps-int-ini">
                <DateInput id="rgps-int-ini" value={start} onChange={setStart} />
              </Field>
              <Field label="Data final" htmlFor="rgps-int-fim">
                <DateInput id="rgps-int-fim" value={end} onChange={setEnd} />
              </Field>
              <Field label="Método" htmlFor="rgps-int-metodo">
                <Select
                  id="rgps-int-metodo"
                  value={method}
                  onChange={(e) => setMethod(e.target.value as Days360Method)}
                  options={DAYS360_METHODS}
                />
              </Field>
            </FormRow>
            <div className="rounded-md bg-field px-3 py-2">
              <span className="text-xs text-muted-foreground">Intervalo</span>
              <p className="m-0 text-lg font-medium tabular-nums" aria-live="polite">
                {range
                  ? `${range.text} · ${formatDayCount(range.days)}`
                  : 'Informe as duas datas do intervalo.'}
              </p>
            </div>
          </>
        ) : (
          <>
            <FormRow cols={4}>
              <Field label="Prazo em meses" htmlFor="rgps-presc-prazo">
                <TextInput
                  id="rgps-presc-prazo"
                  inputMode="numeric"
                  value={months}
                  onChange={(e) => setMonths(e.target.value.replace(/\D/g, '').slice(0, 3))}
                />
              </Field>
              <Field label="Vencimento da primeira parcela" htmlFor="rgps-presc-ini">
                <DateInput id="rgps-presc-ini" value={firstDue} onChange={setFirstDue} />
              </Field>
              <Field label="Vencimento da última parcela" htmlFor="rgps-presc-fim">
                <DateInput id="rgps-presc-fim" value={lastDue} onChange={setLastDue} />
              </Field>
              <Field label="Ajuizamento ou data prevista" htmlFor="rgps-presc-aj">
                <DateInput id="rgps-presc-aj" value={filing} onChange={setFiling} />
              </Field>
            </FormRow>
            <Disclosure title="Marco interruptivo anterior (opcional)">
              <FormRow cols={2}>
                <Field label="Data do marco interruptivo" htmlFor="rgps-presc-marco">
                  <DateInput id="rgps-presc-marco" value={interruption} onChange={setInterruption} />
                </Field>
                <Field
                  label="Efeito da interrupção"
                  htmlFor="rgps-presc-efeito"
                  hint={
                    effect === 'FULL'
                      ? 'Recomeça pelo mesmo número de meses do prazo.'
                      : 'Recomeça pela metade dos meses (arredondada para baixo), sem reduzir o prazo original.'
                  }
                >
                  <Select
                    id="rgps-presc-efeito"
                    disabled={!interruption}
                    value={effect}
                    onChange={(e) => setEffect(e.target.value as 'FULL' | 'HALF')}
                    options={[
                      { value: 'FULL', label: 'Reinício integral' },
                      { value: 'HALF', label: 'Reinício pela metade' },
                    ]}
                  />
                </Field>
              </FormRow>
            </Disclosure>
            <Disclosure title="Suspensão (opcional)">
              <FormRow cols={2}>
                <Field label="Início da suspensão" htmlFor="rgps-presc-susp-ini">
                  <DateInput id="rgps-presc-susp-ini" value={suspensionStart} onChange={setSuspensionStart} />
                </Field>
                <Field
                  label="Fim da suspensão"
                  htmlFor="rgps-presc-susp-fim"
                  hint="Em branco: suspensão até o ajuizamento."
                >
                  <DateInput
                    id="rgps-presc-susp-fim"
                    disabled={!suspensionStart}
                    value={suspensionEnd}
                    onChange={setSuspensionEnd}
                  />
                </Field>
              </FormRow>
            </Disclosure>
            <div className="space-y-2 rounded-md border border-border p-3" aria-live="polite">
              {!presc ? (
                <p className="m-0 text-sm text-muted-foreground">
                  Informe a primeira parcela, a última parcela e o ajuizamento.
                </p>
              ) : !presc.ok ? (
                <p className="m-0 text-sm text-destructive">{presc.error}</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      tone={
                        presc.status === 'NONE' ? 'success' : presc.status === 'TOTAL' ? 'danger' : 'warning'
                      }
                    >
                      {PRESCRIPTION_LABELS[presc.status]}
                    </Badge>
                    {presc.status !== 'NONE' && (
                      <span className="text-sm">
                        Corte na dívida:{' '}
                        <strong className="font-medium tabular-nums">{formatDateBR(presc.cutoff)}</strong>
                      </span>
                    )}
                    <CopyButton
                      iconOnly
                      label="Copiar memória"
                      text={presc.memory.join('\n')}
                      className="ml-auto"
                    />
                  </div>
                  <ul className="m-0 list-disc space-y-1 pl-5 text-sm">
                    {presc.memory.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ simuladores

const newTcPeriod = (): TcPeriod => ({
  start: '',
  end: '',
  description: '',
  kind: 'COMUM',
  countsForGrace: true,
  priority: false,
});

function TcSimulator() {
  const [sex, setSex] = useState<Sex | ''>('');
  const [birth, setBirth] = useState<string | null>(null);
  const [target, setTarget] = useState<CountKind>('COMUM');
  const [until, setUntil] = useState<string | null>(null);
  const [periods, setPeriods] = useState<TcPeriod[]>([newTcPeriod()]);
  const set = (i: number, value: Partial<TcPeriod>) =>
    setPeriods((ps) => ps.map((p, j) => (j === i ? { ...p, ...value } : p)));
  const filled = periods.filter((p) => p.start || p.end);
  const result =
    sex && birth && filled.length
      ? simulateTc({ sex, birth, target, until, periods: filled }, todayIso())
      : null;
  return (
    <Card title="Simulador TC" meta="Tempo e carência. Para benefícios e RMI, use RGPS Benefícios.">
      <div className="space-y-4">
        <FormRow cols={4}>
          <Field label="Sexo" required htmlFor="rgps-tc-sexo">
            <Select
              id="rgps-tc-sexo"
              value={sex}
              placeholder="Escolha"
              onChange={(e) => setSex(e.target.value as Sex)}
              options={[
                { value: 'F', label: 'Feminino' },
                { value: 'M', label: 'Masculino' },
              ]}
            />
          </Field>
          <Field label="Nascimento" required htmlFor="rgps-tc-nasc">
            <DateInput id="rgps-tc-nasc" value={birth} onChange={setBirth} />
          </Field>
          <Field label="Contagem" htmlFor="rgps-tc-contagem">
            <Select
              id="rgps-tc-contagem"
              value={target}
              onChange={(e) => setTarget(e.target.value as CountKind)}
              options={COUNT_KINDS}
            />
          </Field>
          <Field label="Limitar até" htmlFor="rgps-tc-limite" hint="Em branco: hoje.">
            <DateInput id="rgps-tc-limite" value={until} onChange={setUntil} />
          </Field>
        </FormRow>
        <TableSurface caption="Períodos do Simulador TC" compact>
          <TableHeader>
            <TableRow>
              <TableHead>Início</TableHead>
              <TableHead>Término</TableHead>
              <TableHead>Descrição</TableHead>
              <TableHead>Enquadramento</TableHead>
              <TableHead>Carência</TableHead>
              <TableHead>Prioritário</TableHead>
              <TableHead className="text-right">Tempo</TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Ações</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {periods.map((p, i) => {
              const row = result?.ok ? result.rows.find((r) => r.index === filled.indexOf(p)) : undefined;
              return (
                <TableRow key={i}>
                  <TableCell className="min-w-36">
                    <DateInput
                      aria-label={`Início do período ${i + 1}`}
                      value={p.start || null}
                      onChange={(v) => set(i, { start: v ?? '' })}
                    />
                  </TableCell>
                  <TableCell className="min-w-36">
                    <DateInput
                      aria-label={`Término do período ${i + 1}`}
                      value={p.end || null}
                      onChange={(v) => set(i, { end: v ?? '' })}
                    />
                  </TableCell>
                  <TableCell className="min-w-40">
                    <TextInput
                      aria-label={`Descrição do período ${i + 1}`}
                      value={p.description}
                      onChange={(e) => set(i, { description: e.target.value })}
                    />
                  </TableCell>
                  <TableCell className="min-w-36">
                    <Select
                      aria-label={`Enquadramento do período ${i + 1}`}
                      value={p.kind}
                      onChange={(e) => set(i, { kind: e.target.value as CountKind })}
                      options={COUNT_KINDS}
                    />
                  </TableCell>
                  <TableCell>
                    <Checkbox
                      aria-label={`Contar carência no período ${i + 1}`}
                      checked={p.countsForGrace}
                      onCheckedChange={(c) => set(i, { countsForGrace: c === true })}
                    />
                  </TableCell>
                  <TableCell>
                    <Checkbox
                      aria-label={`Período ${i + 1} prioritário`}
                      checked={p.priority === true}
                      onCheckedChange={(c) => set(i, { priority: c === true })}
                    />
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums">
                    {row ? `${formatDuration(row.simple, 'full')}${row.concurrent ? ' *' : ''}` : '—'}
                  </TableCell>
                  <TableCell>
                    <IconButton
                      label={`Remover o período ${i + 1}`}
                      onClick={() =>
                        setPeriods((ps) => (ps.length === 1 ? [newTcPeriod()] : ps.filter((_, j) => j !== i)))
                      }
                    >
                      <Icon name="trash-alt" />
                    </IconButton>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </TableSurface>
        <AddLink onClick={() => setPeriods((ps) => [...ps, newTcPeriod()])}>Incluir período</AddLink>
        {!result ? (
          <p className="m-0 text-sm text-muted-foreground">Informe sexo, nascimento e períodos.</p>
        ) : !result.ok ? (
          <p className="m-0 text-sm text-destructive">{result.error}</p>
        ) : (
          <div className="space-y-2">
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-md border border-border p-3">
                <dt className="text-xs text-muted-foreground">Tempo simples</dt>
                <dd className="m-0 font-medium tabular-nums">{formatDuration(result.simple, 'full')}</dd>
                <dd className="m-0 text-xs text-muted-foreground">{formatDayCount(result.simple)}</dd>
              </div>
              <div className="rounded-md border border-border p-3">
                <dt className="text-xs text-muted-foreground">
                  Tempo para a contagem {COUNT_KINDS.find((k) => k.value === target)?.label.toLowerCase()}
                </dt>
                <dd className="m-0 font-medium tabular-nums">{formatDuration(result.converted, 'full')}</dd>
                <dd className="m-0 text-xs text-muted-foreground">{formatDayCount(result.converted)}</dd>
              </div>
              <div className="rounded-md border border-border p-3">
                <dt className="text-xs text-muted-foreground">Carência</dt>
                <dd className="m-0 font-medium tabular-nums">
                  {result.grace} {result.grace === 1 ? 'mês' : 'meses'}
                </dd>
              </div>
              <div className="rounded-md border border-border p-3">
                <dt className="text-xs text-muted-foreground">Idade em {formatDateBR(result.until)}</dt>
                <dd className="m-0 font-medium tabular-nums">
                  {result.age.years}a {result.age.months}m {result.age.days}d
                </dd>
              </div>
            </dl>
            <ul className="m-0 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
              {result.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
              {result.rows.some((r) => r.concurrent) && <li>* Período com concomitância.</li>}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}

function RmaSimulator() {
  const integration = useRgpsIntegration();
  const toast = useToast();
  const [dib, setDib] = useState<string | null>(null);
  const [rmi, setRmi] = useState<string | null>(null);
  const [until, setUntil] = useState(todayIso().slice(0, 7));
  const [floor, setFloor] = useState(true);
  const [ceiling, setCeiling] = useState(true);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ReturnType<typeof projectRma> | null>(null);
  const project = async () => {
    if (!dib || !rmi) {
      setResult({ ok: false, error: 'Informe a DIB e a renda mensal inicial.' });
      return;
    }
    setLoading(true);
    try {
      const range = { competenciaInicial: dib.slice(0, 7), competenciaFinal: until };
      const [readjustments, limits] = await Promise.all([
        api.get<{ items: ReadjustmentRow[] }>('/rgps/tables/reajuste', range),
        api.get<{ items: LimitRow[] }>('/rgps/tables/limites', {
          competenciaInicial: dib.slice(0, 7),
          competenciaFinal: until,
        }),
      ]);
      setResult(projectRma({ dib, rmi, until, floor, ceiling }, readjustments.items, limits.items));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };
  return (
    <Card
      title="Simulador RMA"
      meta="Reajustes anuais (o primeiro proporcional), com piso e teto. Sem IRT e revisões."
    >
      <div className="space-y-4">
        {integration.data && !integration.data.tables && (
          <Banner tone="warning">
            Tabelas de reajuste indisponíveis: a integração com a Fábrica de Cálculos está desligada.
          </Banner>
        )}
        <FormRow cols={4}>
          <Field label="DIB" required htmlFor="rgps-rma-dib">
            <DateInput id="rgps-rma-dib" value={dib} onChange={setDib} />
          </Field>
          <Field label="Renda mensal inicial" required htmlFor="rgps-rma-rmi">
            <MoneyInput id="rgps-rma-rmi" value={rmi} onChange={setRmi} />
          </Field>
          <Field label="Limitar até (AAAA-MM)" htmlFor="rgps-rma-ate">
            <TextInput
              id="rgps-rma-ate"
              maxLength={7}
              value={until}
              onChange={(e) => setUntil(e.target.value)}
              placeholder="2026-11"
            />
          </Field>
          <div className="flex flex-col justify-end gap-2">
            <Checkbox
              label="Não ficar abaixo do mínimo"
              checked={floor}
              onCheckedChange={(c) => setFloor(c === true)}
            />
            <Checkbox
              label="Limitar ao teto"
              checked={ceiling}
              onCheckedChange={(c) => setCeiling(c === true)}
            />
          </div>
        </FormRow>
        <Button
          icon={<Icon name="trend-up" />}
          loading={loading}
          disabled={integration.data?.tables === false}
          onClick={() => void project()}
        >
          Projetar renda
        </Button>
        {result && !result.ok && <p className="m-0 text-sm text-destructive">{result.error}</p>}
        {result?.ok && (
          <>
            <p className="m-0 text-sm">
              Renda em {ymBR(result.until)}:{' '}
              <strong className="font-medium tabular-nums">{brl(result.rma)}</strong>
            </p>
            {result.rows.length > 0 && (
              <TableSurface caption="Reajustes aplicados" compact>
                <TableHeader>
                  <TableRow>
                    <TableHead>Competência</TableHead>
                    <TableHead className="text-right">Índice</TableHead>
                    <TableHead className="text-right">Antes</TableHead>
                    <TableHead className="text-right">Depois</TableHead>
                    <TableHead>Observação</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {result.rows.map((r) => (
                    <TableRow key={r.competencia}>
                      <TableCell className="tabular-nums">{ymBR(r.competencia)}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.rate.replace('.', ',')}%</TableCell>
                      <TableCell className="text-right tabular-nums">{brl(r.before)}</TableCell>
                      <TableCell className="text-right tabular-nums">{brl(r.after)}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {[r.note, r.source].filter(Boolean).join(' · ')}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </TableSurface>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ segmentador de PDF

function PdfSplitter() {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [ranges, setRanges] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const run = async () => {
    if (!file) {
      toast.error('Selecione o PDF.');
      return;
    }
    if (!ranges.trim()) {
      toast.error('Informe os intervalos de páginas.');
      return;
    }
    setBusy(true);
    const id = toast.loading('Separando o PDF…');
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('ranges', ranges);
      const res = await api.response('POST', '/rgps/pdf-split', form);
      const disposition = res.headers.get('Content-Disposition') ?? '';
      const match = /filename\*=UTF-8''([^;]+)/.exec(disposition);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = match ? decodeURIComponent(match[1]) : 'segmentos.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast.success('Segmentos gerados.', { id });
    } catch (e) {
      toast.error(errorMessage(e), { id });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Segmentador PDF" meta="O arquivo não é enviado à Fábrica.">
      <FormStack>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={input}
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="outline"
            icon={<Icon name="file-upload" />}
            onClick={() => input.current?.click()}
          >
            {file ? 'Trocar PDF' : 'Selecionar PDF'}
          </Button>
          {file && (
            <span className="min-w-0 text-sm [overflow-wrap:anywhere]">
              {file.name} · {(file.size / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}{' '}
              MB
            </span>
          )}
        </div>
        <Field
          label="Intervalos de páginas"
          htmlFor="rgps-split-ranges"
          hint="Um intervalo gera um PDF; vários, um ZIP."
        >
          <TextInput
            id="rgps-split-ranges"
            value={ranges}
            onChange={(e) => setRanges(e.target.value)}
            placeholder="1-3, 4, 5-12"
          />
        </Field>
        <div>
          <Button
            icon={<Icon name="layer-group" />}
            loading={busy}
            disabled={busy}
            onClick={() => void run()}
          >
            Gerar segmentos
          </Button>
        </div>
      </FormStack>
    </Card>
  );
}

// ------------------------------------------------------------------ extrator de padrões

const PATTERNS: { key: string; label: string; regex: RegExp }[] = [
  { key: 'nb', label: 'Número de benefício (NB)', regex: /\b\d{3}\.?\d{3}\.?\d{3}-?\d\b/g },
  { key: 'cpf', label: 'CPF', regex: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g },
  { key: 'cnpj', label: 'CNPJ', regex: /\b[\dA-Z]{2}\.[\dA-Z]{3}\.[\dA-Z]{3}\/[\dA-Z]{4}-\d{2}\b/g },
  { key: 'nit', label: 'NIT/PIS/PASEP', regex: /\b\d{3}\.\d{5}\.\d{2}-\d\b/g },
  { key: 'cnj', label: 'Número do processo (CNJ)', regex: /\b\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}\b/g },
  {
    key: 'data',
    label: 'Datas (dd/mm/aaaa)',
    regex: /\b(?:0[1-9]|[12]\d|3[01])\/(?:0[1-9]|1[0-2])\/\d{4}\b/g,
  },
  { key: 'competencia', label: 'Competências (mm/aaaa)', regex: /(?<![\d/])(?:0[1-9]|1[0-2])\/\d{4}\b/g },
  { key: 'valor', label: 'Valores (R$ 1.234,56)', regex: /(?:R\$\s?)?\b\d{1,3}(?:\.\d{3})*,\d{2}\b/g },
];

function PatternExtractor() {
  const [pattern, setPattern] = useState('nb');
  const [custom, setCustom] = useState('');
  const [text, setText] = useState('');
  const [unique, setUnique] = useState(true);
  const { matches, error } = useMemo(() => {
    let regex: RegExp | null = null;
    if (pattern === 'custom') {
      if (!custom.trim()) return { matches: [] as string[], error: '' };
      try {
        regex = new RegExp(custom, 'g');
      } catch {
        return { matches: [] as string[], error: 'Expressão regular inválida.' };
      }
    } else {
      regex = PATTERNS.find((p) => p.key === pattern)?.regex ?? null;
    }
    if (!regex || !text) return { matches: [] as string[], error: '' };
    const found = [
      ...text.matchAll(new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`)),
    ]
      .map((m) => m[0])
      .filter(Boolean)
      .slice(0, 5000);
    return { matches: unique ? [...new Set(found)] : found, error: '' };
  }, [pattern, custom, text, unique]);
  return (
    <Card title="Extrator de padrões">
      <FormStack>
        <FormRow cols={2}>
          <Field label="Padrão" htmlFor="rgps-regex-padrao">
            <Select
              id="rgps-regex-padrao"
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              options={[
                ...PATTERNS.map((p) => ({ value: p.key, label: p.label })),
                { value: 'custom', label: 'Expressão regular personalizada' },
              ]}
            />
          </Field>
          {pattern === 'custom' && (
            <Field label="Expressão regular" htmlFor="rgps-regex-custom" error={error || undefined}>
              <TextInput
                id="rgps-regex-custom"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                placeholder="\d{2}/\d{4}"
              />
            </Field>
          )}
        </FormRow>
        <Field label="Texto" htmlFor="rgps-regex-texto">
          <Textarea
            id="rgps-regex-texto"
            rows={10}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Cole aqui o texto do CNIS, da carta de concessão ou do processo."
          />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Checkbox label="Sem repetições" checked={unique} onCheckedChange={(c) => setUnique(c === true)} />
          <span className="text-sm text-muted-foreground">
            {matches.length} {matches.length === 1 ? 'ocorrência' : 'ocorrências'}
          </span>
          <CopyButton
            className="ml-auto"
            label="Copiar ocorrências"
            text={matches.join('\n')}
            disabled={!matches.length}
          />
        </div>
        {matches.length > 0 && (
          <ol className="m-0 max-h-72 list-decimal space-y-0.5 overflow-y-auto rounded-lg border border-border py-2 pr-2 pl-8 text-sm tabular-nums">
            {matches.map((m, i) => (
              <li key={`${m}-${i}`}>{m}</li>
            ))}
          </ol>
        )}
      </FormStack>
    </Card>
  );
}
