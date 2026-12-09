/**
 * Juízo dos processos num formato único, em todos os lugares: "3º Juizado Especial Cível de Cascavel/PR", "5ª Vara Cível
 * de Cascavel/PR", "Juizado Especial Cível de São Miguel do Iguaçu/PR", "1ª Vara Federal de Cascavel/PR".
 *
 * - Lê os nomes das buscas (Comunica/DJEN, JUS.BR e conectores dos tribunais), do cadastro e das importações:
 *   "Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel", "02ª VARA DO TRABALHO DE CASCAVEL",
 *   "Medianeira - Vara Cível, da Fazenda Pública, ...", "Foro de Marília - 3ª Vara Cível", "Juízo Substituto da 1ª VF de
 *   Umuarama", "Vara do Jec - Passo Fundo/RS", "Terceira Vara Cível da Comarca de Joinville" e as siglas da importação
 *   antiga ("3jfz — Cascavel", "Fp — Cascavel", "4vr — Cascavel").
 * - Órgão com várias competências fica com uma só, pela classe processual: execução de título, cobrança, monitória e
 *   procedimento comum → Cível; classe com "Fazenda Pública", execução fiscal → Fazenda Pública; ação penal, inquérito,
 *   termo circunstanciado → Criminal; e assim família, infância e juventude, execução penal. O procedimento do juizado
 *   escolhe o juizado. Sem classe, o nome fica com todas.
 * - Juízo Único (inclusive as secretarias e varas "do Juízo Único de X"), Vara Única e Vara Judicial ficam com o próprio
 *   nome, seja qual for a classe: "Juízo Único de Salto do Lontra/PR", "Vara Única de São Domingos/SC".
 * - Cidade pelo próprio nome ("de Cascavel", "Comarca de", "Foro de", "Cascavel - ..."); UF pelo nome, pelo número CNJ
 *   (segmento, tribunal e origem) ou pela sigla do tribunal. Sem cidade, sem "/UF".
 * - Câmaras, turmas, gabinetes e demais órgãos do tribunal ficam como vieram, com o ordinal corrigido. O que não for
 *   reconhecido com segurança também: só perde o "Juízo da" e o "Comarca de" e ganha o ordinal certo.
 * - Aplicar de novo não muda nada, e o resultado não muda com a caixa dos nomes do banco (`name_case`).
 *
 * Espelho: backend/app/Core/Shared/CourtNames.php, com os mesmos casos em court-names.test.ts e CourtNamesTest.php.
 */
export interface CourtNameContext {
  /** Classe processual (ação): decide a competência quando o órgão reúne várias. */
  actionType?: string | null;
  /** Número CNJ, com ou sem máscara: dá a UF pelo segmento, pelo tribunal e pela origem. */
  cnjNumber?: string | null;
  /** Sigla do tribunal (TJPR, TRT9, JFPR...), para a UF quando o número não a dá. */
  courtCode?: string | null;
  /** Instância do processo (FIRST, SECOND, SUPERIOR...): escolhe entre o juízo de origem e o órgão do tribunal. */
  instance?: string | null;
}

type Organ = 'V' | 'J';
type Competence =
  | 'CIVEL'
  | 'CRIMINAL'
  | 'FAZENDA'
  | 'FAMILIA'
  | 'INFANCIA'
  | 'EXEC_PENAL'
  | 'EXEC_FISCAL'
  | 'REGISTROS'
  | 'ACIDENTES'
  | 'FALENCIA'
  | 'JURI'
  | 'TRABALHO'
  | 'VIOLENCIA'
  | 'VULNERAVEIS'
  | 'CONSUMO'
  | 'COMERCIAL'
  | 'EMPRESARIAL'
  | 'AMBIENTAL'
  | 'PREVIDENCIARIA';
type Family =
  | 'CIVEL'
  | 'JEC'
  | 'FAZENDA'
  | 'JEFP'
  | 'CRIMINAL'
  | 'JECRIM'
  | 'EXEC_PENAL'
  | 'VIOLENCIA'
  | 'JURI'
  | 'FAMILIA'
  | 'INFANCIA'
  | 'REGISTROS'
  | 'ACIDENTES'
  | 'FALENCIA'
  | 'TRABALHO';
type Special = 'UNICA' | 'JUDICIAL' | 'UNICO';
type HeadKind = 'VARA' | 'JUIZADO' | 'VIOLENCIA' | 'UNICA' | 'JUDICIAL' | 'UNICO' | 'SECRETARIA' | 'GENERIC';
type Grade = 'FIRST' | 'SECOND' | null;

interface Unit {
  organ: Organ;
  competence: Competence | null;
  /** Texto da competência quando difere do padrão ("de Família, Órfãos e Sucessões") ou não é conhecida. */
  text?: string;
  federal?: boolean;
  special?: Special;
}
interface Head {
  kind: HeadKind;
  size: number;
  federal: boolean;
  grade: Grade;
  gender: 'ª' | 'º';
  city: boolean;
}
interface Place {
  city: string | null;
  prep: string;
  uf: string | null;
  label: string | null;
}
interface Analysis {
  text: string;
  grade: Grade;
  /** Competência única já no nome recebido (não escolhida pela classe). */
  single: boolean;
  /** Competência confirmada pela classe. */
  direct: boolean;
  /** Nome com várias competências (sem classe que escolha uma). */
  compound: boolean;
  city: boolean;
  legacy: boolean;
  recognized: boolean;
}

