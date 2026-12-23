import { useState, type ReactNode } from 'react';
import { TableHeader, TableRow, TableHead, TableBody, TableCell } from '@orvya/ui/shadcn/table';
import {
  AddLink,
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  DateInput,
  Disclosure,
  Field,
  FormModal,
  FormRow,
  FormStack,
  Icon,
  IconButton,
  PageHeader,
  PageLoading,
  Select,
  TableSurface,
  Textarea,
  TextInput,
  useConfirm,
} from '@orvya/ui';
import {
  CRITERIO_SALARIO_MATERNIDADE_OPTIONS,
  EFEITOS_EXCLUSAO_EC103_OPTIONS,
  EFEITOS_EXCLUSAO_OPTIONS,
  ESPECIE_OPTIONS,
  especieLabel,
  FORMA_CONTAGEM,
  FORMA_CONTAGEM_OPTIONS,
  GRAU_DEFICIENCIA_OPTIONS,
  MARCO_CARENCIA_OPTIONS,
  MARCO_TEMPORAL_OPTIONS,
  MARCOS_TEMPORAIS,
  MOTIVO_CONTAGEM_OPTIONS,
  NATUREZA_VINCULO_OPTIONS,
  REQUISITO_B41_PCD_OPTIONS,
  TIPO_SEGURADO_OPTIONS,
} from '@orvya/shared/calc/rgps/labels';
import { formatDuration } from '@orvya/shared/calc/rgps/time';
import { ErrorCard } from '@/components/ErrorCard';
import { plural } from '@/lib/format';
import { brl, dateBR, num, todayIso, ymBR } from './api';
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

// ------------------------------------------------------------------ entrada (contrato CalculoTempoApi/CalculoRmiApi)

type Salario = {
  competencia: string;
  valor: number;
  valorLc123?: number;
  dataRecolhimento?: string;
  origem?: string;
  indicadores?: string[];
  excluido?: boolean;
};
export type Periodo = {
  dataInicial: string;
  dataFinal: string;
  descricao: string;
  formaContagem?: string;
  motivoContagem?: string;
  naturezaVinculo?: string;
  contarCarencia: boolean;
  prioritario: boolean;
  desempregoInvoluntario?: boolean;
  computavelDesde?: string | null;
  fatorConversaoModificado?: number | null;
  observacao?: string;
  excluido?: boolean;
  salarios?: Salario[];
  [extra: string]: unknown;
};
type PeriodoPcd = { dataInicial: string; dataFinal: string; grauDeficiencia: string; excluido?: boolean };
type Opcoes = Record<string, string | number | boolean | null | undefined> & { especie: number | null };

export interface BenefitsInput {
  dataApuracao: string;
  der?: string | null;
  fatoGerador?: string | null;
  dataAcidente?: string | null;
  dadosSegurado: { nascimento: string; sexo: string; tipo: string };
  opcoesContagem: Opcoes;
  periodosContribuicao: Periodo[];
  periodosPcd: PeriodoPcd[];
  salarios?: Salario[];
  salariosAnoCivil?: Salario[];
  processo?: { nomeCalculo?: string; numero?: string; autor?: string };
  marcoTemporal?: string | null;
  aplicarIrsmFev94?: boolean;
  calcularRmiPcdComRegraAnterior?: boolean;
  criterioSalarioMaternidade?: string | null;
  beneficios?: unknown[];
  descarteManual?: { competencias: string[] };
}

const defaults = (): BenefitsInput => ({
  dataApuracao: todayIso(),
  der: null,
  dadosSegurado: { nascimento: '', sexo: '', tipo: 'COMUM' },
  opcoesContagem: { especie: 42 },
  periodosContribuicao: [],
  periodosPcd: [],
  processo: {},
});

const newPeriod = (): Periodo => ({
  dataInicial: '',
  dataFinal: '',
  descricao: '',
  formaContagem: 'COMUM',
  naturezaVinculo: 'EMPREGADO',
  motivoContagem: 'NAO_DEFINIDO',
  contarCarencia: true,
  prioritario: false,
  salarios: [],
});

/** Chaves de entrada aceitas pelas rotas de tempo e RMI (para aplicar um arquivo .calc lido pela Fábrica). */
const INPUT_KEYS = [
  'dataApuracao',
  'der',
  'fatoGerador',
  'dataAcidente',
  'dadosSegurado',
  'opcoesContagem',
  'periodosContribuicao',
  'periodosPcd',
  'salarios',
  'salariosAnoCivil',
  'processo',
  'marcoTemporal',
  'aplicarIrsmFev94',
  'calcularRmiPcdComRegraAnterior',
  'criterioSalarioMaternidade',
  'descarteManual',
  'beneficios',
] as const;

const yes = (v: unknown) => v === true;

/**
 * Trocar a espécie ou o tipo de segurado desliga as opções que só aparecem na escolha anterior: elas iriam à Fábrica sem
 * nada na tela que as mostrasse.
 */
function dropHidden(input: BenefitsInput): BenefitsInput {
  const especie = input.opcoesContagem.especie ?? 0;
  const { tipo } = input.dadosSegurado;
  const shown: Record<string, boolean> = {
    requisitoB41Pcd: especie === 41 && tipo === 'PCD',
    aplicarArt3Lei11718: especie === 41 && tipo === 'RURICOLA',
    numeroDependentes: [21, 25, 93].includes(especie),
    coeficienteAuxilioAcidente: [36, 94].includes(especie),
    isencaoCarenciaB31ouB32: [31, 32].includes(especie),
    exigirIdadeMinimaB46Ec103: especie === 46,
  };
  return {
    ...input,
    opcoesContagem: {
      ...input.opcoesContagem,
      ...Object.fromEntries(
        Object.keys(shown)
          .filter((key) => !shown[key])
          .map((key) => [key, null]),
      ),
    },
    dataAcidente: especie === 93 ? input.dataAcidente : null,
    calcularRmiPcdComRegraAnterior: tipo === 'PCD' ? input.calcularRmiPcdComRegraAnterior : undefined,
  };
}

