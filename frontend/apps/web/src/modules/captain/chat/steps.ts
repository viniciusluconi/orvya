import type { ChatPart } from './api';

export type ToolPart = Extract<ChatPart, { type: 'tool' }>;

/** Etapa já feita: o texto no passado, o de várias seguidas e a unidade do contador ("· 3 buscas"). */
interface Done {
  one: string;
  many?: string;
  unit: [one: string, many: string];
}

const SEARCH: Done['unit'] = ['busca', 'buscas'];
const READ: Done['unit'] = ['leitura', 'leituras'];
const QUERY: Done['unit'] = ['consulta', 'consultas'];

/**
 * O que cada consulta do Assistente fez, na linguagem do escritório (22/12/2026, no formato das etapas do Jus IA). O
 * servidor manda o rótulo no gerúndio ("Lendo o processo"), que vale enquanto a consulta corre; sem nome aqui, `past`
 * passa esse rótulo para o passado.
 */
const DONE: Record<string, Done> = {
  buscar_processos: { one: 'Buscou processos', unit: SEARCH },
  panorama_processos: { one: 'Contou os processos', unit: QUERY },
  buscar_andamentos: { one: 'Buscou andamentos', unit: SEARCH },
  buscar_na_base: { one: 'Consultou a base de conhecimento', unit: QUERY },
  listar_calculos: { one: 'Consultou os cálculos', unit: QUERY },
  ver_processo: { one: 'Leu o processo', many: 'Leu processos', unit: READ },
  listar_documentos_dos_andamentos: { one: 'Listou os documentos do processo', unit: QUERY },
  ler_documento_do_andamento: { one: 'Leu o documento do processo', many: 'Leu documentos do processo', unit: READ },
  ler_arquivo: { one: 'Leu o arquivo', many: 'Leu arquivos', unit: READ },
  listar_prazos: { one: 'Consultou prazos e audiências', unit: QUERY },
  calcular_prazo: { one: 'Calculou o prazo', many: 'Calculou prazos', unit: ['cálculo', 'cálculos'] },
  buscar_contatos: { one: 'Buscou contatos', unit: SEARCH },
  ver_contato: { one: 'Leu a ficha do contato', many: 'Leu fichas de contatos', unit: READ },
  buscar_atividades: { one: 'Consultou a agenda', unit: QUERY },
  ver_atividade: { one: 'Leu a atividade', many: 'Leu atividades', unit: READ },
  buscar_documentos: { one: 'Buscou documentos', unit: SEARCH },
  ver_documento: { one: 'Leu o documento', many: 'Leu documentos', unit: READ },
  listar_publicacoes: { one: 'Consultou publicações', unit: QUERY },
  ver_publicacao: { one: 'Leu a publicação', many: 'Leu publicações', unit: READ },
  resumo_financeiro: { one: 'Consultou o financeiro', unit: QUERY },
  propor_atividade: { one: 'Preparou a atividade', many: 'Preparou atividades', unit: ['proposta', 'propostas'] },
  fazer_em_lote: { one: 'Preparou as alterações', unit: ['lote', 'lotes'] },
  gerar_documento: { one: 'Criou o documento', many: 'Criou documentos', unit: ['versão', 'versões'] },
  listar_modelos: { one: 'Consultou os modelos do escritório', unit: QUERY },
  ver_modelo: { one: 'Leu o modelo do escritório', many: 'Leu modelos do escritório', unit: READ },
  web_search: { one: 'Pesquisou em fontes oficiais', unit: SEARCH },
  web_fetch: { one: 'Leu a fonte oficial', many: 'Leu fontes oficiais', unit: READ },
  baixar_boletos: { one: 'Gerou o PDF dos boletos', unit: ['arquivo', 'arquivos'] },
  baixar_envelope: { one: 'Baixou o documento do ODSign', unit: ['arquivo', 'arquivos'] },
};

/** Passo interno da pesquisa em sites oficiais (o filtro dos resultados): não é uma consulta que interesse a quem lê. */
export const isInternal = (tool: ToolPart) => tool.name === 'code_execution';

const PAST: Record<string, string> = {
  Abrindo: 'Abriu',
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

const past = (label: string) => label.replace(/^\p{L}+/u, (verb) => PAST[verb] ?? verb) || 'Consultou o Orvya';

/** Resumos do servidor que só repetem o nome da etapa: não aparecem ao lado dela. */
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

export interface Step {
  /** Rótulo no passado ou, com a consulta em curso, no gerúndio do servidor. */
  label: string;
  state: 'done' | 'running' | 'unanswered';
  /** Ao lado do rótulo, em cinza: o contador das consultas seguidas ou o que a consulta encontrou. */
  note: string | null;
  /** O que cada consulta da etapa encontrou (na dica). */
  details: string[];
}

/** Consultas seguidas do mesmo tipo viram uma etapa só, com o contador; a que está em curso fica numa linha própria. */
export function toSteps(tools: ToolPart[], live: boolean): Step[] {
  const groups: { done: Done; tools: ToolPart[] }[] = [];
  const steps: Step[] = [];
  const flush = () => {
    for (const { done, tools: list } of groups) {
      const details = list.flatMap((t) => (t.summary && !PLAIN.has(t.summary) ? [t.summary] : []));
      steps.push({
        label: list.length > 1 ? (done.many ?? done.one) : done.one,
        state: 'done',
        note: list.length > 1 ? `${list.length} ${done.unit[1]}` : (details[0] ?? null),
        details,
      });
    }
    groups.length = 0;
  };
  for (const tool of tools) {
    if (isInternal(tool)) continue;
    if (tool.summary === null) {
      flush();
      steps.push({ label: tool.label, state: live ? 'running' : 'unanswered', note: null, details: [] });
      continue;
    }
    const done = DONE[tool.name] ?? { one: past(tool.label), unit: QUERY };
    const last = groups.at(-1);
    if (last && last.done.one === done.one) last.tools.push(tool);
    else groups.push({ done, tools: [tool] });
  }
  flush();
  return steps;
}
