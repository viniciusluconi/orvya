import { describe, expect, it } from 'vitest';
import { highlightSegments, publicationText } from './publicationText';

const marked = (text: string, options: Parameters<typeof highlightSegments>[1]) =>
  highlightSegments(text, options)
    .filter((segment) => segment.kind)
    .map((segment) => [segment.kind, segment.text]);

describe('publicationText', () => {
  it('converte o HTML importado em texto e junta as linhas vazias', () => {
    expect(
      publicationText('<p>Intimação</p><p></p><p>Prazo: <b>15 dias</b></p><script>alert(1)</script>'),
    ).toBe('Intimação\n\nPrazo: 15 dias');
    expect(publicationText('Linha 1  \r\n\r\n\r\nLinha 2')).toBe('Linha 1\n\nLinha 2');
  });

  it('sem etiqueta de bloco, também mostra o texto em vez do código', () => {
    // A limpeza do servidor guarda os sinais escapados, mesmo no texto puro.
    expect(publicationText('Autor: SILVA &amp; CIA LTDA. Valor &lt; R$ 10 &quot;sic&quot;')).toBe(
      'Autor: SILVA & CIA LTDA. Valor < R$ 10 "sic"',
    );
    expect(
      publicationText('<b>Intimação</b> de <strong>SILVA &amp; CIA</strong>: <em>prazo</em> de 15 dias'),
    ).toBe('Intimação de SILVA & CIA: prazo de 15 dias');
    expect(publicationText('Veja <a href="https://exemplo.com.br" target="_blank">o edital</a>')).toBe(
      'Veja o edital',
    );
    expect(publicationText('Despacho:<blockquote>Defiro.</blockquote>Intime-se.')).toBe(
      'Despacho:Defiro.\nIntime-se.',
    );
    // O que parece etiqueta mas é texto continua: e-mail, comparação e lacuna.
    expect(publicationText('Envie a <cartorio@exemplo.com.br> &amp; aguarde; valor <a definir>')).toBe(
      'Envie a <cartorio@exemplo.com.br> & aguarde; valor <a definir>',
    );
    expect(publicationText('Silva & Cia, 5 < 10')).toBe('Silva & Cia, 5 < 10');
  });

  it('as células da tabela não ficam coladas', () => {
    expect(publicationText('<tr><th>Autor</th><td>SILVA</td></tr><tr><td>Réu</td><td>LIMA</td></tr>')).toBe(
      'Autor SILVA\nRéu LIMA',
    );
  });
});

describe('highlightSegments', () => {
  const text =
    'Intimação: manifeste-se no prazo de 15 (quinze) dias úteis. Audiência em 10/12/2026 às 14h30; sentença de 3 de novembro de 2026.';

  it('destaca os prazos e as datas que as regras de sugestão leem, sem perder o texto', () => {
    expect(marked(text, { rules: true })).toEqual([
      ['deadline', 'prazo de 15 (quinze) dias úteis'],
      ['date', '10/12/2026 às 14h30'],
      ['date', '3 de novembro de 2026'],
    ]);
    expect(
      highlightSegments(text, { rules: true })
        .map((segment) => segment.text)
        .join(''),
    ).toBe(text);
    expect(marked('No prazo legal de cinco dias corridos.', { rules: true })).toEqual([
      ['deadline', 'prazo legal de cinco dias corridos'],
    ]);
    // As outras redações que as regras do servidor reconhecem: número por extenso antes do algarismo, compostos, qualificação do
    // prazo e a contagem escrita depois de "dias".
    for (const phrase of [
      'prazo de quinze (15) dias',
      'prazo de vinte e cinco dias',
      'prazo improrrogável de 15 dias',
      'prazo comum e improrrogável de até 15 (quinze) dias úteis',
      'prazo de 10 (dez) dias, contados em dias corridos',
      'prazo de 10 dias (corridos)',
      'prazo de 10 dias - corridos',
      'prazo de 10 dias contínuos',
      'prazo de 10 dias consecutivos',
    ])
      expect(marked(`Manifeste-se no ${phrase}, sob pena de preclusão.`, { rules: true })).toEqual([
        ['deadline', phrase],
      ]);
    // O horário entra no destaque quando vem logo depois da data, com o dia da semana ou "no horário das" no meio.
    expect(
      marked(
        'Audiência em 10/03/2027 (quarta-feira), às 14h00; perícia em 11/03/2027 no horário das 14:30. Retorno em 12/03/2027, na sala 12: 2º andar.',
        { rules: true },
      ),
    ).toEqual([
      ['date', '10/03/2027 (quarta-feira), às 14h00'],
      ['date', '11/03/2027 no horário das 14:30'],
      ['date', '12/03/2027'],
    ]);
    // Duração e antecedência não são o horário da audiência.
    for (const rest of [
      ', comparecer com 1 hora de antecedência, às 14h30',
      ', comparecendo a parte 1 hora e 30 minutos antes do horário marcado',
      ' (sala com 2 horas reservadas), às 14h',
    ])
      expect(marked(`Audiência em 10/03/2027${rest}.`, { rules: true })).toEqual([['date', '10/03/2027']]);
    // "Prazo de manifestação" não diz quantos dias: não é um prazo contável.
    expect(marked('Aguarde o prazo de manifestação.', { rules: true })).toEqual([]);
  });

  it('destaca o termo pesquisado na lista, sem diferenciar maiúsculas, e respeita a escolha de esconder os demais', () => {
    expect(marked(text, { query: 'INTIMAÇÃO', rules: false })).toEqual([['match', 'Intimação']]);
    // Caracteres especiais da busca valem como texto.
    expect(marked('Valor (R$ 1.000,00) em 10/12/2026.', { query: '(R$', rules: false })).toEqual([
      ['match', '(R$'],
    ]);
    // Termo dentro de um prazo já destacado: fica o destaque que começa antes.
    expect(marked(text, { query: '15', rules: true })[0]).toEqual([
      'deadline',
      'prazo de 15 (quinze) dias úteis',
    ]);
    expect(marked(text, { query: 'a', rules: false })).toEqual([]);
  });
});