const UFS = [
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SP',
  'SE',
  'TO',
];
/** UF pelo código do tribunal (TR) da Justiça Estadual (J = 8) e da Eleitoral (J = 6): 01 AC ... 16 PR ... 27 TO. */
const STATE_CODES = [
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SE',
  'SP',
  'TO',
];
/** Regiões do Trabalho (J = 5) com um só estado; as regiões 8, 10, 11 e 14 têm dois e ficam sem UF. */
const LABOR_UF: Record<string, string> = {
  '01': 'RJ',
  '02': 'SP',
  '03': 'MG',
  '04': 'RS',
  '05': 'BA',
  '06': 'PE',
  '07': 'CE',
  '09': 'PR',
  '12': 'SC',
  '13': 'PB',
  '15': 'SP',
  '16': 'MA',
  '17': 'ES',
  '18': 'GO',
  '19': 'AL',
  '20': 'SE',
  '21': 'RN',
  '22': 'PI',
  '23': 'MT',
  '24': 'MS',
};
/** Seção da Justiça Federal (J = 4) pelos dois primeiros dígitos da origem (OOOO), como em publicCourts/courts.ts. */
const FEDERAL_UF: Record<string, string> = {
  '30': 'AC',
  '31': 'AP',
  '32': 'AM',
  '33': 'BA',
  '34': 'DF',
  '35': 'GO',
  '36': 'MT',
  '37': 'MA',
  '38': 'MG',
  '39': 'PA',
  '40': 'PI',
  '41': 'RO',
  '42': 'RR',
  '43': 'TO',
  '50': 'ES',
  '51': 'RJ',
  '60': 'MS',
  '61': 'SP',
  '62': 'MS',
  '63': 'SP',
  '70': 'PR',
  '71': 'RS',
  '72': 'SC',
  '80': 'AL',
  '81': 'CE',
  '82': 'PB',
  '83': 'PE',
  '84': 'RN',
  '85': 'SE',
};
/** Justiça Militar estadual (J = 9). */
const MILITARY_UF: Record<string, string> = { '13': 'MG', '21': 'RS', '26': 'SP' };
/** "Comarca da Capital", "Foro Central": a capital da UF, com a preposição do nome. */
const CAPITALS: Record<string, [string, string]> = {
  AC: ['de', 'Rio Branco'],
  AL: ['de', 'Maceió'],
  AP: ['de', 'Macapá'],
  AM: ['de', 'Manaus'],
  BA: ['de', 'Salvador'],
  CE: ['de', 'Fortaleza'],
  DF: ['de', 'Brasília'],
  ES: ['de', 'Vitória'],
  GO: ['de', 'Goiânia'],
  MA: ['de', 'São Luís'],
  MT: ['de', 'Cuiabá'],
  MS: ['de', 'Campo Grande'],
  MG: ['de', 'Belo Horizonte'],
  PA: ['de', 'Belém'],
  PB: ['de', 'João Pessoa'],
  PR: ['de', 'Curitiba'],
  PE: ['do', 'Recife'],
  PI: ['de', 'Teresina'],
  RJ: ['do', 'Rio de Janeiro'],
  RN: ['de', 'Natal'],
  RS: ['de', 'Porto Alegre'],
  RO: ['de', 'Porto Velho'],
  RR: ['de', 'Boa Vista'],
  SC: ['de', 'Florianópolis'],
  SP: ['de', 'São Paulo'],
  SE: ['de', 'Aracaju'],
  TO: ['de', 'Palmas'],
};
/** Cidades que pedem outra preposição quando o nome não traz nenhuma ("Rio de Janeiro - 6º Juizado"). */
const CITY_PREPS: Record<string, string> = { 'rio de janeiro': 'do', recife: 'do' };
/** Estados por extenso depois do órgão ("4ª Turma Recursal do Paraná"); Rio de Janeiro e São Paulo são também cidades. */
const STATE_NAMES: Record<string, string> = {
  acre: 'AC',
  alagoas: 'AL',
  amapa: 'AP',
  amazonas: 'AM',
  bahia: 'BA',
  ceara: 'CE',
  'distrito federal': 'DF',
  'espirito santo': 'ES',
  goias: 'GO',
  maranhao: 'MA',
  'mato grosso': 'MT',
  'mato grosso do sul': 'MS',
  'minas gerais': 'MG',
  para: 'PA',
  paraiba: 'PB',
  parana: 'PR',
  pernambuco: 'PE',
  piaui: 'PI',
  'rio grande do norte': 'RN',
  'rio grande do sul': 'RS',
  rondonia: 'RO',
  roraima: 'RR',
  'santa catarina': 'SC',
  sergipe: 'SE',
  tocantins: 'TO',
};
const PREPS = new Set(['de', 'da', 'do', 'dos', 'das']);
/** Palavras que ficam minúsculas no meio do nome, como na caixa dos nomes do banco. */
const PARTICLES = new Set([
  'a',
  'ao',
  'aos',
  'as',
  'com',
  'contra',
  'da',
  'das',
  'de',
  'do',
  'dos',
  'e',
  'em',
  'na',
  'nas',
  'no',
  'nos',
  'o',
  'os',
  'para',
  'pela',
  'pelas',
  'pelo',
  'pelos',
  'por',
  'sob',
  'sobre',
]);
const FEMININE = new Set([
  'vara',
  'camara',
  'turma',
  'secao',
  'vice-presidencia',
  'presidencia',
  'central',
  'coordenadoria',
  'secretaria',
  'unidade',
  'zona',
  'circunscricao',
  'subsecao',
  'regiao',
  'auditoria',
  'delegacia',
  'junta',
  'corregedoria',
  'diretoria',
]);
const MASCULINE = new Set([
  'juizado',
  'juizo',
  'nucleo',
  'grupo',
  'gabinete',
  'oficio',
  'cartorio',
  'cejusc',
  'centro',
  'posto',
  'foro',
  'forum',
  'distrito',
  'tribunal',
  'orgao',
  'conselho',
]);
/** Abreviações dos tribunais, uma palavra por vez ("1ª VF", "Vara do JEC", "Jui Esp Civ"). */
const SHORT: Record<string, string> = {
  vf: 'Vara Federal',
  jec: 'Juizado Especial Cível',
  jecc: 'Juizado Especial Cível e Criminal',
  jecrim: 'Juizado Especial Criminal',
  jefp: 'Juizado Especial da Fazenda Pública',
  jef: 'Juizado Especial Federal',
  vep: 'Vara de Execuções Penais',
  civ: 'Cível',
  crim: 'Criminal',
};
/** Palavras que não são de cidade: um trecho com alguma delas é órgão, competência ou complemento. */
const LEGAL = new RegExp(
  '^(?:varas?|juizad\\w*|juizos?|especia\\w*|civel|civeis|civil|criminal|criminais|crimes?|publicos?|familia|familiar|sucessoes|' +
    'orfaos|infancia|juventude|execuc\\w*|fisca\\w*|penal|penais|registros?|acidentes?|trabalho|trabalhista|falenc\\w*|' +
    'recuperac\\w*|judicia\\w*|comarca|foro|forum|turmas?|recursa\\w*|camaras?|secao|secoes|nucleo|justica|central|pericias?|' +
    'cejusc|setor|secretaria|gabinete|gab|desembargador\\w*|juiz|juiza|ministr\\w*|relator\\w*|substitut\\w*|grau|direito|privado|' +
    'comercia\\w*|consumo|relacoes|feitos|violencia|domestica|mulher|criancas|adolescentes|idosos|empresaria\\w*|ambienta\\w*|' +
    'previdenc\\w*|federa\\w*|estadua\\w*|municipa\\w*|tributari\\w*|cartas?|precatori\\w*|distribuic\\w*|distribuidor|' +
    'classificac\\w*|processos?|processamento|auxilio|acoes|movimentac\\w*|processua\\w*|requisic\\w*|pagamento|transito|detran|' +
    'cidadania|conflitos|soluc\\w*|conciliac\\w*|mediac\\w*|anexos?|adjunt\\w*|descentraliza\\w*|regional|regiao|metropolitana|' +
    'distrital|presidencia|vice-presidencia|corregedoria|extrajudicial|juri|tribunal|plenario|pleno|orgao|grupo|inqueritos?|' +
    'policia\\w*|garantias|custodia|audiencias?|unidade|jurisdiciona\\w*|plantao|unica|unico|fgts|inss|subsecao|circunscricao|' +
    'zona|eleitora\\w*|militar|auditoria|cartorio|oficio|contadoria|protocolo|atendimento|avancad\\w*|posto|instancia|turno|' +
    'sessao|coordenadoria|diretoria)$',
);

/** Órgãos de 1º grau com competências: o nome é reescrito pelo vocabulário abaixo. A ordem importa. */
const HEADS: [RegExp, HeadKind][] = [
  [/^juizado de violencia domestica e familiar contra a mulher(?= |$)/, 'VIOLENCIA'],
  [
    /^(?:vara dos? |unidade jurisdicional (?:unica )?do )?juizados? especia(?:l|is)(?: adjunto)?(?: federa(?:l|is))?(?: adjunto)?(?= |$)/,
    'JUIZADO',
  ],
  [/^vara unica(?= |$)/, 'UNICA'],
  [/^vara judicial(?= |$)/, 'JUDICIAL'],
  [/^vara(?: especializada| esp\.?)?(?: federal)?(?= |$)/, 'VARA'],
  [/^juizo unico(?= |$)/, 'UNICO'],
  [/^secretaria(?= d[aeo]s? (?:civel|crime|criminal|familia|infancia|fazenda)(?: |$))/, 'SECRETARIA'],
];
/** Demais órgãos: o nome fica como veio. [padrão, grau, aceita cidade] */
const GENERIC: [RegExp, Grade, boolean][] = [
  [/^turmas? recursa(?:l|is)(?= |$)/, 'SECOND', true],
  [/^(?:nucleo|central|centro judiciario|cejusc|posto avancado|unidade avancada)(?= |$)/, 'FIRST', true],
  [
    /^(?:camaras?|turmas?|secao|secoes|grupo|gabinete|vice-presidencia|presidencia|orgao especial|tribunal pleno|pleno|plenario|corregedoria)(?= |$)/,
    'SECOND',
    false,
  ],
  [
    /^(?:coordenadoria|secretaria|setor|diretoria|cartorio|distribuidor|contadoria|unidade)(?= |$)/,
    null,
    false,
  ],
];
const IGNORABLE =
  /^(?:anexos?|corregedoria do foro extrajudicial|do juizo unico|adjunto|especializada(?: em)?|esp\.?|dos feitos)(?= |$)/;

