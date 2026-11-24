// Rótulos dos valores aceitos pela API da Fábrica de Cálculos (contrato 1.5.33), para os formulários e resultados dos
// cálculos previdenciários. Os fundamentos e marcos temporais seguem os rótulos públicos de GET /rgps/api/v1/fundamentos
// e /marcos-temporais (citações legais).

export type Option<V extends string | number = string> = { value: V; label: string };

const options = (map: Record<string, string>): Option<string>[] => Object.entries(map).map(([value, label]) => ({ value, label }));

export const ESPECIES: Record<number, string> = {
  21: 'Pensão por morte previdenciária',
  25: 'Auxílio-reclusão',
  31: 'Auxílio por incapacidade temporária (previdenciário)',
  32: 'Aposentadoria por incapacidade permanente (previdenciária)',
  36: 'Auxílio-acidente previdenciário',
  41: 'Aposentadoria por idade',
  42: 'Aposentadoria por tempo de contribuição',
  46: 'Aposentadoria especial',
  57: 'Aposentadoria por tempo de contribuição do professor',
  80: 'Salário-maternidade',
  87: 'Benefício assistencial à pessoa com deficiência (BPC)',
  88: 'Benefício assistencial à pessoa idosa (BPC)',
  91: 'Auxílio por incapacidade temporária (acidentário)',
  92: 'Aposentadoria por incapacidade permanente (acidentária)',
  93: 'Pensão por morte acidentária',
  94: 'Auxílio-acidente (acidente do trabalho)',
  95: 'Auxílio-suplementar (acidente do trabalho)',
};
export const ESPECIE_OPTIONS: Option<number>[] = Object.entries(ESPECIES).map(([k, label]) => ({ value: Number(k), label: `${k} — ${label}` }));
export const especieLabel = (code: number | null | undefined) => (code == null ? '—' : ESPECIES[code] ? `${code} — ${ESPECIES[code]}` : String(code));

export const TIPO_SEGURADO = { COMUM: 'Comum', PCD: 'Pessoa com deficiência', RURICOLA: 'Rurícola (trabalhador rural)' };
export const TIPO_SEGURADO_OPTIONS = options(TIPO_SEGURADO);

export const FORMA_CONTAGEM = { COMUM: 'Comum', ESPECIAL_25: 'Especial 25 anos', ESPECIAL_20: 'Especial 20 anos', ESPECIAL_15: 'Especial 15 anos', RURAL: 'Rural', MAGISTERIO: 'Magistério', NAO_COMPUTAR: 'Não computar' };
export const FORMA_CONTAGEM_OPTIONS = options(FORMA_CONTAGEM);

export const MOTIVO_CONTAGEM = {
  NAO_DEFINIDO: 'Não definido',
  CONTADO_PELO_INSS: 'Contado pelo INSS',
  CONFORME_PEDIDO_INICIAL: 'Conforme o pedido inicial',
  CONFORME_DETERMINACAO_JUDICIAL: 'Conforme determinação judicial',
  COMPUTADO_NA_SENTENCA: 'Computado na sentença',
  CONTAGEM_RECIPROCA: 'Contagem recíproca',
};
export const MOTIVO_CONTAGEM_OPTIONS = options(MOTIVO_CONTAGEM);

export const NATUREZA_VINCULO = {
  EMPREGADO: 'Empregado',
  EMPREGADO_DOMESTICO: 'Empregado doméstico',
  CONTRIBUINTE_INDIVIDUAL: 'Contribuinte individual',
  CONTRIB_INDIVIDUAL_PRESTADOR_SERVICO: 'Contribuinte individual prestador de serviço',
  TRABALHADOR_AVULSO: 'Trabalhador avulso',
  SEGURADO_ESPECIAL: 'Segurado especial',
  SEGURADO_FACULTATIVO: 'Facultativo',
  LC_123_CONTRIBUINTE_INDIVIDUAL: 'Contribuinte individual (LC 123/2006)',
  LC_123_FACULTATIVO: 'Facultativo (LC 123/2006)',
  BENEFICIO_INCAPACIDADE: 'Benefício por incapacidade',
  AUXILIO_ACIDENTE: 'Auxílio-acidente',
  SALARIO_MATERNIDADE: 'Salário-maternidade',
  OUTROS_BENEFICIOS_INSS: 'Outros benefícios do INSS',
  RECLUSO: 'Recluso',
  SERVICO_MILITAR: 'Serviço militar',
};
export const NATUREZA_VINCULO_OPTIONS = options(NATUREZA_VINCULO);

export const GRAU_DEFICIENCIA = { SEM_DEFICIENCIA: 'Sem deficiência', LEVE: 'Leve', MODERADO: 'Moderada', GRAVE: 'Grave' };
export const GRAU_DEFICIENCIA_OPTIONS = options(GRAU_DEFICIENCIA);