/** RGPS Benefícios: tempo de contribuição, análise de benefícios (regras da EC 103/2019) e RMI, pela Fábrica de Cálculos. */
export default function BenefitsPage() {
  const editor = useRgpsEditor<BenefitsInput>('BENEFICIOS', defaults);
  const confirm = useConfirm();
  const { input, patch } = editor;
  if (editor.id && editor.detail.isPending) return <PageLoading />;
  if (editor.detail.error)
    return (
      <>
        <PageHeader title="RGPS Benefícios" />
        <ErrorCard error={editor.detail.error} onRetry={() => editor.detail.refetch()} />
      </>
    );
  const opts = input.opcoesContagem;
  const setOpt = (value: Partial<Opcoes>) => patch({ opcoesContagem: { ...opts, ...value } });
  const segurado = input.dadosSegurado;
  const setSegurado = (value: Partial<BenefitsInput['dadosSegurado']>) =>
    patch({ dadosSegurado: { ...segurado, ...value } });

  const applyCnis = async (
    r: {
      dadosSegurado?: { nome?: string; nascimento?: string };
      periodosContribuicao?: Periodo[];
      salariosAnoCivil?: Salario[];
    } | null,
  ): Promise<ReadingOutcome> => {
    if (!r?.periodosContribuicao?.length && !r?.salariosAnoCivil?.length) return 'empty';
    if (
      input.periodosContribuicao.length &&
      !(await confirm({
        title: 'Substituir os períodos?',
        message: 'Os períodos e salários do extrato CNIS vão substituir os períodos atuais do cálculo.',
        confirmLabel: 'Substituir',
      }))
    )
      return 'cancelled';
    patch({
      periodosContribuicao: (r.periodosContribuicao ?? []).map((p) => ({ ...newPeriod(), ...p })),
      salariosAnoCivil: r.salariosAnoCivil ?? [],
      dadosSegurado: { ...segurado, nascimento: r.dadosSegurado?.nascimento || segurado.nascimento },
    });
    if (!editor.description && r.dadosSegurado?.nome)
      editor.setDescription(`RGPS Benefícios — ${r.dadosSegurado.nome}`);
    return 'imported';
  };
  const applyCalc = async (r: Record<string, unknown> | null): Promise<ReadingOutcome> => {
    if (!r || typeof r !== 'object') return 'empty';
    const source = (r.dados && typeof r.dados === 'object' ? r.dados : r) as Record<string, unknown>;
    const picked = Object.fromEntries(
      INPUT_KEYS.filter((k) => source[k] !== undefined).map((k) => [k, source[k]]),
    );
    if (!Object.keys(picked).length) return 'empty';
    if (
      input.periodosContribuicao.length &&
      !(await confirm({
        title: 'Abrir o arquivo da Fábrica?',
        message: 'Os dados do arquivo .calc vão substituir os dados atuais do cálculo.',
        confirmLabel: 'Abrir',
      }))
    )
      return 'cancelled';
    editor.setInput({ ...defaults(), ...(picked as Partial<BenefitsInput>) } as BenefitsInput);
    return 'imported';
  };

  return (
    <div className="calc-module min-w-0">
      <PageHeader
        title={editor.id ? editor.description || 'RGPS Benefícios' : 'RGPS Benefícios'}
        actions={<RgpsHeaderActions editor={editor} />}
      />
      <div className="stack">
        <RgpsNotices editor={editor} />
        <fieldset
          disabled={!editor.editable || editor.busy || editor.running}
          className="stack m-0 min-w-0 border-0 p-0"
        >
          <Card
            title="Dados do cálculo"
            action={
              <ReadingButton<Record<string, unknown>>
                type="calc-tempo"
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

          <Card title="Segurado e datas">
            <FormStack>
              <FormRow cols={3}>
                <Field label="Data de nascimento" required htmlFor="rgps-nascimento">
                  <DateInput
                    id="rgps-nascimento"
                    value={segurado.nascimento || null}
                    onChange={(v) => setSegurado({ nascimento: v ?? '' })}
                  />
                </Field>
                <Field label="Sexo" required htmlFor="rgps-sexo">
                  <Select
                    id="rgps-sexo"
                    value={segurado.sexo}
                    placeholder="Escolha"
                    onChange={(e) => setSegurado({ sexo: e.target.value })}
                    options={[
                      { value: 'F', label: 'Feminino' },
                      { value: 'M', label: 'Masculino' },
                    ]}
                  />
                </Field>
                <Field label="Tipo de segurado" htmlFor="rgps-tipo">
                  <Select
                    id="rgps-tipo"
                    value={segurado.tipo}
                    onChange={(e) =>
                      editor.setInput((current) =>
                        dropHidden({
                          ...current,
                          dadosSegurado: { ...current.dadosSegurado, tipo: e.target.value },
                        }),
                      )
                    }
                    options={TIPO_SEGURADO_OPTIONS}
                  />
                </Field>
              </FormRow>
              <FormRow cols={4}>
                <Field
                  label="Data de apuração"
                  required
                  htmlFor="rgps-apuracao"
                  hint="DER, DIB ou outra data."
                >
                  <DateInput
                    id="rgps-apuracao"
                    value={input.dataApuracao || null}
                    onChange={(v) => patch({ dataApuracao: v ?? '' })}
                  />
                </Field>
                <Field label="DER" htmlFor="rgps-der">
                  <DateInput id="rgps-der" value={input.der ?? null} onChange={(v) => patch({ der: v })} />
                </Field>
                <Field label="Fato gerador" htmlFor="rgps-fato" hint="Se diferente da DER (DII, óbito).">
                  <DateInput
                    id="rgps-fato"
                    value={input.fatoGerador ?? null}
                    onChange={(v) => patch({ fatoGerador: v })}
                  />
                </Field>
                {opts.especie === 93 && (
                  <Field label="Data do acidente" htmlFor="rgps-acidente">
                    <DateInput
                      id="rgps-acidente"
                      value={input.dataAcidente ?? null}
                      onChange={(v) => patch({ dataAcidente: v })}
                    />
                  </Field>
                )}
              </FormRow>
            </FormStack>
          </Card>

          <Card title="Benefício e opções de contagem">
            <FormStack>
              <FormRow cols={3}>
                <Field label="Espécie" required htmlFor="rgps-especie">
                  <Select
                    id="rgps-especie"
                    value={opts.especie == null ? '' : String(opts.especie)}
                    placeholder="Escolha"
                    onChange={(e) =>
                      editor.setInput((current) =>
                        dropHidden({
                          ...current,
                          opcoesContagem: {
                            ...current.opcoesContagem,
                            especie: e.target.value ? Number(e.target.value) : null,
                          },
                        }),
                      )
                    }
                    options={ESPECIE_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))}
                  />
                </Field>
                <Field label="Marco da carência" htmlFor="rgps-marco-carencia">
                  <Select
                    id="rgps-marco-carencia"
                    value={String(opts.marcoCarencia ?? '')}
                    placeholder="Padrão da Fábrica"
                    onChange={(e) => setOpt({ marcoCarencia: e.target.value || null })}
                    options={MARCO_CARENCIA_OPTIONS}
                  />
                </Field>
                {segurado.tipo === 'PCD' && opts.especie === 41 && (
                  <Field label="Requisito da aposentadoria por idade PcD" htmlFor="rgps-b41">
                    <Select
                      id="rgps-b41"
                      value={String(opts.requisitoB41Pcd ?? '')}
                      placeholder="Padrão da Fábrica"
                      onChange={(e) => setOpt({ requisitoB41Pcd: e.target.value || null })}
                      options={REQUISITO_B41_PCD_OPTIONS}
                    />
                  </Field>
                )}
                {[21, 25, 93].includes(opts.especie ?? 0) && (
                  <Field
                    label="Número de dependentes"
                    htmlFor="rgps-dependentes"
                    hint="Fato gerador anterior à Lei 9.032/1995."
                  >
                    <TextInput
                      id="rgps-dependentes"
                      inputMode="numeric"
                      value={opts.numeroDependentes == null ? '' : String(opts.numeroDependentes)}
                      onChange={(e) =>
                        setOpt({
                          numeroDependentes: e.target.value
                            ? Number(e.target.value.replace(/\D/g, ''))
                            : null,
                        })
                      }
                    />
                  </Field>
                )}
                {[36, 94].includes(opts.especie ?? 0) && (
                  <Field
                    label="Percentual do auxílio-acidente"
                    htmlFor="rgps-coef"
                    hint="Fato gerador anterior à Lei 9.032/1995 (Lei 8.213/1991, art. 86)."
                  >
                    <Select
                      id="rgps-coef"
                      value={
                        opts.coeficienteAuxilioAcidente == null ? '' : String(opts.coeficienteAuxilioAcidente)
                      }
                      placeholder="Padrão da Fábrica"
                      onChange={(e) =>
                        setOpt({ coeficienteAuxilioAcidente: e.target.value ? Number(e.target.value) : null })
                      }
                      options={[
                        { value: '0.3', label: '30%' },
                        { value: '0.4', label: '40%' },
                        { value: '0.6', label: '60%' },
                      ]}
                    />
                  </Field>
                )}
              </FormRow>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                <Checkbox
                  label="Analisar todos os grupos de benefícios"
                  checked={yes(editor.options.porGrupos)}
                  onCheckedChange={(c) => editor.setOptions({ ...editor.options, porGrupos: c === true })}
                />
                <Checkbox
                  label="Calcular também a RMI"
                  checked={yes(editor.options.calcularRmi)}
                  onCheckedChange={(c) => editor.setOptions({ ...editor.options, calcularRmi: c === true })}
                />
                <Checkbox
                  label="Carência após a EC 103 nos programados"
                  checked={yes(opts.carenciaAposEc103)}
                  onCheckedChange={(c) => setOpt({ carenciaAposEc103: c === true })}
                />
                <Checkbox
                  label="Fator previdenciário após a EC 103"
                  checked={yes(opts.aplicarFatorAposEc103)}
                  onCheckedChange={(c) => setOpt({ aplicarFatorAposEc103: c === true })}
                />
                <Checkbox
                  label="Incorporar a prorrogação de 120 contribuições"
                  checked={yes(opts.incorporar120Contribuicoes)}
                  onCheckedChange={(c) => setOpt({ incorporar120Contribuicoes: c === true })}
                />
                {[31, 32].includes(opts.especie ?? 0) && (
                  <Checkbox
                    label="Isenção de carência (B31/B32)"
                    checked={yes(opts.isencaoCarenciaB31ouB32)}
                    onCheckedChange={(c) => setOpt({ isencaoCarenciaB31ouB32: c === true })}
                  />
                )}
                {opts.especie === 41 && segurado.tipo === 'RURICOLA' && (
                  <Checkbox
                    label="Contagem multiplicada da carência rural (Lei 11.718/2008)"
                    checked={yes(opts.aplicarArt3Lei11718)}
                    onCheckedChange={(c) => setOpt({ aplicarArt3Lei11718: c === true })}
                  />
                )}
                {opts.especie === 46 && (
                  <Checkbox
                    label="Dispensar a idade do art. 19, § 1º, I, da EC 103"
                    checked={yes(opts.exigirIdadeMinimaB46Ec103)}
                    onCheckedChange={(c) => setOpt({ exigirIdadeMinimaB46Ec103: c === true })}
                  />
                )}
              </div>
              <Disclosure title="Análise de recolhimentos (abaixo do mínimo, em atraso, após o fato gerador)">
                <div className="space-y-4 pt-2">
                  <ExclusionRow
                    opts={opts}
                    setOpt={setOpt}
                    flag="analisarCompetenciasAbaixoDoMinimoAposEc103"
                    start="inicioExclusaoAbaixoMinimoEc103"
                    effects="efeitosExclusaoAbaixoMinimoEc103"
                    label="Excluir competências abaixo do mínimo após a EC 103"
                    effectOptions={EFEITOS_EXCLUSAO_EC103_OPTIONS}
                  />
                  <ExclusionRow
                    opts={opts}
                    setOpt={setOpt}
                    flag="analisarRecolhimentosAbaixoDoMinimo"
                    start="inicioAnaliseRecolhimentosAbaixoDoMinimo"
                    effects="efeitosExclusaoRecolhimentosAbaixoDoMinimo"
                    label="Excluir recolhimentos de CI/facultativo abaixo do mínimo"
                    effectOptions={EFEITOS_EXCLUSAO_OPTIONS}
                  />
                  <ExclusionRow
                    opts={opts}
                    setOpt={setOpt}
                    flag="analisarRecolhimentosEmAtraso"
                    start="inicioAnaliseRecolhimentosEmAtraso"
                    effects="efeitosExclusaoRecolhimentosEmAtraso"
                    label="Excluir recolhimentos em atraso"
                    effectOptions={EFEITOS_EXCLUSAO_OPTIONS}
                  />
                  <ExclusionRow
                    opts={opts}
                    setOpt={setOpt}
                    flag="excluirRecolhidoAposFatoGerador"
                    start="inicioExclusaoRecolhidoAposFatoGerador"
                    effects="efeitosExclusaoRecolhidoAposFatoGerador"
                    label="Excluir recolhimentos feitos após o fato gerador"
                    effectOptions={EFEITOS_EXCLUSAO_OPTIONS}
                  />
                </div>
              </Disclosure>
              {yes(editor.options.calcularRmi) && (
                <FormRow cols={3}>
                  <Field
                    label="Marco temporal da RMI"
                    htmlFor="rgps-marco-rmi"
                    hint="Em branco, todos os marcos cabíveis."
                  >
                    <Select
                      id="rgps-marco-rmi"
                      value={input.marcoTemporal ?? ''}
                      placeholder="Todos os marcos"
                      onChange={(e) => patch({ marcoTemporal: e.target.value || null })}
                      options={MARCO_TEMPORAL_OPTIONS}
                    />
                  </Field>
                  <Field label="Salário-maternidade" htmlFor="rgps-maternidade">
                    <Select
                      id="rgps-maternidade"
                      value={input.criterioSalarioMaternidade ?? ''}
                      placeholder="Padrão da Fábrica"
                      onChange={(e) => patch({ criterioSalarioMaternidade: e.target.value || null })}
                      options={CRITERIO_SALARIO_MATERNIDADE_OPTIONS}
                    />
                  </Field>
                  <div className="flex flex-col justify-end gap-3">
                    <Checkbox
                      label="Aplicar o IRSM de fevereiro de 1994"
                      checked={yes(input.aplicarIrsmFev94)}
                      onCheckedChange={(c) => patch({ aplicarIrsmFev94: c === true })}
                    />
                    {segurado.tipo === 'PCD' && (
                      <Checkbox
                        label="PcD também pela regra anterior (Lei 9.876/1999)"
                        checked={yes(input.calcularRmiPcdComRegraAnterior)}
                        onCheckedChange={(c) => patch({ calcularRmiPcdComRegraAnterior: c === true })}
                      />
                    )}
                  </div>
                </FormRow>
              )}
            </FormStack>
          </Card>

          {/* "Importar CNIS" fica nos períodos, que ele substitui (com os salários e o nascimento). */}
          <PeriodsCard
            editor={editor}
            action={
              <ReadingButton<Parameters<typeof applyCnis>[0]>
                type="cnis"
                label="Importar CNIS"
                accept=".pdf,.txt,application/pdf,text/plain"
                onResult={applyCnis}
                disabled={!editor.integration.data?.active}
              />
            }
          />
          {(segurado.tipo === 'PCD' || input.periodosPcd.length > 0) && <PcdCard editor={editor} />}

          <Card
            title="Identificação no demonstrativo"
            meta="Aparece só no PDF da Fábrica. Envie apenas o necessário."
          >
            {/* "Envie apenas o necessário": dever dos Termos de Uso da Fábrica (3.4, LGPD), não é dica de uso. */}
            <FormRow cols={3}>
              <Field label="Nome do cálculo" htmlFor="rgps-nome">
                <TextInput
                  id="rgps-nome"
                  maxLength={200}
                  value={input.processo?.nomeCalculo ?? ''}
                  onChange={(e) => patch({ processo: { ...input.processo, nomeCalculo: e.target.value } })}
                />
              </Field>
              <Field label="Número do processo" htmlFor="rgps-numero">
                <TextInput
                  id="rgps-numero"
                  maxLength={30}
                  value={input.processo?.numero ?? ''}
                  onChange={(e) => patch({ processo: { ...input.processo, numero: e.target.value } })}
                />
              </Field>
              <Field label="Parte autora" htmlFor="rgps-autor">
                <TextInput
                  id="rgps-autor"
                  maxLength={200}
                  value={input.processo?.autor ?? ''}
                  onChange={(e) => patch({ processo: { ...input.processo, autor: e.target.value } })}
                />
              </Field>
            </FormRow>
          </Card>
        </fieldset>
        <BenefitsResult editor={editor} />
        <RgpsOutputs editor={editor} />
      </div>
      <RgpsFormActions editor={editor} />
    </div>
  );
}