const COMPETENCE_TEXT: Record<Competence, string> = {
  CIVEL: 'Cível',
  CRIMINAL: 'Criminal',
  FAZENDA: 'da Fazenda Pública',
  FAMILIA: 'de Família e Sucessões',
  INFANCIA: 'da Infância e Juventude',
  EXEC_PENAL: 'de Execuções Penais',
  EXEC_FISCAL: 'de Execuções Fiscais',
  REGISTROS: 'de Registros Públicos',
  ACIDENTES: 'de Acidentes do Trabalho',
  FALENCIA: 'de Falências e Recuperação Judicial',
  JURI: 'do Tribunal do Júri',
  TRABALHO: 'do Trabalho',
  VIOLENCIA: '',
  VULNERAVEIS: 'de Crimes contra Crianças, Adolescentes e Idosos',
  CONSUMO: 'de Relações de Consumo',
  COMERCIAL: 'Comercial',
  EMPRESARIAL: 'Empresarial',
  AMBIENTAL: 'Ambiental',
  PREVIDENCIARIA: 'Previdenciária',
};
/** Competências que confirmam a classe (pontuação da escolha entre os campos do processo). */
const MATCHES: Record<Family, Competence[]> = {
  CIVEL: ['CIVEL'],
  JEC: ['CIVEL'],
  FAZENDA: ['FAZENDA', 'EXEC_FISCAL'],
  JEFP: ['FAZENDA'],
  CRIMINAL: ['CRIMINAL', 'JURI', 'EXEC_PENAL', 'VIOLENCIA', 'VULNERAVEIS'],
  JECRIM: ['CRIMINAL'],
  EXEC_PENAL: ['EXEC_PENAL', 'CRIMINAL'],
  VIOLENCIA: ['VIOLENCIA', 'CRIMINAL'],
  JURI: ['JURI', 'CRIMINAL'],
  FAMILIA: ['FAMILIA'],
  INFANCIA: ['INFANCIA'],
  REGISTROS: ['REGISTROS'],
  ACIDENTES: ['ACIDENTES'],
  FALENCIA: ['FALENCIA', 'EMPRESARIAL'],
  TRABALHO: ['TRABALHO'],
};
/**
 * Escolha entre as competências de um órgão misto: o primeiro nível com uma delas vence; duas no mesmo nível deixam o
 * nome com todas (2º Juizado de Violência Doméstica ... e Vara de Crimes contra Crianças ... numa ação penal).
 */
const TIERS: Record<Family, string[][]> = {
  CIVEL: [
    ['V:CIVEL'],
    ['J:CIVEL'],
    ['V:FAMILIA'],
    ['V:FAZENDA'],
    ['V:REGISTROS'],
    ['V:ACIDENTES'],
    ['V:FALENCIA'],
    ['V:EMPRESARIAL'],
    ['V:COMERCIAL'],
    ['V:CONSUMO'],
    ['J:FAZENDA'],
    ['V:INFANCIA'],
  ],
  JEC: [['J:CIVEL'], ['V:CIVEL'], ['J:FAZENDA']],
  FAZENDA: [['V:FAZENDA'], ['J:FAZENDA'], ['V:EXEC_FISCAL'], ['V:CIVEL'], ['J:CIVEL']],
  JEFP: [['J:FAZENDA'], ['V:FAZENDA'], ['J:CIVEL'], ['V:CIVEL']],
  CRIMINAL: [
    ['V:CRIMINAL'],
    ['J:CRIMINAL'],
    ['V:JURI'],
    ['V:EXEC_PENAL'],
    ['J:VIOLENCIA', 'V:VULNERAVEIS'],
    ['V:INFANCIA'],
  ],
  JECRIM: [['J:CRIMINAL'], ['V:CRIMINAL']],
  EXEC_PENAL: [['V:EXEC_PENAL'], ['V:CRIMINAL'], ['J:CRIMINAL']],
  VIOLENCIA: [['J:VIOLENCIA'], ['V:CRIMINAL'], ['J:CRIMINAL']],
  JURI: [['V:JURI'], ['V:CRIMINAL']],
  FAMILIA: [['V:FAMILIA'], ['V:CIVEL'], ['J:CIVEL'], ['V:INFANCIA']],
  INFANCIA: [['V:INFANCIA'], ['V:FAMILIA'], ['V:CRIMINAL'], ['V:CIVEL']],
  REGISTROS: [['V:REGISTROS'], ['V:CIVEL'], ['V:FAMILIA']],
  ACIDENTES: [['V:ACIDENTES'], ['V:CIVEL'], ['V:FAZENDA']],
  FALENCIA: [['V:FALENCIA'], ['V:EMPRESARIAL'], ['V:CIVEL']],
  TRABALHO: [['V:TRABALHO'], ['V:CIVEL']],
};
const CRIMINAL_FAMILIES = new Set<Family>(['CRIMINAL', 'JECRIM', 'EXEC_PENAL', 'VIOLENCIA', 'JURI']);
const JUIZADO_FAMILIES = new Set<Family>(['JEC', 'JEFP', 'JECRIM']);
/** Siglas da importação antiga ("3jfz — Cascavel"); vf, vat e o número sozinho dependem do segmento. */
const LEGACY: Record<string, Unit> = {
  fp: { organ: 'V', competence: 'FAZENDA' },
  vfp: { organ: 'V', competence: 'FAZENDA' },
  pfp: { organ: 'J', competence: 'FAZENDA' },
  jfz: { organ: 'J', competence: 'FAZENDA' },
  jefp: { organ: 'J', competence: 'FAZENDA' },
  jfp: { organ: 'J', competence: 'FAZENDA' },
  jec: { organ: 'J', competence: 'CIVEL' },
  je: { organ: 'J', competence: 'CIVEL' },
  jc: { organ: 'J', competence: 'CIVEL' },
  jecrim: { organ: 'J', competence: 'CRIMINAL' },
  jcr: { organ: 'J', competence: 'CRIMINAL' },
  jcrim: { organ: 'J', competence: 'CRIMINAL' },
  vc: { organ: 'V', competence: 'CIVEL' },
  vciv: { organ: 'V', competence: 'CIVEL' },
  vr: { organ: 'V', competence: 'CRIMINAL' },
  vcr: { organ: 'V', competence: 'CRIMINAL' },
  vcrim: { organ: 'V', competence: 'CRIMINAL' },
  vdf: { organ: 'J', competence: 'VIOLENCIA' },
  vd: { organ: 'J', competence: 'VIOLENCIA' },
  jvd: { organ: 'J', competence: 'VIOLENCIA' },
  fa: { organ: 'V', competence: 'FAMILIA' },
  vfs: { organ: 'V', competence: 'FAMILIA' },
  fs: { organ: 'V', competence: 'FAMILIA' },
  vfam: { organ: 'V', competence: 'FAMILIA' },
  cij: { organ: 'V', competence: 'INFANCIA' },
  vij: { organ: 'V', competence: 'INFANCIA' },
  vep: { organ: 'V', competence: 'EXEC_PENAL' },
  vrp: { organ: 'V', competence: 'REGISTROS' },
  vef: { organ: 'V', competence: 'EXEC_FISCAL' },
  vtr: { organ: 'V', competence: 'TRABALHO' },
  vt: { organ: 'V', competence: 'TRABALHO' },
};