export const MARCO_CARENCIA_OPTIONS = options({ IMPLEMENTO_IDADE: 'No implemento da idade', DER: 'Na DER' });

export const EFEITOS_EXCLUSAO_OPTIONS = options({ APENAS_TEMPO: 'Apenas tempo', APENAS_CARENCIA: 'Apenas carência', TEMPO_CARENCIA: 'Tempo e carência', TEMPO_CARENCIA_QUALIDADE_SEGURADO: 'Tempo, carência e qualidade de segurado' });
export const EFEITOS_EXCLUSAO_EC103_OPTIONS = options({ APENAS_TEMPO: 'Apenas tempo', TEMPO_CARENCIA: 'Tempo e carência', TEMPO_CARENCIA_QUALIDADE_SEGURADO: 'Tempo, carência e qualidade de segurado' });

export const REQUISITO_B41_PCD_OPTIONS = options({ INICIO_CONTRIBUICAO_COM_DEFICIENCIA: 'Início da contribuição com deficiência', INICIO_DEFICIENCIA: 'Início da deficiência' });

export const FUNDAMENTOS: Record<string, string> = {
  LEI_8213_ART_48_CAPUT: 'Lei 8.213, art. 48, "caput"',
  LEI_8213_ART_48_PAR_3: 'Lei 8.213, art. 48, § 3º',
  LEI_8213_ART_48_PAR_1: 'Lei 8.213, art. 48, § 1º',
  LEI_8213_ART_42: 'Lei 8.213, art. 42',
  LEI_8213_ARTS_42_E_19_SS: 'Lei 8.213, art. 42 c/c arts. 19 e ss.',
  LEI_8213_ART_52: 'Lei 8.213, art. 52',
  LEI_8213_ART_56: 'Lei 8.213, art. 56',
  LEI_8213_ART_57: 'Lei 8.213, art. 57',
  LEI_8213_ART_59: 'Lei 8.213, art. 59',
  LEI_8213_ARTS_59_E_19_SS: 'Lei 8.213, art. 59 c/c arts. 19 e ss.',
  LEI_8213_ART_71: 'Lei 8.213, art. 71',
  LEI_8213_ART_74: 'Lei 8.213, art. 74',
  LEI_8213_ART_74_E_19_SS: 'Lei 8.213, art. 74 c/c arts. 19 e ss.',
  LEI_8213_ART_80: 'Lei 8.213, art. 80',
  LEI_8213_ART_86: 'Lei 8.213, art. 86',
  LEI_8213_ART_86_E_19_SS: 'Lei 8.213, art. 86 c/c arts. 19 e ss.',
  LEI_6367_ART_9: 'Lei 6.367/1976, art. 9º',
  EC_20_ART_9: 'EC 20, art. 9º',
  EC_20_ART_1_CF_ART_201_PAR_7_I: 'EC 20, art. 1º (CF art. 201, § 7º, I)',
  LC_142_ART_3_I_A_III: 'LC 142/2013, art. 3º, incisos I, II e III',
  LC_142_ART_3_IV: 'LC 142/2013, art. 3º, inciso IV',
  EC_103_ART_15: 'EC 103, art. 15',
  EC_103_ART_16: 'EC 103, art. 16',
  EC_103_ART_17: 'EC 103, art. 17',
  EC_103_ART_18: 'EC 103, art. 18',
  EC_103_ART_19: 'EC 103, art. 19',
  EC_103_ART_19_PAR_1_I: 'EC 103, art. 19, § 1º, I',
  EC_103_ART_19_PAR_1_II: 'EC 103, art. 19, § 1º, II',
  EC_103_ART_20: 'EC 103, art. 20',
  EC_103_ART_21: 'EC 103, art. 21',
  USUARIO: 'Dados fornecidos pelo usuário',
};

export const MARCOS_TEMPORAIS: Record<string, string> = {
  NA_DIB: 'DIB na DER',
  DIREITO_ADQUIRIDO_ANTES_EC_20: 'Direito adquirido pelas regras anteriores à EC 20/98',
  DIREITO_ADQUIRIDO_ANTES_EC_103: 'Direito adquirido pelas regras anteriores à EC 103/2019',
  NA_MUDANCA_DAS_REGRAS_PROGRESSIVAS: 'Direito adquirido nas alterações das regras progressivas',
  NA_LEI_9876: 'Mudança no cálculo do salário de benefício (Lei 9.876/99)',
  NA_REGRA_DE_PONTOS_PARA_FATOR: 'Mudança na regra dos pontos (Lei 8.213/91, art. 29-C, § 2º, I)',
  NO_RESTABELECIMENTO_DO_DIVISOR_MINIMO: 'Restabelecimento do divisor mínimo (Lei 14.331/2022)',
  NA_MUDANCA_DAS_REGRAS_PROGRESSIVAS_SEM_DIVISOR_MINIMO: 'Regras progressivas da EC 103/2019 (sem divisor mínimo)',
};
export const MARCO_TEMPORAL_OPTIONS = options(MARCOS_TEMPORAIS);