function ExclusionRow({
  opts,
  setOpt,
  flag,
  start,
  effects,
  label,
  effectOptions,
}: {
  opts: Opcoes;
  setOpt: (v: Partial<Opcoes>) => void;
  flag: string;
  start: string;
  effects: string;
  label: string;
  effectOptions: { value: string; label: string }[];
}) {
  const on = opts[flag] === true;
  return (
    <div className="space-y-2">
      <Checkbox
        label={label}
        checked={on}
        onCheckedChange={(c) =>
          setOpt(c === true ? { [flag]: true } : { [flag]: false, [start]: null, [effects]: null })
        }
      />
      {on && (
        <FormRow cols={2}>
          <Field label="A partir da competência (AAAA-MM)" htmlFor={`rgps-${start}`}>
            <TextInput
              id={`rgps-${start}`}
              placeholder="2019-11"
              maxLength={7}
              value={String(opts[start] ?? '')}
              onChange={(e) => setOpt({ [start]: e.target.value || null })}
            />
          </Field>
          <Field label="Efeitos" htmlFor={`rgps-${effects}`}>
            <Select
              id={`rgps-${effects}`}
              value={String(opts[effects] ?? '')}
              placeholder="Padrão da Fábrica"
              onChange={(e) => setOpt({ [effects]: e.target.value || null })}
              options={effectOptions}
            />
          </Field>
        </FormRow>
      )}
    </div>
  );
}