/** Sem caixa e sem acentos; o "º" e o "ª" ficam. */
const key = (value: string): string => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const join = (tokens: readonly string[]): string => tokens.join(' ').replace(/ , /g, ', ');
const isUf = (value: string): boolean => /^[A-Za-z]{2}$/.test(value) && UFS.includes(value.toUpperCase());
/** Palavras do juízo sem caixa, acentos, pontuação e sinal do ordinal (como `dedupeCourtParts` em matters.ts). */
const courtWords = (value: string): Set<string> =>
  new Set(
    key(value)
      .replace(/[º°ª]/g, '')
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );

/** UF do processo: pelo número CNJ (segmento, tribunal e origem) e, sem ele, pela sigla do tribunal. */
export function courtUf(context: CourtNameContext): string | null {
  const digits = (context.cnjNumber ?? '').replace(/\D/g, '');
  if (digits.length === 20) {
    const segment = digits[13];
    const tr = digits.slice(14, 16);
    const found =
      segment === '8' || segment === '6'
        ? STATE_CODES[Number(tr) - 1]
        : segment === '5'
          ? LABOR_UF[tr]
          : segment === '4'
            ? FEDERAL_UF[digits.slice(16, 18)]
            : segment === '9'
              ? MILITARY_UF[tr]
              : undefined;
    if (found) return found;
  }
  const code = (context.courtCode ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code === 'TJDFT') return 'DF';
  const labor = /^TRT(\d{1,2})$/.exec(code);
  if (labor) return LABOR_UF[labor[1].padStart(2, '0')] ?? null;
  const state = /^(?:TJM?|JF|TRE)([A-Z]{2})$/.exec(code);
  return state && UFS.includes(state[1]) ? state[1] : null;
}

function courtSegment(context: CourtNameContext): 'STATE' | 'LABOR' | 'FEDERAL' | null {
  const digits = (context.cnjNumber ?? '').replace(/\D/g, '');
  const segment = digits.length === 20 ? digits[13] : '';
  if (segment === '8') return 'STATE';
  if (segment === '5') return 'LABOR';
  if (segment === '4') return 'FEDERAL';
  const code = (context.courtCode ?? '').toUpperCase();
  return /^TRT/.test(code)
    ? 'LABOR'
    : /^(?:TRF|JF)/.test(code)
      ? 'FEDERAL'
      : /^TJ/.test(code)
        ? 'STATE'
        : null;
}

