import { describe, expect, it } from 'vitest';
import { courtUf, normalizeCourtName, normalizeMatterCourt, type CourtNameContext } from './court-names';
import { formatNameCase } from './name-case';

// Os mesmos casos conferem App\Core\Shared\CourtNames (backend/tests/Feature/CourtNamesTest.php).
// Números CNJ de exemplo (dígitos válidos): o segmento (J), o tribunal (TR) e a origem (OOOO) dão a UF.
const PR = '00012342520268160021';
const SC = '00012341920268240048';
const RS = '00012349620268210017';
const SP = '10001236420268260100';
const RJ = '00012340420268190001';
const MT = '00012340320268110041';
const DF = '00012343720268070001';
const BA = '00012342320268050250';
const RO = '00012342020268220001';
const MG = '00012349420268130704';
const MS = '00012344820268120017';
const TRT8 = '00012345920265080001';
const TRT9 = '00012343220265090195';
const TRT12 = '00012344920265120033';
const TRT24 = '00012341420265240066';
const JFPR = '50012340620264047005';
const TRF4 = '50012346920264040000';

// [nome recebido, classe processual, número CNJ, tribunal, juízo no app]
const CASES: [string, string, string, string, string][] = [
  [
    'Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel',
    'Execução de Título Extrajudicial',
    PR,
    'TJPR',
    '1º Juizado Especial Cível de Cascavel/PR',
  ],
  [
    'Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel',
    'Procedimento do Juizado Especial da Fazenda Pública',
    PR,
    'TJPR',
    '1º Juizado Especial da Fazenda Pública de Cascavel/PR',
  ],
  [
    'Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel',
    'Cumprimento de Sentença contra a Fazenda Pública',
    PR,
    'TJPR',
    '1º Juizado Especial da Fazenda Pública de Cascavel/PR',
  ],
  [
    'Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel',
    'Termo Circunstanciado',
    PR,
    'TJPR',
    '1º Juizado Especial Criminal de Cascavel/PR',
  ],
  [
    'Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel',
    '',
    PR,
    'TJPR',
    '1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel/PR',
  ],
  [
    '3º Juizado Especial Cível de Cascavel',
    'Procedimento do Juizado Especial Cível',
    PR,
    'TJPR',
    '3º Juizado Especial Cível de Cascavel/PR',
  ],
  [
    '3º Juizado Especial Cível de Cascavel/PR',
    'Execução de Título Extrajudicial',
    PR,
    'TJPR',
    '3º Juizado Especial Cível de Cascavel/PR',
  ],
  [
    '5ª Vara Cível de Cascavel',
    'Execução de Título Extrajudicial',
    PR,
    'TJPR',
    '5ª Vara Cível de Cascavel/PR',
  ],
  [
    '2ª Vara da Família e Sucessões de Cascavel',
    'Alimentos - Lei Especial Nº 5.478/68',
    PR,
    'TJPR',
    '2ª Vara de Família e Sucessões de Cascavel/PR',
  ],
  [
    'Vara da Infância e da Juventude - Seção Infracional - Capitão Leônidas Marques',
    'Processo de Apuração de Ato Infracional',
    PR,
    'TJPR',
    'Vara da Infância e Juventude de Capitão Leônidas Marques/PR',
  ],
  [
    'Medianeira - Vara Cível, da Fazenda Pública, Acidentes do Trabalho, Registros Públicos e Corregedoria do Foro Extrajudicial, Juizado Especial Cível e Juizado Especial da Fazenda Pública',
    'Cumprimento de Sentença',
    PR,
    'TJPR',
    'Vara Cível de Medianeira/PR',
  ],
  [
    'Medianeira - Vara Cível, da Fazenda Pública, Acidentes do Trabalho, Registros Públicos e Corregedoria do Foro Extrajudicial, Juizado Especial Cível e Juizado Especial da Fazenda Pública',
    'Procedimento do Juizado Especial Cível',
    PR,
    'TJPR',
    'Juizado Especial Cível de Medianeira/PR',
  ],
  [
    'Medianeira - Vara Cível, da Fazenda Pública, Acidentes do Trabalho, Registros Públicos e Corregedoria do Foro Extrajudicial, Juizado Especial Cível e Juizado Especial da Fazenda Pública',
    'Execução Fiscal',
    PR,
    'TJPR',
    'Vara da Fazenda Pública de Medianeira/PR',
  ],
  [
    'São Miguel do Iguaçu - Vara Criminal, Família e Sucessões, Infância e Juventude e Juizado Especial Criminal',
    'Ação Penal - Procedimento Ordinário',
    PR,
    'TJPR',
    'Vara Criminal de São Miguel do Iguaçu/PR',
  ],
  [
    'São Miguel do Iguaçu - Vara Criminal, Família e Sucessões, Infância e Juventude e Juizado Especial Criminal',
    'Termo Circunstanciado',
    PR,
    'TJPR',
    'Juizado Especial Criminal de São Miguel do Iguaçu/PR',
  ],
  [
    'São Miguel do Iguaçu - Vara Criminal, Família e Sucessões, Infância e Juventude e Juizado Especial Criminal',
    'Divórcio Litigioso',
    PR,
    'TJPR',
    'Vara de Família e Sucessões de São Miguel do Iguaçu/PR',
  ],
  [
    'Salto do Lontra - Juízo Único',
    'Procedimento do Juizado Especial Cível',
    PR,
    'TJPR',
    'Juízo Único de Salto do Lontra/PR',
  ],
  [
    'Salto do Lontra - Juízo Único',
    'Ação Penal - Procedimento Ordinário',
    PR,
    'TJPR',
    'Juízo Único de Salto do Lontra/PR',
  ],
  [
    'Salto do Lontra - Juízo Único',
    'Execução de Título Extrajudicial',
    PR,
    'TJPR',
    'Juízo Único de Salto do Lontra/PR',
  ],
  [
    'Juízo da Secretaria do Cível e do Crime do Juízo Único de Catanduvas',
    'Procedimento do Juizado Especial Cível',
    PR,
    'TJPR',
    'Juízo Único de Catanduvas/PR',
  ],
  [
    'Juízo da Vara do Crime e Anexos do Juízo Único de Alto Piquiri',
    'Inquérito Policial',
    PR,
    'TJPR',
    'Juízo Único de Alto Piquiri/PR',
  ],
  [
    'Curitiba - 1ª Vara de Execuções Fiscais Estaduais',
    'Execução Fiscal',
    PR,
    'TJPR',
    '1ª Vara de Execuções Fiscais Estaduais de Curitiba/PR',
  ],
  [
    '2º Juizado de Violência Doméstica e Familiar Contra a Mulher e Vara de Crimes Contra Crianças, Adolescentes e Idosos de Cascavel',
    'Medidas Protetivas de Urgência (Lei Maria da Penha) Criminal',
    PR,
    'TJPR',
    '2º Juizado de Violência Doméstica e Familiar contra a Mulher de Cascavel/PR',
  ],
  [
    '2º Juizado de Violência Doméstica e Familiar Contra a Mulher e Vara de Crimes Contra Crianças, Adolescentes e Idosos de Cascavel',
    'Ação Penal - Procedimento Ordinário',
    PR,
    'TJPR',
    '2º Juizado de Violência Doméstica e Familiar contra a Mulher e Vara de Crimes contra Crianças, Adolescentes e Idosos de Cascavel/PR',
  ],
  [
    '1ª VARA CÍVEL DE CASCAVEL - PROJUDI',
    'Cumprimento de Sentença',
    PR,
    'TJPR',
    '1ª Vara Cível de Cascavel/PR',
  ],
  [
    'Vara de Inquéritos Policiais de Curitiba',
    'Inquérito Policial',
    PR,
    'TJPR',
    'Vara de Inquéritos Policiais de Curitiba/PR',
  ],
  [
    'Vara Cível de Fazenda Rio Grande',
    'Procedimento Comum Cível',
    PR,
    'TJPR',
    'Vara Cível de Fazenda Rio Grande/PR',
  ],
  [
    '3jfz — Cascavel',
    'Procedimento do Juizado Especial da Fazenda Pública',
    PR,
    'TJPR',
    '3º Juizado Especial da Fazenda Pública de Cascavel/PR',
  ],
  ['Fp — Cascavel', 'Procedimento Comum Cível', PR, 'TJPR', 'Vara da Fazenda Pública de Cascavel/PR'],
  ['4vr — Cascavel', 'Ação Penal - Procedimento Ordinário', PR, 'TJPR', '4ª Vara Criminal de Cascavel/PR'],
  [
    'Vdf — Cascavel',
    'Ação Penal - Procedimento Sumário',
    PR,
    'TJPR',
    'Juizado de Violência Doméstica e Familiar contra a Mulher de Cascavel/PR',
  ],
  [
    '2 — Cascavel',
    'Execução de Título Extrajudicial',
    PR,
    'TJPR',
    '2º Juizado Especial Cível de Cascavel/PR',
  ],
  ['7ª Câmara Cível', 'Apelação Cível', PR, 'TJPR', '7ª Câmara Cível'],
  ['1º Vice-Presidência', 'Petição Cível', PR, 'TJPR', '1ª Vice-Presidência'],
  [
    '4ª Turma Recursal dos Juizados Especiais',
    'Recurso Inominado Cível',
    PR,
    'TJPR',
    '4ª Turma Recursal dos Juizados Especiais',
  ],
  ['3ª Turma Recursal de Curitiba', 'Agravo Interno', PR, 'TJPR', '3ª Turma Recursal de Curitiba/PR'],
  [
    'Gabinete do Desembargador Lauri Caetano da Silva',
    'Agravo de Instrumento',
    PR,
    'TJPR',
    'Gabinete do Desembargador Lauri Caetano da Silva',
  ],
  [
    'Vara Cível de Cascavel (Antiga 2ª Vara)',
    'Procedimento Comum Cível',
    PR,
    'TJPR',
    'Vara Cível de Cascavel (Antiga 2ª Vara)',
  ],
  [
    '02ª VARA DO TRABALHO DE CASCAVEL',
    'Ação Trabalhista - Rito Sumaríssimo',
    TRT9,
    'TRT9',
    '2ª Vara do Trabalho de Cascavel/PR',
  ],
  ['3vtr — Cascavel', 'Ação Trabalhista', TRT9, 'TRT9', '3ª Vara do Trabalho de Cascavel/PR'],
  [
    'VARA DO TRABALHO DE INDAIAL',
    'Ação Trabalhista - Rito Ordinário',
    TRT12,
    'TRT12',
    'Vara do Trabalho de Indaial/SC',
  ],
  [
    'Juízo Substituto da 1ª VF de Umuarama',
    'Ação Penal - Procedimento Ordinário',
    JFPR,
    'TRF4',
    '1ª Vara Federal de Umuarama/PR',
  ],
  ['1ª Vara Federal de Cascavel', 'Procedimento Comum Cível', JFPR, 'JFPR', '1ª Vara Federal de Cascavel/PR'],
  [
    'CENTRAL DE PERÍCIAS - CASCAVEL',
    'Procedimento Comum Cível',
    JFPR,
    'TRF4',
    'Central de Perícias de Cascavel/PR',
  ],
  [
    '3° Núcleo de Justiça 4.0 - PR',
    'Cumprimento de Sentença contra a Fazenda Pública',
    JFPR,
    'TRF4',
    '3º Núcleo de Justiça 4.0 - PR',
  ],
  ['4ª Turma Recursal do Paraná', 'Recurso Inominado Cível', TRF4, 'TRF4', '4ª Turma Recursal do Paraná'],
  ['Terceira Vara Cível da Comarca de Joinville', 'Monitória', SC, 'TJSC', '3ª Vara Cível de Joinville/SC'],
  [
    'Juízo da 1ª Vara da Comarca de Penha',
    'Procedimento Comum Cível',
    SC,
    'TJSC',
    '1ª Vara Cível de Penha/SC',
  ],
  [
    'Juízo da Vara Única da Comarca de São Domingos',
    'Carta Precatória Cível',
    SC,
    'TJSC',
    'Vara Única de São Domingos/SC',
  ],
  [
    'Juízo da Vara Única da Comarca de São Domingos',
    'Procedimento do Juizado Especial Cível',
    SC,
    'TJSC',
    'Vara Única de São Domingos/SC',
  ],
  [
    'Primeiro Juizado Especial Cível - Foro Central da Comarca de Joinville',
    'Procedimento do Juizado Especial Cível',
    SC,
    'TJSC',
    '1º Juizado Especial Cível de Joinville/SC',
  ],
  [
    'Vara da Família, Órfãos, Sucessões e Infância e Juventude da Comarca de Rio do Sul',
    'Alimentos',
    SC,
    'TJSC',
    'Vara de Família, Órfãos e Sucessões de Rio do Sul/SC',
  ],
  ['3cdc — Florianópolis', 'Agravo de Instrumento', SC, 'TJSC', '3ª Câmara de Direito Civil'],
  [
    'Vara do Jec - Passo Fundo/RS',
    'Carta Precatória Cível',
    RS,
    'TJRS',
    'Juizado Especial Cível de Passo Fundo/RS',
  ],
  [
    'Vara Judicial - Flores da Cunha/RS',
    'Carta Precatória Cível',
    RS,
    'TJRS',
    'Vara Judicial de Flores da Cunha/RS',
  ],
  ['Foro de Marília - 3ª Vara Cível', 'Carta Precatória Cível', SP, 'TJSP', '3ª Vara Cível de Marília/SP'],
  [
    'Foro Central Cível - 25ª Vara Cível',
    'Execução de Título Extrajudicial',
    SP,
    'TJSP',
    '25ª Vara Cível de São Paulo/SP',
  ],
  [
    'Foro de Limeira - Vara do Juizado Especial Cível e Criminal',
    'Carta Precatória Cível',
    SP,
    'TJSP',
    'Juizado Especial Cível de Limeira/SP',
  ],
  [
    '1ª Vara Cível - Foro Regional I - Santana',
    'Procedimento Comum Cível',
    SP,
    'TJSP',
    '1ª Vara Cível de São Paulo/SP (Foro Regional I - Santana)',
  ],
  [
    'Processamento 12º Grupo - 24ª Câmara Direito Privado - Páteo do Colégio, 73 - 3º andar',
    'Embargos de Declaração Cível',
    SP,
    'TJSP',
    '24ª Câmara de Direito Privado',
  ],
  [
    '6º Juizado Especial Cível da Comarca da Capital Lagoa',
    'Procedimento do Juizado Especial Cível',
    RJ,
    'TJRJ',
    '6º Juizado Especial Cível do Rio de Janeiro/RJ',
  ],
  ['Cabo Frio Jui Esp Civ', 'Carta Precatória Cível', RJ, 'TJRJ', 'Juizado Especial Cível de Cabo Frio/RJ'],
  [
    'JUIZADOS ESPECIAIS DE LUCAS DO RIO VERDE',
    'Carta Precatória Cível',
    MT,
    'TJMT',
    'Juizado Especial Cível de Lucas do Rio Verde/MT',
  ],
  [
    '4ª VARA ESP. FAMÍLIA E SUCESSÕES DE CUIABÁ',
    'Inventário',
    MT,
    'TJMT',
    '4ª Vara de Família e Sucessões de Cuiabá/MT',
  ],
  [
    'Sexto Juizado Especial Cível de Cuiabá - Sdcr',
    'Carta Precatória Cível',
    MT,
    'TJMT',
    '6º Juizado Especial Cível de Cuiabá/MT',
  ],
  [
    '2º Juizado Especial da Fazenda Pública do DF',
    'Procedimento do Juizado Especial da Fazenda Pública',
    DF,
    'TJDFT',
    '2º Juizado Especial da Fazenda Pública do DF',
  ],
  [
    '1ª V DOS FEITOS DE REL DE CONS CIV E COMERCIAIS DE SERRINHA',
    'Carta Precatória Cível',
    BA,
    'TJBA',
    '1ª Vara Cível de Serrinha/BA',
  ],
  [
    'Porto Velho - 2º Juizado Especial Cível',
    'Procedimento do Juizado Especial Cível',
    RO,
    'TJRO',
    '2º Juizado Especial Cível de Porto Velho/RO',
  ],
  [
    'Unidade Jurisdicional Única do Juizado Especial de Unaí',
    'Carta Precatória Cível',
    MG,
    'TJMG',
    'Juizado Especial Cível de Unaí/MG',
  ],
  [
    'Nova Andradina - Juizado Especial Adjunto Civel',
    'Execução de Título Extrajudicial',
    MS,
    'TJMS',
    'Juizado Especial Cível de Nova Andradina/MS',
  ],
  ['Secef (Precatórios)', 'Precatório', TRT9, 'TRT9', 'Secef (Precatórios)'],
  [
    'COORDENADORIA DE CLASSIFICAÇÃO E DISTRIBUIÇÃO DE PROCESSOS',
    'Recurso Especial',
    '',
    'STJ',
    'Coordenadoria de Classificação e Distribuição de Processos',
  ],
  ['TERCEIRA TURMA', 'Recurso Especial', '', 'STJ', '3ª Turma'],
  ['1ª Vara Federal de Cascavel', '', '', 'TRF4', '1ª Vara Federal de Cascavel'],
  ['', 'Execução de Título Extrajudicial', PR, 'TJPR', ''],
];
const MATTER_CASES: [(string | null)[], CourtNameContext, string | null][] = [
  [
    [
      '1º Juizado Especial Cível de Cascavel/PR',
      'Juízo da 1º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel',
      null,
    ],
    { actionType: 'Execução de Título Extrajudicial', cnjNumber: PR, courtCode: 'TJPR', instance: 'FIRST' },
    '1º Juizado Especial Cível de Cascavel/PR',
  ],
  [
    ['Salto do Lontra - Juízo Único', 'Juizado Especial Cível de Salto do Lontra', null],
    { actionType: 'Execução de Título Extrajudicial', cnjNumber: PR, courtCode: 'TJPR', instance: 'FIRST' },
    'Juízo Único de Salto do Lontra/PR',
  ],
  [
    [
      'Juizado Especial Cível de Catanduvas/PR',
      'Juízo da Secretaria do Cível e do Crime do Juízo Único de Catanduvas',
      null,
    ],
    { actionType: 'Execução de Título Extrajudicial', cnjNumber: PR, courtCode: 'TJPR', instance: 'FIRST' },
    'Juizado Especial Cível de Catanduvas/PR',
  ],
  [
    [
      'São Miguel do Iguaçu - Vara Criminal, Família e Sucessões, Infância e Juventude e Juizado Especial Criminal',
      'Juizado Especial Cível de São Miguel do Iguaçu',
      null,
    ],
    { actionType: 'Execução de Título Extrajudicial', cnjNumber: PR, courtCode: 'TJPR', instance: 'FIRST' },
    'Juizado Especial Cível de São Miguel do Iguaçu/PR',
  ],
  [
    [
      'Palotina - Vara Cível, da Fazenda Pública, Acidentes do Trabalho, Registros Públicos e Corregedoria do Foro Extrajudicial, Juizado Especial Cível e Juizado Especial da Fazenda Pública',
      'Vara da Fazenda Pública de Palotina',
      null,
    ],
    { actionType: 'Procedimento Comum Cível', cnjNumber: PR, courtCode: 'TJPR', instance: 'FIRST' },
    'Vara da Fazenda Pública de Palotina/PR',
  ],
  [
    ['2vr — Cascavel', '4ª Vara Criminal de Cascavel', null],
    {
      actionType: 'Ação Penal - Procedimento Ordinário',
      cnjNumber: PR,
      courtCode: 'TJPR',
      instance: 'FIRST',
    },
    '4ª Vara Criminal de Cascavel/PR',
  ],
  [
    [
      '2vdf — Cascavel',
      '2º Juizado de Violência Doméstica e Familiar contra a Mulher e Vara de Crimes contra Crianças, Adolescentes e Idosos de Cascavel',
      null,
    ],
    {
      actionType: 'Ação Penal - Procedimento Ordinário',
      cnjNumber: PR,
      courtCode: 'TJPR',
      instance: 'FIRST',
    },
    '2º Juizado de Violência Doméstica e Familiar contra a Mulher de Cascavel/PR',
  ],
  [
    ['Fp — Cascavel', 'CEJUSC Curitiba - Fundiário - PRO CART - Vara da Fazenda Pública - Cascavel', null],
    { actionType: 'Procedimento Comum Cível', cnjNumber: PR, courtCode: 'TJPR', instance: 'FIRST' },
    'Vara da Fazenda Pública de Cascavel/PR',
  ],
  [
    [
      '2 Juizado Especial Cível',
      'Juízo da 2º Juizado Especial Cível, Criminal e da Fazenda Pública de Cascavel',
      null,
    ],
    { actionType: 'Execução de Título Extrajudicial', cnjNumber: PR, courtCode: 'TJPR', instance: 'FIRST' },
    '2º Juizado Especial Cível de Cascavel/PR',
  ],
  [
    ['4ª Vara Criminal de Cascavel/PR', 'Gabinete da Desembargadora Maria Lucia de Paula Espindola', null],
    { actionType: 'Ação Penal', cnjNumber: PR, courtCode: 'TJPR', instance: 'FIRST' },
    '4ª Vara Criminal de Cascavel/PR',
  ],
  [
    ['Gabinete do Desembargador Luiz Carlos Gabardo', 'Vara Cível de Realeza', null],
    { actionType: 'Apelação Cível', cnjNumber: PR, courtCode: 'TJPR', instance: 'SECOND' },
    'Gabinete do Desembargador Luiz Carlos Gabardo',
  ],
  [
    ['1ª Vara do Trabalho de Ponta Porã/MS', 'Vara do Trabalho de Ponta Porã', null],
    { actionType: 'Ação Trabalhista', cnjNumber: TRT24, courtCode: 'TRT24', instance: 'FIRST' },
    '1ª Vara do Trabalho de Ponta Porã/MS',
  ],
  [
    ['2ª Vara Cível', 'Foro Central'],
    { actionType: 'Ação de cobrança', cnjNumber: SP, courtCode: 'TJSP', instance: 'SECOND' },
    '2ª Vara Cível de São Paulo/SP',
  ],
  [['2ª Vara Cível', 'Foro Central'], { actionType: 'Ação de cobrança' }, '2ª Vara Cível - Foro Central'],
  [['1ª', 'Vara Cível', 'Foro k3j9x2'], { cnjNumber: SP, instance: 'FIRST' }, '1ª Vara Cível - Foro k3j9x2'],
  [
    ['3ª Vara Cível / Foro Central', null, null],
    { cnjNumber: SP, instance: 'FIRST' },
    '3ª Vara Cível de São Paulo/SP',
  ],
  [[null, '', '  '], { actionType: 'Execução de Título Extrajudicial' }, null],
];
const UF_CASES: [CourtNameContext, string | null][] = [
  [{ cnjNumber: PR }, 'PR'],
  [{ cnjNumber: '0001234-56.2026.8.26.0100' }, 'SP'],
  [{ cnjNumber: TRT9 }, 'PR'],
  [{ cnjNumber: TRT8 }, null],
  [{ cnjNumber: JFPR }, 'PR'],
  [{ cnjNumber: TRF4, courtCode: 'TRF4' }, null],
  [{ courtCode: 'TJDFT' }, 'DF'],
  [{ courtCode: 'TRT9' }, 'PR'],
  [{ courtCode: 'JFSC' }, 'SC'],
  [{ courtCode: 'TJMMG' }, 'MG'],
  [{ cnjNumber: '123' }, null],
  [{}, null],
];