/** Períodos de contribuição: datas, descrição, contagem, vínculo, carência, prioridade e salários. */
function PeriodsCard({ editor, action }: { editor: RgpsEditor<BenefitsInput>; action?: ReactNode }) {
  const { input, patch } = editor;
  const [salaryIndex, setSalaryIndex] = useState<number | null>(null);
  const periods = input.periodosContribuicao;
  const setPeriod = (i: number, value: Partial<Periodo>) =>
    patch({ periodosContribuicao: periods.map((p, j) => (j === i ? { ...p, ...value } : p)) });
  const removePeriod = (i: number) => patch({ periodosContribuicao: periods.filter((_, j) => j !== i) });
  return (
    <Card
      title="Períodos de contribuição"
      action={action}
      meta={
        periods.length
          ? `${plural(periods.length, 'período', 'períodos')}${input.salariosAnoCivil?.length ? ` · ${plural(input.salariosAnoCivil.length, 'salário consolidado', 'salários consolidados')} por ano civil` : ''}`
          : undefined
      }
    >
      <div className="space-y-3">
        {periods.length > 0 && (
          <TableSurface caption="Períodos de contribuição" compact>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">Nº</TableHead>
                <TableHead>Início</TableHead>
                <TableHead>Término</TableHead>
                <TableHead>Descrição</TableHead>
                <TableHead>Contagem</TableHead>
                <TableHead>Vínculo</TableHead>
                <TableHead>Carência</TableHead>
                <TableHead>Prioritário</TableHead>
                <TableHead>Salários</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Ações</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {periods.map((p, i) => (
                <TableRow key={i} className={p.excluido ? 'opacity-60' : undefined}>
                  <TableCell className="tabular-nums">
                    {i + 1}
                    {p.excluido && <span className="sr-only"> (excluído da contagem)</span>}
                  </TableCell>
                  <TableCell className="min-w-36">
                    <DateInput
                      aria-label={`Início do período ${i + 1}`}
                      value={p.dataInicial || null}
                      onChange={(v) => setPeriod(i, { dataInicial: v ?? '' })}
                    />
                  </TableCell>
                  <TableCell className="min-w-36">
                    <DateInput
                      aria-label={`Término do período ${i + 1}`}
                      value={p.dataFinal || null}
                      onChange={(v) => setPeriod(i, { dataFinal: v ?? '' })}
                    />
                  </TableCell>
                  <TableCell className="min-w-48">
                    <TextInput
                      aria-label={`Descrição do período ${i + 1}`}
                      maxLength={400}
                      value={p.descricao}
                      onChange={(e) => setPeriod(i, { descricao: e.target.value })}
                    />
                  </TableCell>
                  <TableCell className="min-w-36">
                    <Select
                      aria-label={`Contagem do período ${i + 1}`}
                      value={p.formaContagem ?? 'COMUM'}
                      onChange={(e) => setPeriod(i, { formaContagem: e.target.value })}
                      options={FORMA_CONTAGEM_OPTIONS}
                    />
                  </TableCell>
                  <TableCell className="min-w-44">
                    <Select
                      aria-label={`Vínculo do período ${i + 1}`}
                      value={p.naturezaVinculo ?? ''}
                      placeholder="—"
                      onChange={(e) => setPeriod(i, { naturezaVinculo: e.target.value || undefined })}
                      options={NATUREZA_VINCULO_OPTIONS}
                    />
                  </TableCell>
                  <TableCell>
                    <Checkbox
                      aria-label={`Contar carência no período ${i + 1}`}
                      checked={p.contarCarencia}
                      onCheckedChange={(c) => setPeriod(i, { contarCarencia: c === true })}
                    />
                  </TableCell>
                  <TableCell>
                    <Checkbox
                      aria-label={`Período ${i + 1} prioritário`}
                      checked={p.prioritario}
                      onCheckedChange={(c) => setPeriod(i, { prioritario: c === true })}
                    />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Button variant="link" size="inline" onClick={() => setSalaryIndex(i)}>
                      {p.salarios?.length ? plural(p.salarios.length, 'salário', 'salários') : 'Incluir'}
                    </Button>
                  </TableCell>
                  <TableCell>
                    <IconButton label={`Remover o período ${i + 1}`} onClick={() => removePeriod(i)}>
                      <Icon name="trash-alt" />
                    </IconButton>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </TableSurface>
        )}
        <AddLink onClick={() => patch({ periodosContribuicao: [...periods, newPeriod()] })}>
          Incluir período
        </AddLink>
        {periods.length > 0 && (
          <Disclosure title="Motivo da contagem e observações dos períodos">
            <div className="space-y-3 pt-2">
              {periods.map((p, i) => (
                <FormRow key={i} cols={3}>
                  <Field label={`Período ${i + 1}: motivo da contagem`}>
                    <Select
                      aria-label={`Motivo da contagem do período ${i + 1}`}
                      value={p.motivoContagem ?? 'NAO_DEFINIDO'}
                      onChange={(e) => setPeriod(i, { motivoContagem: e.target.value })}
                      options={MOTIVO_CONTAGEM_OPTIONS}
                    />
                  </Field>
                  <Field label="Computável desde">
                    <DateInput
                      aria-label={`Computável desde (período ${i + 1})`}
                      value={p.computavelDesde ?? null}
                      onChange={(v) => setPeriod(i, { computavelDesde: v })}
                    />
                  </Field>
                  <Field label="Observação">
                    <TextInput
                      aria-label={`Observação do período ${i + 1}`}
                      maxLength={400}
                      value={p.observacao ?? ''}
                      onChange={(e) => setPeriod(i, { observacao: e.target.value })}
                    />
                  </Field>
                </FormRow>
              ))}
            </div>
          </Disclosure>
        )}
      </div>
      <SalariesModal
        open={salaryIndex !== null}
        period={salaryIndex === null ? null : periods[salaryIndex]}
        onClose={() => setSalaryIndex(null)}
        onSave={(salarios) => {
          if (salaryIndex !== null) setPeriod(salaryIndex, { salarios });
          setSalaryIndex(null);
        }}
      />
    </Card>
  );
}

/** Lê "01/2020 2.500,00" ou "2020-01;2500.00", uma competência por linha. Três casas depois do ponto são milhar. */
export function parseSalaries(text: string): { salaries: Salario[]; errors: string[] } {
  const salaries: Salario[] = [];
  const errors: string[] = [];
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .forEach((line, i) => {
      const m =
        /^(?:(\d{2})\/(\d{4})|(\d{4})-(\d{2}))[\s;,\t]+(?:R\$\s*)?([\d.]+(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)$/.exec(
          line,
        );
      if (!m) {
        errors.push(`Linha ${i + 1}: use "MM/AAAA valor".`);
        return;
      }
      const competencia = m[1] ? `${m[2]}-${m[1]}` : `${m[3]}-${m[4]}`;
      const raw = m[5];
      const thousands = raw.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(raw);
      const valor = Number((thousands ? raw.replace(/\./g, '') : raw).replace(',', '.'));
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia) || !Number.isFinite(valor)) {
        errors.push(`Linha ${i + 1}: competência ou valor inválido.`);
        return;
      }
      salaries.push({ competencia, valor, origem: 'USUARIO' });
    });
  return { salaries, errors };
}

/**
 * Junta o texto aplicado aos salários que o período já tinha: a linha não alterada volta como estava, e a de valor
 * corrigido mantém os dados do recolhimento (data, indicadores, exclusão), que o texto não mostra.
 */
function keepSalaryData(typed: Salario[], original: Salario[]): Salario[] {
  const left = [...original];
  const take = (s: Salario, exact: boolean) => {
    const i = left.findIndex(
      (o) => o.competencia === s.competencia && (!exact || o.valor.toFixed(2) === s.valor.toFixed(2)),
    );
    return i < 0 ? undefined : left.splice(i, 1)[0];
  };
  const same = typed.map((s) => take(s, true));
  return typed.map((s, i) => same[i] ?? { ...take(s, false), ...s });
}

function SalariesModal({
  open,
  period,
  onClose,
  onSave,
}: {
  open: boolean;
  period: Periodo | null;
  onClose: () => void;
  onSave: (salaries: Salario[]) => void;
}) {
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [loadedFor, setLoadedFor] = useState<Periodo | null>(null);
  if (open && period && loadedFor !== period) {
    setLoadedFor(period);
    setText(
      (period.salarios ?? [])
        .map(
          (s) =>
            `${s.competencia.split('-').reverse().join('/')} ${s.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        )
        .join('\n'),
    );
    setErrors([]);
  }
  return (
    <FormModal
      open={open}
      onClose={() => {
        setLoadedFor(null);
        onClose();
      }}
      title="Salários de contribuição do período"
      description={
        period
          ? `${period.descricao || 'Período'} · ${dateBR(period.dataInicial)} a ${dateBR(period.dataFinal)}`
          : undefined
      }
      confirmLabel="Aplicar salários"
      onConfirm={() => {
        const r = parseSalaries(text);
        if (r.errors.length) {
          setErrors(r.errors);
          return;
        }
        setLoadedFor(null);
        onSave(keepSalaryData(r.salaries, period?.salarios ?? []));
      }}
    >
      <Field
        label="Uma competência por linha"
        htmlFor="rgps-salarios"
        hint="Ex.: 01/2020 2.500,00. Cole a coluna de remunerações do CNIS ou de uma planilha."
        error={errors[0]}
      >
        <Textarea id="rgps-salarios" rows={12} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {errors.length > 1 && (
        <Banner tone="danger">
          <ul className="m-0 list-disc pl-5">
            {errors.slice(0, 8).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Banner>
      )}
    </FormModal>
  );
}

function PcdCard({ editor }: { editor: RgpsEditor<BenefitsInput> }) {
  const { input, patch } = editor;
  const rows = input.periodosPcd;
  const setRow = (i: number, value: Partial<PeriodoPcd>) =>
    patch({ periodosPcd: rows.map((r, j) => (j === i ? { ...r, ...value } : r)) });
  return (
    <Card title="Períodos de deficiência" meta="Grau da deficiência em cada período (LC 142/2013).">
      <div className="space-y-3">
        {rows.map((r, i) => (
          <FormRow key={i} cols={4}>
            <Field label="Início">
              <DateInput
                aria-label={`Início da deficiência ${i + 1}`}
                value={r.dataInicial || null}
                onChange={(v) => setRow(i, { dataInicial: v ?? '' })}
              />
            </Field>
            <Field label="Término">
              <DateInput
                aria-label={`Término da deficiência ${i + 1}`}
                value={r.dataFinal || null}
                onChange={(v) => setRow(i, { dataFinal: v ?? '' })}
              />
            </Field>
            <Field label="Grau">
              <Select
                aria-label={`Grau da deficiência ${i + 1}`}
                value={r.grauDeficiencia}
                onChange={(e) => setRow(i, { grauDeficiencia: e.target.value })}
                options={GRAU_DEFICIENCIA_OPTIONS}
              />
            </Field>
            <div className="flex items-end">
              <IconButton
                label={`Remover o período de deficiência ${i + 1}`}
                onClick={() => patch({ periodosPcd: rows.filter((_, j) => j !== i) })}
              >
                <Icon name="trash-alt" />
              </IconButton>
            </div>
          </FormRow>
        ))}
        <AddLink
          onClick={() =>
            patch({ periodosPcd: [...rows, { dataInicial: '', dataFinal: '', grauDeficiencia: 'LEVE' }] })
          }
        >
          Incluir período de deficiência
        </AddLink>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------ resultado

type Requisito = {
  rotulo?: string;
  nome?: string;
  resultado?: { cumprido?: boolean; porExtenso?: string; nota?: string; inconsistencia?: boolean };
};
type Implementacao = {
  data?: string;
  coeficiente?: { valor?: number; naoSeAplica?: string; fundamentacao?: string };
  fatorPrevidenciario?: { valor?: number; aplicar?: boolean; dispensadoPelosPontos?: boolean };
} & Record<string, unknown>;
type BeneficioAnalisado = {
  especie?: number;
  descricao?: string;
  fundamento?: string;
  inicioVigencia?: string;
  terminoVigencia?: string;
  alerta?: string;
  dadosApuracao?: { temDireito?: boolean; naApuracao?: Implementacao; naImplementacao?: Implementacao };
};
type TempoResult = {
  dadosPeriodos?: {
    dataInicial: string;
    dataFinal: string;
    descricao: string;
    formaContagem: string;
    fatorConversao?: number;
    tempoSimples?: number;
    tempoConvertido?: number;
    carencia?: number;
    excluido?: boolean;
    notas?: string[];
  }[];
  totais?: {
    rotulo?: string;
    simples?: number;
    convertido?: number;
    idade?: number;
    carencia?: number;
    carenciaRural?: number;
    demonstrativo?: (
      string | { rotulo?: string; simples?: number; convertido?: number; carencia?: number; idade?: number }
    )[];
  };
  beneficios?: {
    cumpridos?: BeneficioAnalisado[];
    naoCumpridos?: BeneficioAnalisado[];
    possivelReafirmacao?: BeneficioAnalisado[];
    regrasProgressivas?: { rotulo: string; cumpridos?: BeneficioAnalisado[] }[];
  };
};
type RmiBlock = {
  marcoTemporal?: string;
  maiorRmi?: number;
  beneficiosMaisVantajosos?: (BeneficioAnalisado & {
    dadosRmi?: {
      competenciaInicial?: string;
      competenciaFinal?: string;
      media?: number;
      divisor?: number;
      salarioBeneficio?: number;
      coeficiente?: number;
      fatorPrevidenciario?: number;
      aplicouFator?: boolean;
      rmi?: number;
      rmiReajustada?: number;
      teto?: number;
      piso?: number;
    };
  })[];
  aviso?: string;
  conclusao?: { completo?: boolean };
};
type BenefitsResultData = {
  tempo?: TempoResult | { tipo: string; especie: number; resultado: TempoResult }[];
  porGrupos?: boolean;
  rmi?: RmiBlock[] | null;
  rmiErro?: string | null;
};

const REQUISITOS = [
  'carencia',
  'idade',
  'tempo',
  'pontos',
  'pedagio',
  'tempoDeficiencia',
  'deficiencia',
  'qualidadeSegurado',
  'imediatidade',
] as const;

function BenefitsResult({ editor }: { editor: RgpsEditor<BenefitsInput> }) {
  const d = editor.detail.data;
  if (!d || d.status !== 'COMPUTED' || !d.result) return null;
  const r = d.result as BenefitsResultData;
  const groups = r.porGrupos && Array.isArray(r.tempo) ? r.tempo : null;
  return (
    <>
      {groups ? (
        <Card title="Resultado por grupo de benefícios">
          <div className="space-y-2">
            {groups.map((g, i) => (
              <Disclosure
                key={i}
                defaultOpen={i === 0}
                title={`${especieLabel(g.especie)} · segurado ${g.tipo === 'PCD' ? 'com deficiência' : g.tipo === 'RURICOLA' ? 'rurícola' : 'comum'} · ${(g.resultado.beneficios?.cumpridos ?? []).length} com requisitos cumpridos`}
              >
                <TempoView tempo={g.resultado} />
              </Disclosure>
            ))}
          </div>
        </Card>
      ) : r.tempo && !Array.isArray(r.tempo) ? (
        <TempoView tempo={r.tempo} card />
      ) : null}
      {r.rmiErro && (
        <Banner tone="warning" title="A RMI não foi calculada">
          {r.rmiErro}
        </Banner>
      )}
      {r.rmi && r.rmi.length > 0 && <RmiView blocks={r.rmi} />}
    </>
  );
}

function TempoView({ tempo, card }: { tempo: TempoResult; card?: boolean }) {
  const t = tempo.totais;
  const content = (
    <div className="space-y-5">
      {t && (
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Total
            label="Tempo simples"
            value={t.simples == null ? '—' : formatDuration(t.simples, 'full')}
            hint={t.simples == null ? undefined : plural(t.simples, 'dia', 'dias')}
          />
          <Total
            label="Tempo convertido"
            value={t.convertido == null ? '—' : formatDuration(t.convertido, 'full')}
            hint={t.convertido == null ? undefined : plural(t.convertido, 'dia', 'dias')}
          />
          <Total
            label="Carência"
            value={
              t.carencia == null
                ? '—'
                : `${t.carencia} ${t.carencia === 1 ? 'contribuição' : 'contribuições'}`
            }
            hint={t.carenciaRural ? `Rural: ${t.carenciaRural}` : undefined}
          />
          <Total label="Idade na apuração" value={t.idade == null ? '—' : `${Math.floor(t.idade)} anos`} />
        </dl>
      )}
      <BenefitList
        title="Benefícios com requisitos cumpridos"
        items={tempo.beneficios?.cumpridos}
        tone="success"
      />
      <BenefitList
        title="Possível reafirmação da DER (Tema 995/STJ)"
        items={tempo.beneficios?.possivelReafirmacao}
        tone="warning"
      />
      <BenefitList
        title="Benefícios sem requisitos cumpridos"
        items={tempo.beneficios?.naoCumpridos}
        tone="neutral"
        collapsed
      />
      {tempo.dadosPeriodos && tempo.dadosPeriodos.length > 0 && (
        <Disclosure title={`Períodos analisados (${tempo.dadosPeriodos.length})`}>
          <TableSurface caption="Períodos analisados pela Fábrica" compact>
            <TableHeader>
              <TableRow>
                <TableHead>Período</TableHead>
                <TableHead>Descrição</TableHead>
                <TableHead>Contagem</TableHead>
                <TableHead className="text-right">Fator</TableHead>
                <TableHead className="text-right">Simples</TableHead>
                <TableHead className="text-right">Convertido</TableHead>
                <TableHead className="text-right">Carência</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tempo.dadosPeriodos.map((p, i) => (
                <TableRow key={i} className={p.excluido ? 'opacity-60' : undefined}>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {dateBR(p.dataInicial)} a {dateBR(p.dataFinal)}
                  </TableCell>
                  <TableCell>
                    {p.descricao}
                    {p.excluido && <span className="sr-only"> (excluído da contagem)</span>}
                    {p.notas?.length ? (
                      <span className="block text-xs text-muted-foreground">{p.notas.join(' ')}</span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {FORMA_CONTAGEM[p.formaContagem as keyof typeof FORMA_CONTAGEM] ?? p.formaContagem}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{num(p.fatorConversao)}</TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums">
                    {p.tempoSimples == null ? '—' : formatDuration(p.tempoSimples, 'full')}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums">
                    {p.tempoConvertido == null ? '—' : formatDuration(p.tempoConvertido, 'full')}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{p.carencia ?? '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </TableSurface>
        </Disclosure>
      )}
      {t?.demonstrativo && t.demonstrativo.some((l) => typeof l === 'string') && (
        <Disclosure title="Demonstrativo dos totais">
          <ul className="m-0 list-none space-y-1 p-0 text-sm">
            {t.demonstrativo.map((l, i) => (
              <li key={i}>
                {typeof l === 'string'
                  ? l
                  : `${l.rotulo ?? ''}: ${l.simples == null ? '—' : formatDuration(l.simples, 'full')}`}
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </div>
  );
  return card ? <Card title="Resultado: tempo de contribuição e benefícios">{content}</Card> : content;
}

function Total({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-md border border-border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="m-0 text-base font-medium tabular-nums">{value}</dd>
      {hint && <dd className="m-0 text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

function BenefitList({
  title,
  items,
  tone,
  collapsed,
}: {
  title: string;
  items?: BeneficioAnalisado[];
  tone: 'success' | 'warning' | 'neutral';
  collapsed?: boolean;
}) {
  if (!items?.length) return null;
  const list = (
    <div className="space-y-3">
      {items.map((b, i) => {
        const ap = b.dadosApuracao?.naApuracao;
        const reqs = REQUISITOS.map((k) => [k, ap?.[k] as Requisito | undefined] as const).filter(
          ([, v]) => v?.resultado,
        );
        return (
          <div key={i} className="rounded-md border border-border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={tone === 'neutral' ? 'neutral' : tone}>{especieLabel(b.especie)}</Badge>
              <span className="text-sm">{b.descricao}</span>
              {b.fundamento && <span className="text-xs text-muted-foreground">{b.fundamento}</span>}
            </div>
            {reqs.length > 0 && (
              <ul className="m-0 mt-2 list-none space-y-1 p-0 text-sm">
                {reqs.map(([key, req]) => (
                  <li key={key} className="flex gap-2">
                    <Icon
                      name={req?.resultado?.cumprido ? 'check-circle' : 'times-circle'}
                      size="sm"
                      className={
                        req?.resultado?.cumprido ? 'text-success-soft-foreground' : 'text-muted-foreground'
                      }
                      aria-hidden
                    />
                    <span>
                      <span className="sr-only">
                        {req?.resultado?.cumprido ? 'Cumprido. ' : 'Não cumprido. '}
                      </span>
                      <span className="text-muted-foreground">{req?.rotulo ?? key}:</span>{' '}
                      {req?.resultado?.porExtenso ?? ''}
                      {req?.resultado?.nota ? ` (${req.resultado.nota})` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {(ap?.coeficiente?.valor != null || ap?.fatorPrevidenciario?.valor != null) && (
              <p className="m-0 mt-2 text-xs text-muted-foreground">
                {[
                  ap?.coeficiente?.valor != null &&
                    `Coeficiente: ${num(ap.coeficiente.valor * (ap.coeficiente.valor <= 1 ? 100 : 1), 2)}%`,
                  ap?.fatorPrevidenciario?.valor != null &&
                    `Fator previdenciário: ${num(ap.fatorPrevidenciario.valor, 4)}${ap.fatorPrevidenciario.aplicar ? '' : ' (não aplicado)'}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            {b.alerta && <p className="m-0 mt-2 text-xs text-warning-soft-foreground">{b.alerta}</p>}
          </div>
        );
      })}
    </div>
  );
  return collapsed ? (
    <Disclosure title={`${title} (${items.length})`}>{list}</Disclosure>
  ) : (
    <section className="space-y-2">
      <h4 className="m-0 text-sm">{title}</h4>
      {list}
    </section>
  );
}