/** Família da classe processual, para escolher a competência do órgão misto. */
function classFamily(actionType: string | null | undefined): Family | null {
  const k = key(actionType ?? '')
    .replace(/\(\d+\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!k) return null;
  if (/juizado especial da fazenda/.test(k)) return 'JEFP';
  if (/juizado especial criminal|termo circunstanciado|transacao penal/.test(k)) return 'JECRIM';
  if (/maria da penha|violencia domestica|medidas? protetivas?/.test(k)) return 'VIOLENCIA';
  if (/(?:^| )juri(?: |$)/.test(k)) return 'JURI';
  if (
    /execucao (?:da |de )?pena|execucao penal|medidas? alternativas?|livramento condicional|unificacao de penas|progressao de regime/.test(
      k,
    )
  )
    return 'EXEC_PENAL';
  if (
    /ato infracional|infancia|juventude|adocao|destituicao do poder familiar|medidas? de protecao|entrega voluntaria|acolhimento institucional|infracao administrativa/.test(
      k,
    )
  )
    return 'INFANCIA';
  if (
    /(?:^| )(?:penal|criminal|crime|crimes|inquerito|habeas corpus|liberdade provisoria|prisao|flagrante|queixa|calunia|injuria|difamacao|antitoxicos|entorpecentes|drogas|restituicao de coisas apreendidas|insanidade|sursis|recurso em sentido estrito|revisao criminal|nao persecucao)(?: |$)/.test(
      k,
    )
  )
    return 'CRIMINAL';
  if (
    /fazenda publica|execucao fiscal|executivo fiscal|desapropria|improbidade|acao popular|precatorio|requisicao de pequeno valor|tributari|acao civil publica|mandado de seguranca/.test(
      k,
    )
  )
    return 'FAZENDA';
  if (
    /trabalhista|agravo de peticao|homologacao da transacao extrajudicial|acao de cumprimento(?: |$)/.test(k)
  )
    return 'TRABALHO';
  if (/juizado especial|recurso inominado/.test(k)) return 'JEC';
  if (/acidente de trabalho|acidentari/.test(k)) return 'ACIDENTES';
  if (/falencia|recuperacao judicial|recuperacao extrajudicial|insolvencia/.test(k)) return 'FALENCIA';
  if (
    /registro civil|registros? publicos?|retificacao de registro|retificacao ou suprimento|restauracao de registro|(?:^| )duvida(?: |$)/.test(
      k,
    )
  )
    return 'REGISTROS';
  if (
    /alimentos|divorcio|separacao|uniao estavel|guarda|paternidade|maternidade|inventario|arrolamento|partilha|alvara judicial|interdicao|curatela|tutela(?! antecipada| cautelar| de urgencia| provisoria| de evidencia)|visitas|familia|sucess|testamento|heranca|casamento|alienacao parental|(?:^| )ausencia(?: |$)/.test(
      k,
    )
  )
    return 'FAMILIA';
  return 'CIVEL';
}

/** "Primeira Letra" para cidades e órgãos escritos todos em maiúsculas; caixa mista fica como veio. */
function titleCase(value: string): string {
  if (value !== value.toUpperCase() && value !== value.toLowerCase()) return value;
  let first = true;
  return value.toLowerCase().replace(/([^\s'’-]+)([\s'’-]*)/g, (_, word: string, gap: string) => {
    const upper = word.toUpperCase();
    const keep =
      !first && PARTICLES.has(key(word))
        ? word
        : [
              'CEJUSC',
              'FGTS',
              'INSS',
              'DETRAN',
              'II',
              'III',
              'IV',
              'VI',
              'VII',
              'VIII',
              'IX',
              'XI',
              'XII',
            ].includes(upper)
          ? upper
          : upper.charAt(0) + word.slice(1);
    first = false;
    return keep + gap;
  });
}

/** Trecho de cidade: até sete palavras, só letras, sem palavra de órgão ou de competência. */
function isCityLike(tokens: readonly string[]): boolean {
  const k = key(join(tokens)).replace(/\/[a-z]{2}$/, '');
  if (!k || tokens.length > 7 || !/^[a-z][a-z'’ -]*$/.test(k)) return false;
  if (/fazenda publica|regiao metropolitana|distrito federal/.test(k)) return false;
  return !k.split(' ').some((word) => LEGAL.test(word));
}

/** Espaços, pontuação, "Juízo da", "Comarca de", ordinais e abreviações; vírgulas viram palavras soltas. */
function tokenize(value: string): string[] {
  let text = value.normalize('NFC').replace(/\s+/g, ' ').trim();
  text = text.replace(/^[\s,;:.\-–—]+/, '').replace(/[\s,;:\-–—]+$/, '');
  text = text.replace(/(\d)\s*°/g, '$1º').replace(/(^|\s)0+(\d+\s*[ºª])/g, '$1$2');
  text = text.replace(
    /^ju[ií]zo\s+(?:(?:de\s+direito|substitut[oa]|federal|titular|estadual)\s+)?d[aeo]s?\s+/iu,
    '',
  );
  text = text.replace(/^(?:secretaria|cart[óo]rio)\s+d[aeo]s?\s+(?=\d|vara\s|juizado\s)/iu, '');
  text = text.replace(/\s+da\s+comarca\s+(d[aeo]s?)\s+/giu, ' $1 ');
  text = text.replace(/\s*,\s*/g, ' , ');
  const tokens: string[] = [];
  const raw = text.split(' ').filter(Boolean);
  for (let i = 0; i < raw.length; i++) {
    const k = key(raw[i]);
    const next = key(raw[i + 1] ?? '');
    const after = key(raw[i + 2] ?? '');
    if (k === 'jui' && /^esp\.?$/.test(next)) {
      tokens.push('Juizado', 'Especial');
      i++;
    } else if (k === 'v' && next === 'dos' && after === 'feitos') {
      tokens.push('Vara');
    } else if (k === 'rel' && next === 'de' && after === 'cons') {
      tokens.push('Relações', 'de', 'Consumo');
      i += 2;
    } else if (SHORT[k]) {
      tokens.push(...SHORT[k].split(' '));
    } else {
      tokens.push(raw[i]);
    }
  }
  // Gênero do ordinal pelo órgão: "1º Vice-Presidência" → "1ª", "1ª Juizado" → "1º".
  return tokens.map((token, i) => {
    const m = /^(\d{1,3})[ºª]$/.exec(token);
    if (!m) return token;
    const next = key(tokens[i + 1] ?? '').replace(/[^a-z-]/g, '');
    return FEMININE.has(next) ? `${m[1]}ª` : MASCULINE.has(next) ? `${m[1]}º` : token;
  });
}

/** Ordinal em algarismos ("1ª", "01ª", "2", "1o") ou por extenso ("Primeira", "Décima Segunda"): [valor, palavras]. */
function ordinal(tokens: readonly string[], at: number): [number, number] | null {
  const token = tokens[at] ?? '';
  const m = /^(\d{1,3})(?:[ºª°]|[oa]|\.)?$/i.exec(token);
  if (m) {
    const n = Number(m[1]);
    if (n <= 0) return null;
    return /^[ºª°]$/.test(tokens[at + 1] ?? '') ? [n, 2] : [n, 1];
  }
  const units = ['primeir', 'segund', 'terceir', 'quart', 'quint', 'sext', 'setim', 'oitav', 'non'];
  const tens = ['decim', 'vigesim', 'trigesim', 'quadragesim', 'quinquagesim'];
  let value = 0;
  let read = 0;
  const ten = /^([a-z]+)[ao]$/.exec(key(token));
  if (ten && tens.includes(ten[1])) {
    value = (tens.indexOf(ten[1]) + 1) * 10;
    read = 1;
  }
  const unit = /^([a-z]+)[ao]$/.exec(key(tokens[at + read] ?? ''));
  if (unit && units.includes(unit[1])) {
    value += units.indexOf(unit[1]) + 1;
    read++;
  }
  return read ? [value, read] : null;
}

function headAt(keys: readonly string[], at: number): Head | null {
  const text = keys.slice(at).join(' ');
  for (const [pattern, kind] of HEADS) {
    const m = pattern.exec(text);
    if (m) {
      const feminine = kind === 'VARA' || kind === 'UNICA' || kind === 'JUDICIAL';
      return {
        kind,
        size: m[0].split(' ').length,
        federal: /federa/.test(m[0]),
        grade: 'FIRST',
        gender: feminine ? 'ª' : 'º',
        city: true,
      };
    }
  }
  for (const [pattern, grade, city] of GENERIC) {
    const m = pattern.exec(text);
    if (m) {
      const word = (keys[at] ?? '').replace(/[^a-z-]/g, '');
      return {
        kind: 'GENERIC',
        size: m[0].split(' ').length,
        federal: false,
        grade,
        gender: FEMININE.has(word) ? 'ª' : 'º',
        city,
      };
    }
  }
  return null;
}

/** Cidade (ou só a UF) depois de "de", "da", "do": "Cascavel", "São Miguel do Iguaçu/PR", "DF", "Paraná". */
function placeOf(tokens: readonly string[], prep: string): Place | null {
  const text = join(tokens);
  if (isUf(text)) return { city: null, prep, uf: text.toUpperCase(), label: text.toUpperCase() };
  const state = STATE_NAMES[key(text)];
  if (state) return { city: null, prep, uf: state, label: text };
  if (!isCityLike(tokens)) return null;
  const m = /^(.*\S)\/([A-Za-z]{2})$/.exec(text);
  return { city: m ? m[1] : text, prep, uf: m && isUf(m[2]) ? m[2].toUpperCase() : null, label: null };
}

function competenceAt(rest: string): [Competence, string | undefined, number] | null {
  const prep = '(?:d[aeo]s? )?';
  const end = '(?= |$)';
  let m: RegExpExecArray | null;
  if ((m = new RegExp(`^${prep}familia( , orfaos)?(?: (?:,|e) ${prep}(sucessoes))?${end}`).exec(rest)))
    return ['FAMILIA', `de Família${m[1] ? ', Órfãos' : ''}${m[2] ? ' e Sucessões' : ''}`, m[0].length];
  if ((m = new RegExp(`^${prep}orfaos (?:,|e) ${prep}sucessoes${end}`).exec(rest)))
    return ['FAMILIA', 'de Órfãos e Sucessões', m[0].length];
  if ((m = new RegExp(`^${prep}sucessoes${end}`).exec(rest))) return ['FAMILIA', 'de Sucessões', m[0].length];
  if ((m = new RegExp(`^${prep}infancia (?:,|e) ${prep}juventude${end}`).exec(rest)))
    return ['INFANCIA', undefined, m[0].length];
  if ((m = new RegExp(`^${prep}crimes contra criancas , adolescentes e idosos${end}`).exec(rest)))
    return ['VULNERAVEIS', undefined, m[0].length];
  if ((m = new RegExp(`^${prep}execuc(?:ao|oes) pena(?:l|is)${end}`).exec(rest)))
    return ['EXEC_PENAL', undefined, m[0].length];
  if (
    (m = new RegExp(
      `^${prep}execuc(?:ao|oes) fisca(?:l|is)(?: (estadua|municipa|federa)(?:l|is))?${end}`,
    ).exec(rest))
  ) {
    const scope =
      m[1] === 'estadua'
        ? ' Estaduais'
        : m[1] === 'municipa'
          ? ' Municipais'
          : m[1] === 'federa'
            ? ' Federais'
            : '';
    return ['EXEC_FISCAL', scope ? `de Execuções Fiscais${scope}` : undefined, m[0].length];
  }
  if ((m = new RegExp(`^${prep}fazenda publica(?: (estadual|municipal))?${end}`).exec(rest)))
    return [
      'FAZENDA',
      m[1] ? `da Fazenda Pública ${m[1] === 'estadual' ? 'Estadual' : 'Municipal'}` : undefined,
      m[0].length,
    ];
  if ((m = new RegExp(`^${prep}registros? publicos${end}`).exec(rest)))
    return ['REGISTROS', undefined, m[0].length];
  if ((m = new RegExp(`^${prep}acidentes? d[eo] trabalho${end}`).exec(rest)))
    return ['ACIDENTES', undefined, m[0].length];
  if (
    (m = new RegExp(
      `^${prep}(?:falencias?(?: e recuperac(?:ao|oes) judicia(?:l|is))?|recuperac(?:ao|oes) judicia(?:l|is)(?: e falencias?)?)${end}`,
    ).exec(rest))
  )
    return ['FALENCIA', undefined, m[0].length];
  if ((m = new RegExp(`^${prep}(?:tribunal d[eo] )?juri${end}`).exec(rest)))
    return ['JURI', undefined, m[0].length];
  if ((m = new RegExp(`^${prep}relac(?:ao|oes) de consumo${end}`).exec(rest)))
    return ['CONSUMO', undefined, m[0].length];
  if ((m = new RegExp(`^previdenciari[ao]s?${end}`).exec(rest)))
    return ['PREVIDENCIARIA', undefined, m[0].length];
  if ((m = new RegExp(`^${prep}(?:civel|civeis)${end}`).exec(rest))) return ['CIVEL', undefined, m[0].length];
  if ((m = new RegExp(`^${prep}(?:criminal|criminais|crime)${end}`).exec(rest)))
    return ['CRIMINAL', undefined, m[0].length];
  if ((m = new RegExp(`^${prep}comercia(?:l|is)${end}`).exec(rest)))
    return ['COMERCIAL', undefined, m[0].length];
  if ((m = new RegExp(`^${prep}empresaria(?:l|is)${end}`).exec(rest)))
    return ['EMPRESARIAL', undefined, m[0].length];
  if ((m = new RegExp(`^${prep}ambienta(?:l|is)${end}`).exec(rest)))
    return ['AMBIENTAL', undefined, m[0].length];
  if ((m = new RegExp(`^${prep}trabalho${end}`).exec(rest))) return ['TRABALHO', undefined, m[0].length];
  return null;
}

/** Vara, juizado e competências do nome, na ordem em que aparecem; `null` se sobrar palavra desconhecida. */
function parseUnits(head: Head, body: string): Unit[] | null {
  const units: Unit[] = [];
  let organ: Organ = head.kind === 'JUIZADO' || head.kind === 'VIOLENCIA' ? 'J' : 'V';
  let federal = head.federal;
  const special: Special | undefined =
    head.kind === 'UNICA' || head.kind === 'JUDICIAL' || head.kind === 'UNICO' ? head.kind : undefined;
  let pending = head.kind !== 'VIOLENCIA';
  if (head.kind === 'VIOLENCIA') units.push({ organ: 'J', competence: 'VIOLENCIA' });
  // "Juízo Único" e o que é "do Juízo Único" (secretaria ou vara dele) ficam como Juízo Único.
  let unico = head.kind === 'UNICO';
  let rest = body;
  while (rest) {
    rest = rest.replace(/^(?:,|e)(?: |$)/, '');
    if (!rest) break;
    const next = headAt(rest.split(' '), 0);
    if (next && next.kind !== 'GENERIC' && next.kind !== 'SECRETARIA' && next.kind !== 'UNICO') {
      if (pending) units.push({ organ, competence: null, federal, special });
      organ = next.kind === 'JUIZADO' || next.kind === 'VIOLENCIA' ? 'J' : 'V';
      federal = next.federal;
      pending = next.kind !== 'VIOLENCIA';
      if (next.kind === 'VIOLENCIA') units.push({ organ: 'J', competence: 'VIOLENCIA' });
      rest = rest.split(' ').slice(next.size).join(' ');
      continue;
    }
    const ignored = IGNORABLE.exec(rest);
    if (ignored) {
      unico ||= ignored[0] === 'do juizo unico';
      rest = rest.slice(ignored[0].length).trimStart();
      continue;
    }
    const found = competenceAt(rest);
    if (!found) return null;
    units.push({
      organ,
      competence: found[0],
      ...(found[1] ? { text: found[1] } : {}),
      ...(federal ? { federal } : {}),
    });
    pending = false;
    rest = rest.slice(found[2]).trimStart();
  }
  if (unico) return [{ organ: 'V', competence: null, special: 'UNICO' }];
  if (pending)
    units.push({ organ, competence: null, ...(federal ? { federal } : {}), ...(special ? { special } : {}) });
  return units;
}

const unitId = (unit: Unit): string => `${unit.organ}:${unit.competence ?? ''}`;
const matches = (family: Family | null, unit: Unit): boolean =>
  !!family && !!unit.competence && MATCHES[family].includes(unit.competence);

function bareCompetence(organ: Organ, family: Family): Competence {
  if (CRIMINAL_FAMILIES.has(family)) return 'CRIMINAL';
  if (organ === 'J' && (family === 'FAZENDA' || family === 'JEFP')) return 'FAZENDA';
  if (organ === 'V' && family === 'TRABALHO') return 'TRABALHO';
  return 'CIVEL';
}

/** Uma competência pela classe; `units` com mais de uma = o nome fica com todas. */
function resolve(
  kind: HeadKind,
  units: Unit[],
  family: Family | null,
): { units: Unit[]; single: boolean; direct: boolean } | null {
  const options =
    kind === 'SECRETARIA'
      ? units.flatMap((unit) =>
          unit.competence === 'CIVEL' || unit.competence === 'CRIMINAL' || unit.competence === 'FAZENDA'
            ? [
                { ...unit, organ: 'V' as Organ },
                { ...unit, organ: 'J' as Organ },
              ]
            : [unit],
        )
      : units;
  if (options.length === 1) {
    const unit = options[0];
    // Juízo Único, Vara Única e Vara Judicial respondem por todas as competências: ficam com o nome, seja qual for a classe.
    if (unit.special) return { units: [unit], single: true, direct: !!family };
    if (unit.competence || unit.federal || unit.text || !family)
      return { units: [unit], single: true, direct: matches(family, unit) };
    return {
      units: [{ ...unit, competence: bareCompetence(unit.organ, family) }],
      single: false,
      direct: true,
    };
  }
  if (!family) return kind === 'SECRETARIA' ? null : { units, single: false, direct: false };
  for (const tier of TIERS[family]) {
    const found = options.filter((unit) => tier.includes(unitId(unit)));
    if (found.length === 1) return { units: [found[0]], single: false, direct: matches(family, found[0]) };
    if (found.length > 1) return { units, single: false, direct: true };
  }
  const chosen =
    (JUIZADO_FAMILIES.has(family) ? options.find((unit) => unit.organ === 'J') : undefined) ?? options[0];
  return {
    units: [chosen.competence ? chosen : { ...chosen, competence: bareCompetence(chosen.organ, family) }],
    single: false,
    direct: false,
  };
}

function competenceText(unit: Unit): string {
  if (unit.text) return unit.text;
  if (!unit.competence) return '';
  return unit.competence === 'PREVIDENCIARIA' && unit.organ === 'J'
    ? 'Previdenciário'
    : COMPETENCE_TEXT[unit.competence];
}

function unitText(unit: Unit): string {
  if (unit.special === 'UNICA') return 'Vara Única';
  if (unit.special === 'JUDICIAL') return 'Vara Judicial';
  if (unit.special === 'UNICO') return 'Juízo Único';
  if (unit.competence === 'VIOLENCIA') return 'Juizado de Violência Doméstica e Familiar contra a Mulher';
  const competence = competenceText(unit);
  return `${unit.organ === 'V' ? 'Vara' : 'Juizado Especial'}${unit.federal ? ' Federal' : ''}${competence ? ` ${competence}` : ''}`;
}

/** Nome com todas as competências: "Juizado Especial Cível, Criminal e da Fazenda Pública". */
function compoundText(units: readonly Unit[]): string {
  const pieces = units.map((unit, i) => {
    const prev = units[i - 1];
    const same =
      prev &&
      prev.organ === unit.organ &&
      !!prev.federal === !!unit.federal &&
      !prev.special &&
      !unit.special &&
      prev.competence !== 'VIOLENCIA' &&
      unit.competence !== 'VIOLENCIA' &&
      unit.competence;
    return same ? competenceText(unit) : unitText(unit);
  });
  return pieces.length > 1 ? `${pieces.slice(0, -1).join(', ')} e ${pieces[pieces.length - 1]}` : pieces[0];
}

/** " de Cascavel/PR", " do Rio de Janeiro/RJ"; a capital no lugar de "Capital". */
function placeText(city: string, prep: string, uf: string | null): string {
  let name = titleCase(city);
  let preposition = prep;
  if (/^capital(?: |$)/.test(key(name)) && uf && CAPITALS[uf]) [preposition, name] = CAPITALS[uf];
  return ` ${preposition} ${name}${uf ? `/${uf}` : ''}`;
}

function legacy(
  tokens: readonly string[],
  family: Family | null,
  context: CourtNameContext,
): Analysis | null {
  if (tokens.length < 3 || tokens[1] !== '—') return null;
  const m = /^(\d{0,3})([A-Za-z]{0,6})$/.exec(tokens[0]);
  if (!m || (!m[1] && !m[2])) return null;
  const cityTokens = tokens.slice(2);
  if (!isCityLike(cityTokens)) return null;
  const number = m[1] ? Number(m[1]) : null;
  const code = m[2].toLowerCase();
  const segment = courtSegment(context);
  if (code === 'cdc')
    return {
      text: `${number ? `${number}ª ` : ''}Câmara de Direito Civil`,
      grade: 'SECOND',
      single: true,
      direct: false,
      compound: false,
      city: false,
      legacy: true,
      recognized: true,
    };
  let unit: Unit | null;
  if (!code)
    unit =
      segment === 'FEDERAL'
        ? { organ: 'V', competence: null, federal: true }
        : segment === 'LABOR'
          ? { organ: 'V', competence: 'TRABALHO' }
          : family
            ? { organ: 'J', competence: bareCompetence('J', family) }
            : null;
  else if (code === 'vf')
    unit = segment === 'FEDERAL' ? { organ: 'V', competence: null, federal: true } : null;
  else if (code === 'vat') unit = { organ: 'V', competence: segment === 'LABOR' ? 'TRABALHO' : 'ACIDENTES' };
  else unit = LEGACY[code] ?? null;
  if (!unit) return null;
  const text = join(cityTokens);
  const slash = /^(.*\S)\/([A-Za-z]{2})$/.exec(text);
  const uf = slash && isUf(slash[2]) ? slash[2].toUpperCase() : courtUf(context);
  const ord = number ? `${number}${unit.organ === 'V' ? 'ª' : 'º'} ` : '';
  const city = slash ? slash[1] : text;
  return {
    text: `${ord}${unitText(unit)}${placeText(city, CITY_PREPS[key(city)] ?? 'de', uf)}`,
    grade: 'FIRST',
    single: !!code,
    direct: matches(family, unit),
    compound: false,
    city: true,
    legacy: true,
    recognized: true,
  };
}

function structured(
  tokens: readonly string[],
  family: Family | null,
  context: CourtNameContext,
): Analysis | null {
  const parts: string[][] = [[]];
  for (const token of tokens) {
    if (/^[-–—/]$/.test(token)) parts.push([]);
    else parts[parts.length - 1].push(token);
  }
  let organ: string[] | null = null;
  let city: Place | null = null;
  let uf: string | null = null;
  let ufLabel: string | null = null;
  let forum: string | null = null;
  for (const part of parts) {
    if (!part.length) continue;
    const text = join(part);
    const k = key(text);
    const keys = part.map(key);
    if (isUf(text) || STATE_NAMES[k]) {
      uf = isUf(text) ? text.toUpperCase() : STATE_NAMES[k];
      ufLabel = isUf(text) ? text.toUpperCase() : text;
      continue;
    }
    // Sigla do tribunal ou nome do sistema ("TJPR", "PROJUDI", "eproc").
    if (
      /^(?:tj[a-z]{2}|tjdft|trf\d|trt\d{1,2}|tre[a-z]{2}|stj|stf|tst|tse|stm|jf[a-z]{2}|projudi|eproc|pje|e-?saj|saj|themis|tucujuris)$/.test(
        k,
      )
    )
      continue;
    if (
      /^secao (?:civel|criminal|infracional)$/.test(k) ||
      /^anexos?(?: |$)/.test(k) ||
      /^gab(?:inete)?\.? ?\d+$/.test(k) ||
      /^processamento(?: |$)/.test(k) ||
      /^(?:cap|sdcr)$/.test(k) ||
      /^[bcdfghjklmnpqrstvwxz]{3,6}$/.test(k) ||
      (/\d/.test(k) &&
        /(?:^| )(?:andar|sala|rua|avenida|av\.?|praca|pateo|patio|bloco|edificio|predio|cep|km)(?: |$)/.test(
          k,
        )) ||
      / , \d/.test(k)
    )
      continue;
    if (keys[0] === 'foro' || keys[0] === 'forum') {
      // "Foro Central Cível" é a capital; "Foro Central de Joinville", a cidade.
      const central = keys[1] === 'central' ? keys.findIndex((word, i) => i > 1 && PREPS.has(word)) : -1;
      if (keys[1] === 'central' && central < 0) {
        city ??= { city: 'Capital', prep: 'de', uf: null, label: 'capital' };
        continue;
      }
      if (central > 0) {
        const place = placeOf(part.slice(central + 1), keys[central]);
        if (!place?.city) return null;
        city ??= place;
        continue;
      }
      if (keys[1] === 'regional' && /^(?:[ivxl]+|\d+)$/.test(keys[2] ?? '') && part.length === 3) {
        city ??= { city: 'Capital', prep: 'de', uf: null, label: 'capital' };
        forum = text;
        continue;
      }
      const at = keys[1] === 'distrital' || keys[1] === 'regional' ? 2 : 1;
      const place = PREPS.has(keys[at] ?? '') ? placeOf(part.slice(at + 1), keys[at]) : null;
      if (place?.city) {
        city ??= place;
        continue;
      }
      return null;
    }
    if (forum && !forum.includes(' - ') && isCityLike(part)) {
      forum = `${forum} - ${text}`;
      continue;
    }
    if (keys[0] === 'comarca' && PREPS.has(keys[1] ?? '')) {
      const place = placeOf(part.slice(2), keys[1]);
      if (!place?.city) return null;
      city ??= place;
      continue;
    }
    if (isCityLike(part)) {
      const place = placeOf(part, CITY_PREPS[k.replace(/\/[a-z]{2}$/, '')] ?? 'de');
      if (place?.city) {
        city ??= place;
        continue;
      }
    }
    if (organ) return null;
    organ = part;
  }
  if (!organ) return null;

  const keys = organ.map(key);
  let head: Head | null = null;
  let number: number | null = null;
  let at = 0;
  let prefixEnd = 0;
  for (let i = 0; i < organ.length && !head; i++) {
    const ord = ordinal(organ, i);
    head = headAt(keys, ord ? i + ord[1] : i);
    if (head) {
      number = ord ? ord[0] : null;
      at = ord ? i + ord[1] : i;
      prefixEnd = i;
    }
  }
  if (!head) return null;
  const prefix = organ.slice(0, prefixEnd);
  if (prefix.length && !isCityLike(prefix)) return null;
  const rest = organ.slice(at + head.size);
  let body = rest;
  let suffix: Place | null = null;
  if (head.city) {
    for (let j = 0; j < rest.length; j++) {
      if (!PREPS.has(key(rest[j]))) continue;
      const place = placeOf(rest.slice(j + 1), key(rest[j]));
      if (place) {
        suffix = place;
        body = rest.slice(0, j);
        break;
      }
    }
  }
  const place = suffix?.city
    ? suffix
    : prefix.length
      ? placeOf(prefix, CITY_PREPS[key(join(prefix))] ?? 'de')
      : city;
  const stateUf = suffix?.uf ?? place?.uf ?? uf ?? courtUf(context);
  // "Foro Central" sem UF conhecida: o nome fica como veio, sem "de Capital".
  if (place?.label === 'capital' && !(stateUf && CAPITALS[stateUf])) return null;
  const where = place?.city
    ? placeText(place.city, place.prep, stateUf)
    : suffix
      ? ` ${suffix.prep} ${suffix.label}`
      : ufLabel
        ? ` - ${ufLabel}`
        : '';
  const tail = forum ? ` (${titleCase(forum)})` : '';
  const ord = number ? `${number}${head.gender} ` : '';

  if (head.kind === 'GENERIC') {
    if (!head.city && (place?.city || ufLabel)) return null;
    let text = titleCase(join(organ.slice(at, at + head.size + body.length)));
    text = text.replace(/^(C[âa]maras?) (Direito )/iu, '$1 de $2');
    return {
      text: `${ord}${text}${where}${tail}`,
      grade: head.grade,
      single: true,
      direct: false,
      compound: false,
      city: !!place?.city,
      legacy: false,
      recognized: true,
    };
  }

  let units = parseUnits(head, body.map(key).join(' '));
  if (!units) {
    // Competência desconhecida, mas única ("Vara de Inquéritos Policiais"): o texto fica como veio.
    if (
      !body.length ||
      body.length > 10 ||
      body.some((token) => token === ',' || key(token) === 'e') ||
      (head.kind !== 'VARA' && head.kind !== 'JUIZADO')
    )
      return null;
    units = [
      {
        organ: head.kind === 'JUIZADO' ? 'J' : 'V',
        competence: null,
        text: titleCase(join(body)),
        ...(head.federal ? { federal: true } : {}),
      },
    ];
  }
  const pick = resolve(head.kind, units, family);
  if (!pick) return null;
  const chosen = pick.units;
  const headOrgan = units[0].organ;
  const first = chosen[0];
  const n =
    number && first.organ === headOrgan && !first.special
      ? `${number}${first.organ === 'V' ? 'ª' : 'º'} `
      : '';
  const text = chosen.length === 1 ? unitText(first) : compoundText(chosen);
  return {
    text: `${n}${text}${where}${tail}`,
    grade: 'FIRST',
    single: pick.single,
    direct: pick.direct,
    compound: chosen.length > 1,
    city: !!place?.city,
    legacy: false,
    recognized: true,
  };
}

/** Foro, comarca, cidade ou UF sozinhos ("Foro Central", "Comarca de Cascavel", "Cascavel"), sem órgão. */
function placeOnly(value: string): boolean {
  const parts: string[][] = [[]];
  for (const token of tokenize(value)) {
    if (/^[-–—/]$/.test(token)) parts.push([]);
    else parts[parts.length - 1].push(token);
  }
  const filled = parts.filter((part) => part.length);
  return (
    filled.length > 0 &&
    filled.every((part) => {
      const keys = part.map(key);
      const text = join(part);
      return (
        keys[0] === 'foro' ||
        keys[0] === 'forum' ||
        (keys[0] === 'comarca' && PREPS.has(keys[1] ?? '')) ||
        isUf(text) ||
        !!STATE_NAMES[key(text)] ||
        isCityLike(part)
      );
    })
  );
}

function analyze(value: string, context: CourtNameContext): Analysis {
  const tokens = tokenize(value);
  const family = classFamily(context.actionType);
  return (
    legacy(tokens, family, context) ??
    structured(tokens, family, context) ?? {
      text: join(tokens),
      grade: null,
      single: false,
      direct: false,
      compound: false,
      city: false,
      legacy: false,
      recognized: false,
    }
  );
}

/** Normaliza um nome de juízo recebido de busca, cadastro ou importação. Vazio volta vazio. */
export function normalizeCourtName(value: string | null | undefined, context: CourtNameContext = {}): string {
  return value?.trim() ? analyze(value, context).text : '';
}

/**
 * Juízo do processo entre os campos que o trazem (courtDivision, courtBranch, courtForum ou o que vier da busca): cada um é
 * normalizado; o que repete outro sai e fica o mais completo; depois vence o do grau da instância (vara ou juizado no 1º
 * grau; câmara, turma ou gabinete no 2º), com competência única no nome recebido, confirmada pela classe, com cidade, e
 * por último o primeiro campo. As siglas da importação antiga perdem para um nome completo dos tribunais.
 */
export function normalizeMatterCourt(
  values: readonly (string | null | undefined)[],
  context: CourtNameContext = {},
): string | null {
  // Pedaços não concorrem: o ordinal sozinho ("1ª") começa o campo seguinte, e foro ou cidade sozinhos completam o
  // anterior ("2ª Vara Cível" + "Foro Central").
  const merged: string[] = [];
  let ordinalPrefix = '';
  for (const value of values) {
    const text = value?.trim();
    if (!text) continue;
    if (/^\d{1,3}\s*[ºª°oa.]?$/i.test(text)) {
      ordinalPrefix = ordinalPrefix ? `${ordinalPrefix} ${text}` : text;
      continue;
    }
    const full = ordinalPrefix ? `${ordinalPrefix} ${text}` : text;
    ordinalPrefix = '';
    if (merged.length && placeOnly(full))
      merged[merged.length - 1] = `${merged[merged.length - 1]} - ${full}`;
    else merged.push(full);
  }
  if (ordinalPrefix) merged.push(ordinalPrefix);
  const found = new Map<string, Analysis>();
  for (const value of merged) {
    const analysis = analyze(value, context);
    if (analysis.text && !found.has(analysis.text)) found.set(analysis.text, analysis);
  }
  // Sai o que repete outro com menos palavras ("2º Juizado Especial Cível" diante do mesmo com a cidade); um nome com
  // várias competências não engole o de uma só.
  const list = [...found.values()];
  const words = list.map((a) => courtWords(a.text));
  const within = (a: Set<string>, b: Set<string>) => [...a].every((word) => b.has(word));
  const kept = list.filter(
    (_, i) =>
      !list.some(
        (b, j) =>
          j !== i && !b.compound && within(words[i], words[j]) && (words[i].size < words[j].size || j < i),
      ),
  );
  const wanted = ['SECOND', 'SUPERIOR', 'SUPREME'].includes(context.instance ?? '') ? 'SECOND' : 'FIRST';
  let best: Analysis | null = null;
  let bestScore = -1;
  for (const a of kept) {
    const score =
      (a.grade === null ? 50 : a.grade === wanted ? 100 : 0) +
      (a.single ? 30 : 0) +
      (a.direct ? 20 : 0) +
      (a.city ? 5 : 0) +
      (a.recognized ? 2 : 0) -
      (a.legacy ? 3 : 0);
    if (score > bestScore) {
      best = a;
      bestScore = score;
    }
  }
  return best?.text ?? null;
}
