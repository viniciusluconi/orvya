import { describe, expect, it } from 'vitest';
import { formatNameCase } from './name-case';

// Os mesmos casos conferem a função name_case do banco (backend/tests/Feature/NameCaseTest.php).
const CASES: [string, string][] = [
  ['COOPER CARD ADMINISTRADORA DE CARTOES LTDA', 'Cooper Card Administradora de Cartoes Ltda'],
  ['HILDA COSTA DA SILVA', 'Hilda Costa da Silva'],
  ['TOSCAN DISTRIBUIDORA LTDA (CESTA ALIANÇA)', 'Toscan Distribuidora Ltda (Cesta Aliança)'],
  ['M. E. DE CRISTO ME (CESTA OESTE)', 'M. E. de Cristo ME (Cesta Oeste)'],
  ['1º JUIZADO ESPECIAL CÍVEL DE CASCAVEL/PR', '1º Juizado Especial Cível de Cascavel/PR'],
  ['EXECUÇÃO DE TÍTULO EXTRAJUDICIAL', 'Execução de Título Extrajudicial'],
  ['NOTA PROMISSÓRIA', 'Nota Promissória'],
  ['Execução de Título Extrajudicial', 'Execução de Título Extrajudicial'],
  ['Juizado Especial Cível de Catanduvas/PR', 'Juizado Especial Cível de Catanduvas/PR'],
  ['maria das dores dos santos', 'Maria das Dores dos Santos'],
  ['Maria Da Silva', 'Maria da Silva'],
  ['DE SOUZA E FILHOS LTDA', 'De Souza e Filhos Ltda'],
  ["JOÃO D'ÁVILA SANT'ANNA", "João D'Ávila Sant'Anna"],
  ["SANTA BÁRBARA D'OESTE-SP", "Santa Bárbara D'Oeste-SP"],
  ["BOB'S LANCHES", "Bob's Lanches"],
  ["McDonald's Comércio de Alimentos", "McDonald's Comércio de Alimentos"],
  ['Banco BTG Pactual S.A.', 'Banco BTG Pactual S.A.'],
  ['BANCO DO BRASIL S/A', 'Banco do Brasil S/A'],
  ['BANCO BRADESCO SA', 'Banco Bradesco SA'],
  ['INSTITUTO NACIONAL DO SEGURO SOCIAL - INSS', 'Instituto Nacional do Seguro Social - INSS'],
  ['INSS', 'INSS'],
  ['JOÃO PAULO II', 'João Paulo II'],
  ['RUA XV DE NOVEMBRO', 'Rua XV de Novembro'],
  ['2ª VARA DA FAZENDA PÚBLICA DE CURITIBA', '2ª Vara da Fazenda Pública de Curitiba'],
  ['TJPR', 'TJPR'],
  ['JOSE C SILVA', 'Jose C Silva'],
  ['COBRANÇA DE ALUGUÉIS - SEM DESPEJO', 'Cobrança de Aluguéis - Sem Despejo'],
  ['BUSCA E APREENSÃO EM ALIENAÇÃO FIDUCIÁRIA', 'Busca e Apreensão em Alienação Fiduciária'],
  ['INDENIZAÇÃO POR DANO MORAL', 'Indenização por Dano Moral'],
  [
    'Nota Promissória; Juros de Mora - Legais / Contratuais',
    'Nota Promissória; Juros de Mora - Legais / Contratuais',
  ],
  ['iFood Agência de Restaurantes Online', 'iFood Agência de Restaurantes Online'],
  ['Titular a3f9c2d1', 'Titular a3f9c2d1'],
  ['ESPÓLIO DE ANTÔNIO DOS REIS', 'Espólio de Antônio dos Reis'],
  ['RODOVIA BR-277 KM 10', 'Rodovia BR-277 Km 10'],
  ['  joão   da silva  ', '  João   da Silva  '],
  ['da silva', 'Da Silva'],
  ['', ''],
  ['CASA 12-A', 'Casa 12-A'],
  ['Fulano x Beltrano', 'Fulano x Beltrano'],
  ['ANA x DA SILVA LTDA', 'Ana x Da Silva Ltda'],
  ["O'NEIL", "O'Neil"],
  ['VS ADVOCACIA', 'Vs Advocacia'],
  ['Vara Cível - SE', 'Vara Cível - SE'],
  [
    'CENTRO JUDICIÁRIO DE SOLUÇÃO DE CONFLITOS E CIDADANIA - CEJUSC',
    'Centro Judiciário de Solução de Conflitos e Cidadania - CEJUSC',
  ],
  ['Empresa X', 'Empresa X'],
  ['Banco Y', 'Banco Y'],
  ['Contato a remover', 'Contato a Remover'],
  ['CRIMES CONTRA A ORDEM TRIBUTÁRIA', 'Crimes contra a Ordem Tributária'],
  ['Crimes contra a Ordem Tributária', 'Crimes contra a Ordem Tributária'],
  ['A FAZENDA COMÉRCIO', 'A Fazenda Comércio'],
  ['JOSE DA SILVA', 'Jose da Silva'],
  ['IRRF', 'IRRF'],
  ['M. A. SILVA', 'M. A. Silva'],
  ['Cliente A ed57c4af', 'Cliente A ed57c4af'],
  ['Empresa X Ltda', 'Empresa X Ltda'],
  ['FULANO X BELTRANO', 'Fulano x Beltrano'],
  ['Ana & <Cia> "teste"', 'Ana & <Cia> "Teste"'],
  ['Ana & Bia <x>', 'Ana & Bia <X>'],
  ['Acordo extrajudicial', 'Acordo Extrajudicial'],
  ['MONITóRIA', 'Monitória'],
  ['Procedimento Comum CíVEL', 'Procedimento Comum Cível'],
  ['Procedimento do Juizado Especial CíVEL', 'Procedimento do Juizado Especial Cível'],
  ['Procedimento Comum CÍVEL', 'Procedimento Comum Cível'],
  ['Toscan Distribuidora LTDA', 'Toscan Distribuidora Ltda'],
  ['JOãO DA SILVA', 'João da Silva'],
  ['éRICA SOUZA', 'Érica Souza'],
  ['Maria JOãO', 'Maria João'],
  ['Companhia de Saneamento do Paraná - SANEPAR', 'Companhia de Saneamento do Paraná - Sanepar'],
  ['Banco BTG Pactual', 'Banco BTG Pactual'],
  ['EXECUçãO DE TíTULO EXTRAJUDICIAL', 'Execução de Título Extrajudicial'],
];

describe('caixa dos nomes', () => {
  it('põe a primeira letra de cada palavra em maiúscula, com as partículas, siglas e códigos nas suas regras', () => {
    for (const [input, expected] of CASES) expect(formatNameCase(input)).toBe(expected);
  });

  it('só troca a caixa e não muda o que já está normalizado', () => {
    for (const [input] of CASES) {
      const once = formatNameCase(input);
      expect(once.toLocaleLowerCase('pt-BR')).toBe(input.toLocaleLowerCase('pt-BR'));
      expect(formatNameCase(once)).toBe(once);
    }
  });

  it('devolve vazio, nulo e texto sem letras como vieram', () => {
    expect(formatNameCase(null)).toBeNull();
    expect(formatNameCase(undefined)).toBeUndefined();
    expect(formatNameCase('')).toBe('');
    expect(formatNameCase('0008626-71.2023.8.16.0069')).toBe('0008626-71.2023.8.16.0069');
  });
});