describe('normalizeCourtName', () => {
  it.each(CASES)('%s (%s)', (value, actionType, cnjNumber, courtCode, expected) => {
    expect(normalizeCourtName(value, { actionType, cnjNumber, courtCode })).toBe(expected);
  });

  it('aplicar de novo ou passar pela caixa dos nomes do banco não muda o juízo', () => {
    for (const [value, actionType, cnjNumber, courtCode] of CASES) {
      const context = { actionType, cnjNumber, courtCode };
      const once = normalizeCourtName(value, context);
      expect(normalizeCourtName(once, context)).toBe(once);
      expect(formatNameCase(once)).toBe(once);
    }
  });

  it('sem nome não inventa juízo', () => {
    expect(normalizeCourtName(null)).toBe('');
    expect(normalizeCourtName(undefined, { actionType: 'Execução de Título Extrajudicial' })).toBe('');
    expect(normalizeCourtName('   ')).toBe('');
  });
});

describe('normalizeMatterCourt', () => {
  it.each(MATTER_CASES)('%j', (values, context, expected) => {
    expect(normalizeMatterCourt(values, context)).toBe(expected);
  });
});

describe('courtUf', () => {
  it.each(UF_CASES)('%j', (context, expected) => {
    expect(courtUf(context)).toBe(expected);
  });
});
