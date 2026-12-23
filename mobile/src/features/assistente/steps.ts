import { cleanNotice, isTechnical } from './cleanText';
import type { ToolPart } from './types';

/** Etapa já feita: o texto no passado, o de várias seguidas e a unidade do contador ("· 3 buscas"). */
interface Done {
  one: string;
  many?: string;
  unit: string;
}

const SEARCH = 'buscas';
const READ = 'leituras';
const QUERY = 'consultas';

/**
 * O que cada consulta fez, na linguagem do escritório. O servidor manda o rótulo no gerúndio ("Lendo o processo"), que
 * vale enquanto ela corre; consulta que não está aqui tem o rótulo passado para o passado.
 */
const DONE: Record<string, Done> = {
  buscar_processos: { one: 'Buscou processos', unit: SEARCH },
  panorama_processos: { one: 'Contou os processos', unit: QUERY },
  buscar_andamentos: { one: 'Buscou andamentos', unit: SEARCH },
  buscar_na_base: { one: 'Consultou a base de conhecimento', unit: QUERY },
  listar_calculos: { one: 'Consultou os cálculos', unit: QUERY },
  ver_processo: { one: 'Leu o processo', many: 'Leu processos', unit: READ },
  listar_documentos_dos_andamentos: { one: 'Listou os documentos do processo', unit: QUERY },
  ler_documento_do_andamento: {
    one: 'Leu o documento do processo',
    many: 'Leu documentos do processo',
    unit: READ,
  },
  ler_arquivo: { one: 'Leu o arquivo', many: 'Leu arquivos', unit: READ },
  listar_prazos: { one: 'Consultou prazos e audiências', unit: QUERY },
  calcular_prazo: { one: 'Calculou o prazo', many: 'Calculou prazos', unit: 'cálculos' },
  buscar_contatos: { one: 'Buscou contatos', unit: SEARCH },
  ver_contato: { one: 'Leu a ficha do contato', many: 'Leu fichas de contatos', unit: READ },
  buscar_atividades: { one: 'Consultou a agenda', unit: QUERY },
  ver_atividade: { one: 'Leu a atividade', many: 'Leu atividades', unit: READ },
  buscar_documentos: { one: 'Buscou documentos', unit: SEARCH },
  ver_documento: { one: 'Leu o documento', many: 'Leu documentos', unit: READ },
  listar_publicacoes: { one: 'Consultou publicações', unit: QUERY },
  ver_publicacao: { one: 'Leu a publicação', many: 'Leu publicações', unit: READ },
  resumo_financeiro: { one: 'Consultou o financeiro', unit: QUERY },
  propor_atividade: { one: 'Preparou a atividade', many: 'Preparou atividades', unit: 'propostas' },
  gerar_documento: { one: 'Criou o documento', many: 'Criou documentos', unit: 'versões' },
  listar_modelos: { one: 'Consultou os modelos do escritório', unit: QUERY },
  ver_modelo: { one: 'Leu o modelo do escritório', many: 'Leu modelos do escritório', unit: READ },
  web_search: { one: 'Pesquisou em fontes oficiais', unit: SEARCH },
  web_fetch: { one: 'Leu a fonte oficial', many: 'Leu fontes oficiais', unit: READ },
  baixar_boletos: { one: 'Gerou o PDF dos boletos', unit: 'arquivos' },
  baixar_envelope: { one: 'Baixou o documento assinado', unit: 'arquivos' },
};

/** Passo interno da pesquisa em sites oficiais: não interessa a quem lê. */
export const isInternal = (tool: ToolPart) => tool.name === 'code_execution';

const PAST: Record<string, string> = {
  Abrindo: 'Abriu',
  Atualizando: 'Atualizou',
  Baixando: 'Baixou',
  Buscando: 'Buscou',
  Calculando: 'Calculou',
  Conferindo: 'Conferiu',
  Consultando: 'Consultou',
  Contando: 'Contou',
  Criando: 'Criou',
  Gerando: 'Gerou',
  Lendo: 'Leu',
  Listando: 'Listou',
  Montando: 'Montou',
  Pesquisando: 'Pesquisou',
  Preparando: 'Preparou',
  Redigindo: 'Redigiu',
  Salvando: 'Salvou',
  Sincronizando: 'Sincronizou',
  Vendo: 'Consultou',
  Verificando: 'Verificou',
};

const past = (label: string) =>
  label.replace(/^\p{L}+/u, (verb) => PAST[verb] ?? verb) || 'Consultou o Orvya';

/** Resumos do servidor que só repetem o nome da etapa. */
const PLAIN = new Set([
  'Consulta feita',
  'Cadastro, andamentos e atividades',
  'Arquivo pronto para baixar',
  'PDF pronto para baixar',
  'Proposta pronta para conferir',
  'Arquivo lido',
  'Página oficial lida',
  'Pesquisa feita em sites oficiais',
]);

const noteOf = ({ summary }: ToolPart) =>
  summary && !PLAIN.has(summary) && !isTechnical(summary) ? cleanNotice(summary) : null;

export interface Step {
  label: string;
  state: 'done' | 'running' | 'unanswered';
  /** Ao lado do nome: o contador das consultas seguidas ou o que a consulta encontrou. */
  note: string | null;
  /** O que cada consulta da etapa encontrou. */
  details: string[];
}

/** Consultas seguidas do mesmo tipo viram uma etapa só, com o contador; a que está em curso fica numa linha própria. */
export function toSteps(tools: ToolPart[], live: boolean): Step[] {
  const runs: { done: Done | null; tools: ToolPart[] }[] = [];
  for (const tool of tools) {
    if (isInternal(tool)) continue;
    const done =
      tool.summary === null ? null : (DONE[tool.name] ?? { one: past(cleanNotice(tool.label)), unit: QUERY });
    const last = runs.at(-1);
    if (done && last?.done?.one === done.one) last.tools.push(tool);
    else runs.push({ done, tools: [tool] });
  }
  return runs.map(({ done, tools: same }): Step => {
    if (!done)
      return {
        label: cleanNotice(same[0].label) || 'Consultando o Orvya',
        state: live ? 'running' : 'unanswered',
        note: null,
        details: [],
      };
    const details = same.map(noteOf).filter((note): note is string => !!note);
    const many = same.length > 1;
    return {
      label: many ? (done.many ?? done.one) : done.one,
      state: 'done',
      note: many ? `${same.length} ${done.unit}` : (details[0] ?? null),
      details,
    };
  });
}