export const CRITERIO_SALARIO_MATERNIDADE_OPTIONS = options({ UM_DOZE_AVOS: '1/12 da soma dos 12 últimos salários', MEDIA_SIMPLES_DOZE_ULTIMOS: 'Média simples dos 12 últimos salários' });

// ------------------------------------------------------------------ RGPS Atrasados

export const ENCADEAMENTO_CORRECAO_OPTIONS = options({
  MANUAL_EM_VIGOR_PREVIDENCIARIO: 'Manual de Cálculos da Justiça Federal em vigor — previdenciário',
  RES_134_PREVIDENCIARIO: 'Resolução CJF 134/2010 — previdenciário',
  MANUAL_EM_VIGOR_CONDENATORIAS_FAZENDA: 'Manual em vigor — condenatórias em geral contra a Fazenda Pública',
  CONFIGURADO_MANUALMENTE: 'Configurado manualmente',
});

export const ENCADEAMENTO_JUROS_OPTIONS = options({
  MANUAL_EM_VIGOR_PREVIDENCIARIO: 'Manual em vigor — previdenciário',
  MANUAL_EM_VIGOR_CONDENATORIAS_FAZENDA: 'Manual em vigor — condenatórias contra a Fazenda Pública',
  MEIO_E_MANUAL_EM_VIGOR_PREVIDENCIARIO: '0,5% ao mês e, depois, o Manual em vigor',
  FIXO_UM: '1% ao mês',
  FIXO_MEIO: '0,5% ao mês',
  SEM_JUROS: 'Sem juros',
  CONFIGURADO_MANUALMENTE: 'Configurado manualmente',
});

export const INICIO_SELIC_OPTIONS = options({ DEZEMBRO_2021: 'Dezembro de 2021 (EC 113/2021)', CITACAO: 'Na citação', NAO_APLICAR: 'Não aplicar' });
export const TERMINO_SELIC_OPTIONS = options({ DATA_ATUALIZACAO: 'Até a data de atualização', SETEMBRO_2025: 'Até setembro de 2025', OUTUBRO_2025: 'Até outubro de 2025', NAO_APLICAR: 'Não aplicar' });

export const CRITERIO_ALCADA_OPTIONS = options({
  VENCIDAS_MAIS_12_VINCENDAS: 'Vencidas mais 12 vincendas',
  APENAS_VENCIDAS: 'Apenas as vencidas',
  VENCIDAS_MAIS_VINCENDAS_APURADAS_ATE_12: 'Vencidas mais as vincendas apuradas (até 12)',
});

export const BASE_REAJUSTE_OPTIONS = options({ BENEFICIO_INDEPENDENTE: 'Benefício independente', RMI_ORIGINARIO: 'RMI do benefício originário', SB_ORIGINARIO: 'Salário de benefício do originário' });

export const CRITERIO_ABONO_OPTIONS = options({
  MANTER_CALCULO_DO_SISTEMA: 'Manter o cálculo do sistema',
  EXCLUIR_PRIMEIRO: 'Excluir o primeiro',
  EXCLUIR_ULTIMO: 'Excluir o último',
  EXCLUIR_PRIMEIRO_E_ULTIMO: 'Excluir o primeiro e o último',
});

export const BASE_HONORARIOS_OPTIONS = options({ NAO_APURAR: 'Não apurar', VALOR_DA_CONDENACAO: 'Valor da condenação', VALOR_DA_CAUSA: 'Valor da causa', VALOR_ARBITRADO: 'Valor arbitrado' });

export const VALOR_CAUSA_SITUACAO: Record<string, string> = {
  abaixo: 'Dentro do limite dos Juizados Especiais Federais',
  igual: 'Igual ao limite dos Juizados Especiais Federais',
  acima: 'Acima do limite dos Juizados Especiais Federais',
  indisponivel: 'Não apurado',
};

// ------------------------------------------------------------------ tempo especial

export const DECRETOS_TEMPO_ESPECIAL = options({
  'decreto-53831-agentes': 'Dec. 53.831/1964 — agentes nocivos',
  'decreto-53831-ocupacoes': 'Dec. 53.831/1964 — ocupações',
  'decreto-83080-agentes': 'Dec. 83.080/1979 — agentes nocivos',
  'decreto-83080-atividades': 'Dec. 83.080/1979 — atividades profissionais',
  'decreto-2172': 'Dec. 2.172/1997',
  'decreto-3048': 'Dec. 3.048/1999',
});