function RmiView({ blocks }: { blocks: RmiBlock[] }) {
  return (
    <Card title="Resultado: renda mensal inicial">
      <div className="space-y-4">
        {blocks.map((b, i) => (
          <section key={i} className="space-y-2">
            <div className="flex flex-wrap items-baseline gap-2">
              <h4 className="m-0 text-sm">
                {MARCOS_TEMPORAIS[b.marcoTemporal ?? ''] ?? b.marcoTemporal ?? 'Marco temporal'}
              </h4>
              {b.maiorRmi != null && (
                <span className="text-sm text-muted-foreground">
                  Maior RMI:{' '}
                  <strong className="font-medium text-foreground tabular-nums">{brl(b.maiorRmi)}</strong>
                </span>
              )}
              {b.conclusao && b.conclusao.completo === false && (
                <Badge tone="warning">Descartes interrompidos pelo limite</Badge>
              )}
            </div>
            {b.aviso && <p className="m-0 text-xs text-muted-foreground">{b.aviso}</p>}
            {b.beneficiosMaisVantajosos && b.beneficiosMaisVantajosos.length > 0 && (
              <TableSurface caption={`RMI — ${MARCOS_TEMPORAIS[b.marcoTemporal ?? ''] ?? ''}`} compact>
                <TableHeader>
                  <TableRow>
                    <TableHead>Benefício</TableHead>
                    <TableHead>PBC</TableHead>
                    <TableHead className="text-right">Média</TableHead>
                    <TableHead className="text-right">Salário de benefício</TableHead>
                    <TableHead className="text-right">Coeficiente</TableHead>
                    <TableHead className="text-right">RMI</TableHead>
                    <TableHead className="text-right">RMI reajustada</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {b.beneficiosMaisVantajosos.map((x, j) => (
                    <TableRow key={j}>
                      <TableCell>
                        {especieLabel(x.especie)}
                        <span className="block text-xs text-muted-foreground">{x.fundamento}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {ymBR(x.dadosRmi?.competenciaInicial)} a {ymBR(x.dadosRmi?.competenciaFinal)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{brl(x.dadosRmi?.media)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {brl(x.dadosRmi?.salarioBeneficio)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {x.dadosRmi?.coeficiente == null
                          ? '—'
                          : `${num(x.dadosRmi.coeficiente * (x.dadosRmi.coeficiente <= 1 ? 100 : 1), 2)}%`}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{brl(x.dadosRmi?.rmi)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {brl(x.dadosRmi?.rmiReajustada)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </TableSurface>
            )}
          </section>
        ))}
      </div>
    </Card>
  );
}
