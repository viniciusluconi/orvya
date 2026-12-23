/* eslint-disable no-restricted-syntax -- as cores aqui são dados dos textos lidos, não do visual do app */
import {
  editableToHtml,
  hasFormat,
  htmlToBlocks,
  htmlToEditable,
  htmlToLines,
  htmlToText,
  isEmptyHtml,
  parseHtml,
  sameEditable,
  textToHtml,
  updateEditable,
  type HtmlElement,
  type HtmlNode,
  type TextBlock,
} from './html';

/** Escreve a árvore de volta, para comparar a estrutura de uma vez. */
const outline = (nodes: HtmlNode[]): string =>
  nodes
    .map((node) =>
      node.type === 'text' ? node.text : `<${node.tag}>${outline(node.children)}</${node.tag}>`,
    )
    .join('');
const shape = (html: string) => outline(parseHtml(html));
const element = (html: string) => parseHtml(html)[0] as HtmlElement;
const depth = (nodes: HtmlNode[]): number =>
  nodes.reduce((most, node) => Math.max(most, node.type === 'text' ? 0 : 1 + depth(node.children)), 0);

describe('leitura do HTML', () => {
  test('reconhece as tags que o servidor grava e junta as equivalentes', () => {
    expect(shape('<p><b>a</b><i>b</i><u>c</u><s>d</s><strong>e</strong><em>f</em></p>')).toBe(
      '<p><strong>a</strong><em>b</em><u>c</u><s>d</s><strong>e</strong><em>f</em></p>',
    );
    expect(shape('<H2 class="x">Título</H2><hr /><blockquote><p>x</p></blockquote>')).toBe(
      '<h2>Título</h2><hr></hr><blockquote><p>x</p></blockquote>',
    );
    expect(shape('<ol><li><p>a</p><ul><li><p>b</p></li></ul></li></ol>')).toBe(
      '<ol><li><p>a</p><ul><li><p>b</p></li></ul></li></ol>',
    );
  });

  test('tabela perde só as divisões internas', () => {
    expect(
      shape('<table><thead><tr><th>A</th></tr></thead>\n<tbody><tr><td>1</td></tr></tbody></table>'),
    ).toBe('<table><tr><th>A</th></tr><tr><td>1</td></tr></table>');
  });

  test.each([
    ['&lt;b&gt; &amp;lt; &quot;&apos;', '<b> &lt; "\''],
    ['Peti&ccedil;&atilde;o &Eacute;', 'Petição É'],
    ['&#65;&#x42;&#X43;&#128512;', 'ABC😀'],
    ['&#150;&#147;', '–“'],
    ['&#0;&#xD800;&#x110000;&#99999999;', '\ufffd\ufffd\ufffd\ufffd'],
    ['&naoexiste; & &; &# &#x; AT&T', '&naoexiste; & &; &# &#x; AT&T'],
    ['a&nbsp;b', 'a\u00a0b'],
    ['&constructor;', '&constructor;'],
  ])('decodifica %s', (html, text) => {
    expect(parseHtml(html)).toEqual([{ type: 'text', text }]);
  });

  test('lê só as cores, os alinhamentos e os estilos permitidos', () => {
    expect(element('<p style="text-align: Center; COLOR:#F00; position:fixed">x</p>')).toMatchObject({
      align: 'center',
      color: '#f00',
    });
    expect(
      element('<span style="color: rgb(1, 2, 300); background-color:rgba(0,0,0,.5)">x</span>'),
    ).toMatchObject({
      color: 'rgb(1, 2, 255)',
      background: 'rgba(0, 0, 0, 0.5)',
    });
    for (const color of ['red', '#12', '#12345', 'rgb(', 'rgb(a,b,c)', 'url(x)', 'var(--x)', 'expression(1)'])
      expect(element(`<span style="color:${color}">x</span>`).color).toBeUndefined();
    expect(element(`<p style='text-align:center'>x</p>`).align).toBe('center');
    expect(element('<p style=text-align:right>x</p>').align).toBe('right');
  });

  test.each([
    ['https://exemplo.com.br/a?b=1&amp;c=2', 'https://exemplo.com.br/a?b=1&c=2'],
    ['HTTP://exemplo.com.br', 'http://exemplo.com.br'],
    [' mailto:a@b.com ', 'mailto:a@b.com'],
    ['tel:+5511999990000', 'tel:+5511999990000'],
  ])('aceita o link %s', (href, expected) => {
    expect(element(`<a href="${href}">x</a>`).href).toBe(expected);
  });

  test.each([
    'javascript:alert(1)',
    'java\nscript:alert(1)',
    ' &#106;avascript:alert(1)',
    'data:text/html,x',
    'file:///etc/passwd',
    'orvya://tela',
    '//exemplo.com',
    '/app/contatos',
    'www.exemplo.com',
    'https://',
    'mailto:',
    'http:///x',
    '',
  ])('recusa o link %j e mantém o texto', (href) => {
    const link = element(`<a href="${href}">texto</a>`);
    expect(link.href).toBeUndefined();
    expect(outline(link.children)).toBe('texto');
  });

  test('o conteúdo que não é texto sai', () => {
    expect(
      shape(
        'a<script>alert("<p>x</p>")</script>b<style>p{}</style>c<!-- <p>oculto</p> -->d<svg><text>x</text></svg>e<title>t</title>f<svg/>g',
      ),
    ).toBe('abcdefg');
    expect(shape('a<SCRIPT src=x>1</sCript >b')).toBe('ab');
    expect(shape('a<script>sem fim <p>b</p>')).toBe('a');
    expect(shape('a<!-- sem fim <p>b</p>')).toBe('a');
    expect(shape('<!doctype html><html><head><title>x</title></head><body><p>a</p></body></html>')).toBe(
      '<p>a</p>',
    );
  });

  test('tags desconhecidas somem e o texto fica', () => {
    expect(shape('<p>H<sub>2</sub>O <img src=x onerror=alert(1)> <font color=red>x</font></p>')).toBe(
      '<p>H2O  x</p>',
    );
    expect(shape('<constructor>a</constructor><hasOwnProperty>b')).toBe('ab');
  });

  test('fecha o que ficou aberto, como o navegador', () => {
    expect(shape('<p>a<p>b')).toBe('<p>a</p><p>b</p>');
    expect(shape('<p>a<ul><li>b<li>c</ul>d')).toBe('<p>a</p><ul><li>b</li><li>c</li></ul>d');
    expect(shape('<table><tr><td>a<td>b<tr><td>c</table>d')).toBe(
      '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>d',
    );
    expect(shape('<b>a<i>b</b>c</i>')).toBe('<strong>a<em>b</em></strong>c');
    expect(shape('<b><p>a</b>b</p>c')).toBe('<strong><p>a</p></strong>bc');
    expect(shape('</p></b></table>a</br>b')).toBe('a<br></br>b');
    expect(shape('<h1>a</h2>b')).toBe('<h1>a</h1>b');
  });

  test('uma tag de texto fechada numa célula ou num item não fecha a de fora', () => {
    expect(shape('<b><ul><li>a</b>b</li></ul></b>c')).toBe('<strong><ul><li>ab</li></ul></strong>c');
  });

  test('conteúdo solto em lista e tabela ganha item e célula', () => {
    expect(shape('<ul>a<li>b</li><ul><li>c</li></ul></ul>')).toBe(
      '<ul><li>a</li><li>b<ul><li>c</li></ul></li></ul>',
    );
    expect(shape('<table>a<tr>b<td>c</td></tr></table>')).toBe(
      '<table><tr><td>a</td></tr><tr><td>b</td><td>c</td></tr></table>',
    );
    expect(shape('<table><td>a</td></table>')).toBe('<table><tr><td>a</td></tr></table>');
    expect(shape('<tr><td>a</td></tr>')).toBe('<div><div>a</div></div>');
  });

  test('o "<" do próprio texto continua texto', () => {
    expect(shape('prazo < 5 dias e <3 <> </ >')).toBe('prazo < 5 dias e <3 <> </ >');
  });

  test('tag cortada no fim e aspas perdidas não travam', () => {
    expect(shape('<p>a</p><p sty')).toBe('<p>a</p>');
    expect(shape('<p>a</p><a href="x>b')).toBe('<p>a</p>');
    expect(shape(`<p it's>a</p>`)).toBe('<p>a</p>');
    expect(element('<a title="a > b" href="https://x.com">y</a>').href).toBe('https://x.com');
    expect(shape('<')).toBe('<');
    expect(shape('</')).toBe('</');
  });

  test.each([
    ['tags abertas sem fim', '<div>'.repeat(200_000)],
    ['listas sem fim', '<ul><li>'.repeat(100_000)],
    ['tabelas sem fim', '<table><tr><td>'.repeat(60_000)],
    ['formatação sem fim', '<b><i>'.repeat(100_000) + 'x'],
    ['fechamentos soltos', '</p></b></li>'.repeat(80_000)],
    ['só "<"', '<'.repeat(500_000)],
    ['só "<a "', '<a '.repeat(200_000)],
    ['aspas alternadas', '<a href="\'<a href=\'"'.repeat(50_000)],
    ['comentários abertos', '<!--'.repeat(200_000)],
    ['scripts abertos', '<script>'.repeat(100_000)],
    ['scripts seguidos', '<script></script>'.repeat(50_000)],
    ['só "&"', '&'.repeat(500_000)],
    ['só espaços', `<p>${' '.repeat(500_000)}</p>`],
    ['atributo enorme', `<p style="${'color:'.repeat(100_000)}">x</p>`],
    ['nome enorme', `<${'a'.repeat(500_000)}>x`],
    ['muitas quebras', '<p>' + 'a<br>'.repeat(100_000)],
    ['muitos trechos', '<p>' + '<b>a</b> b '.repeat(50_000)],
    [
      'células que se cobrem',
      '<table>' + '<tr><td colspan=999 rowspan=999>a</td></tr>'.repeat(300) + '</table>',
    ],
  ])(
    '%s termina rápido e com profundidade limitada',
    (_, html) => {
      const started = Date.now();
      expect(depth(parseHtml(html))).toBeLessThan(70);
      htmlToText(html);
      editableToHtml(htmlToEditable(html));
      // O normal é bem menos de um segundo; a folga evita falha em máquina ocupada e ainda acusa um custo que explode.
      expect(Date.now() - started).toBeLessThan(15_000);
    },
    30_000,
  );

  test('entradas embaralhadas nunca quebram', () => {
    const parts =
      '<p>|</p>|<b>|</b>|<ul>|<li>|</li>|</ul>|<ol>|</ol>|<table>|<tr>|<td rowspan=3>|</td>|</table>|<br>|<h2>|</h1>|<a href="https://a.b">|</a>|<blockquote>|</blockquote>|<|>|"|&|&amp;|&#x1F600;|texto| |\n|- |1. |<!--|-->|<pre>|<script>|</script>|<span style="color:#fff">|</span>'.split(
        '|',
      );
    let seed = 7;
    const random = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
    for (let round = 0; round < 3000; round++) {
      const html = Array.from({ length: 1 + random(24) }, () => parts[random(parts.length)]).join('');
      const check = (nodes: HtmlNode[], parent?: string) => {
        for (const node of nodes) {
          const tag = node.type === 'text' ? '#' : node.tag;
          if (parent === 'ul' || parent === 'ol') expect(tag).toBe('li');
          if (parent === 'table') expect(tag).toBe('tr');
          if (parent === 'tr') expect(['td', 'th']).toContain(tag);
          if (node.type === 'element') check(node.children, node.tag);
        }
      };
      check(parseHtml(html));
      // A primeira passada tira o que se perde (e os espaços de `pre`); daí em diante nada muda.
      const saved = editableToHtml(htmlToEditable(editableToHtml(htmlToEditable(html))));
      const again = htmlToEditable(saved);
      expect(again.lossy).toBe(false);
      expect(editableToHtml(again)).toBe(saved);
    }
  });
});

describe('blocos', () => {
  test('a formatação de fora vale para o que está dentro', () => {
    expect(
      htmlToBlocks(
        '<div style="text-align:right;color:#111111">a<p style="text-align:left"><b>b<i>c</i></b></p><span style="background-color:#eeeeee">d</span></div>',
      ),
    ).toEqual([
      { kind: 'text', tag: 'div', align: 'right', runs: [{ text: 'a', color: '#111111' }] },
      {
        kind: 'text',
        tag: 'p',
        runs: [
          { text: 'b', color: '#111111', bold: true },
          { text: 'c', color: '#111111', bold: true, italic: true },
        ],
      },
      {
        kind: 'text',
        tag: 'div',
        align: 'right',
        runs: [{ text: 'd', color: '#111111', background: '#eeeeee' }],
      },
    ]);
  });

  test('os espaços seguem as regras do HTML', () => {
    expect(htmlToBlocks('<p>\n  a \n <b> b</b> <br> c&nbsp; </p>\n\n<div> </div>')).toEqual([
      { kind: 'text', tag: 'p', runs: [{ text: 'a ' }, { text: 'b', bold: true }, { text: '\nc\u00a0' }] },
    ]);
    expect(htmlToBlocks('<pre>\n a\n  b</pre>')).toEqual([
      { kind: 'text', tag: 'pre', runs: [{ text: ' a\n  b' }] },
    ]);
  });

  test('marca-texto, código, riscado e link', () => {
    const [block] = htmlToBlocks(
      '<p><mark data-color="#ff0000" style="background-color:#ff0000">a</mark><mark>b</mark><code>c</code><s>d</s><a href="tel:190">e</a><a href="javascript:x">f</a></p>',
    ) as TextBlock[];
    expect(block.runs).toEqual([
      { text: 'a', highlight: true, background: '#ff0000' },
      { text: 'b', highlight: true },
      { text: 'c', code: true },
      { text: 'd', strike: true },
      { text: 'e', href: 'tel:190' },
      { text: 'f' },
    ]);
  });

  test('itens fora de lista formam uma lista', () => {
    expect(htmlToBlocks('<li>a</li> <li>b</li><p>c</p><li>d</li>')).toMatchObject([
      { kind: 'list', ordered: false, items: [[{ runs: [{ text: 'a' }] }], [{ runs: [{ text: 'b' }] }]] },
      { kind: 'text' },
      { kind: 'list', items: [[{ runs: [{ text: 'd' }] }]] },
    ]);
  });

  test('a tabela fica alinhada mesmo com células unidas e linhas curtas', () => {
    const [table] = htmlToBlocks(
      '<table><tr><th rowspan="2">A</th><th colspan="2">B</th></tr><tr><td>C</td><td>D</td></tr><tr><td>E</td></tr></table>',
    );
    expect(table).toMatchObject({
      kind: 'table',
      columns: 3,
      rows: [
        [
          { header: true, span: 1 },
          { header: true, span: 2 },
        ],
        [{ span: 1, blocks: [] }, { span: 1 }, { span: 1 }],
        [{ span: 1 }, { span: 2, blocks: [] }],
      ],
    });
  });
});

describe('texto puro', () => {
  test('resume em uma linha, sem colar os parágrafos', () => {
    expect(
      htmlToText(
        '<h2>Título</h2><p>Primeiro<br />segundo</p><ul><li>a</li><li>b</li></ul><p></p><p>fim &amp; ok</p>',
      ),
    ).toBe('Título Primeiro segundo a b fim & ok');
    expect(htmlToText('<table><tr><td>a</td><td>b</td></tr></table>')).toBe('a b');
    expect(htmlToText(null)).toBe('');
    expect(htmlToText('texto solto')).toBe('texto solto');
  });

  test('separa em linhas', () => {
    expect(htmlToLines('<p><b>Juntada</b></p><p>Petição<br>Movimentado por: Ana</p><p>&nbsp;</p>')).toEqual([
      'Juntada',
      'Petição',
      'Movimentado por: Ana',
    ]);
  });

  test.each([
    '',
    null,
    undefined,
    '<p></p>',
    '<p> <br />&nbsp;</p>',
    '<ul><li></li></ul>',
    '<hr />',
    '<script>x</script>',
  ])('%j é vazio', (html) => expect(isEmptyHtml(html)).toBe(true));
  test('com uma letra já não é vazio', () => expect(isEmptyHtml('<p><b>a</b></p>')).toBe(false));
});

describe('textToHtml', () => {
  test.each([
    ['', ''],
    [' \n\n ', ''],
    ['Olá', '<p>Olá</p>'],
    ['a\nb\r\n\r\nc', '<p>a</p><p>b</p><p></p><p>c</p>'],
    ['a < b & "c" > d', '<p>a &lt; b &amp; "c" &gt; d</p>'],
    ['<script>x</script>', '<p>&lt;script&gt;x&lt;/script&gt;</p>'],
    ['- a\n* b\n• c\nd', '<ul><li><p>a</p></li><li><p>b</p></li><li><p>c</p></li></ul><p>d</p>'],
    ['1. a\n2) b\n4. c', '<ol><li><p>a</p></li><li><p>b</p></li></ol><p>4. c</p>'],
    ['1. a\n1. b', '<ol><li><p>a</p></li></ol><ol><li><p>b</p></li></ol>'],
    ['- a\n1. b', '<ul><li><p>a</p></li></ul><ol><li><p>b</p></li></ol>'],
    ['3. Dos pedidos', '<p>3. Dos pedidos</p>'],
    ['-a\n1.a\n10 a\n2026. a', '<p>-a</p><p>1.a</p><p>10 a</p><p>2026. a</p>'],
    ['- ', ''],
    ['a\u0000\u0007b', '<p>ab</p>'],
  ])('%j', (text, html) => {
    expect(textToHtml(text)).toBe(html);
  });
});

describe('edição como texto simples', () => {
  // O que o servidor grava para textos feitos no editor do web.
  const SAVED = [
    '<p>Uma linha</p>',
    '<p>Primeiro</p><p>Segundo</p><p></p><p>Quarto</p>',
    '<p></p><p>a</p><p></p>',
    '<p>Linha<br />de baixo<br /><br />outra<br /></p>',
    '<p>Com <strong>negrito</strong>, <em>itálico</em> e <u>sublinhado</u></p>',
    '<p><strong>a<em>b<u>c</u></em></strong><em>d</em></p>',
    '<p><strong>a<br />b</strong></p>',
    '<ul><li><p>a</p></li><li><p><strong>b</strong></p></li></ul><p></p>',
    '<ol><li><p>a</p></li><li><p>b<br />c</p></li></ol><ul><li><p>d</p></li></ul>',
    '<ol><li><p>a</p></li></ol><ol><li><p>b</p></li></ol>',
    '<ul><li><p>- a</p></li><li><p>1. b</p></li><li><p></p></li></ul>',
    '<p>- não é lista</p><p>1. nem aqui</p><ol><li><p>a</p></li></ol><p>2. continua texto</p>',
    '<p>a &lt;b&gt; &amp;amp; "aspas" \u00a0 😀</p>',
    '<p>\u00a0</p><p>x</p>',
  ];

  test.each(SAVED)('%s volta igual', (html) => {
    const editable = htmlToEditable(html);
    expect(editable.lossy).toBe(false);
    expect(editableToHtml(editable)).toBe(html);
  });

  test.each(SAVED)('digitar e apagar em %s volta igual', (html) => {
    const editable = htmlToEditable(html);
    for (let at = 0; at <= editable.text.length; at++) {
      const typed = updateEditable(editable, `${editable.text.slice(0, at)}§${editable.text.slice(at)}`);
      const undone = updateEditable(typed, editable.text);
      expect(sameEditable(undone, editable)).toBe(true);
      expect(editableToHtml(undone)).toBe(html);
    }
  });

  test('o texto do campo é o que a pessoa lê', () => {
    expect(
      htmlToEditable('<p>a</p><p>b<br />c</p><ul><li><p>d</p></li></ul><ol><li>e</li><li>f</li></ol>').text,
    ).toBe('a\nb\nc\n- d\n1. e\n2. f');
    expect(htmlToEditable('solto <div>em blocos</div>').text).toBe('solto\nem blocos');
  });

  test.each([
    ['cor', '<p><span style="color:#ff0000">a</span></p>'],
    ['cor de fundo', '<p style="background-color:#ff0000">a</p>'],
    ['marca-texto', '<p><mark>a</mark></p>'],
    ['alinhamento', '<p style="text-align:center">a</p>'],
    ['título', '<h2>a</h2>'],
    ['link', '<p><a href="https://a.b">a</a></p>'],
    ['link que o app não abre', '<p><a href="www.a.b">a</a></p>'],
    ['riscado', '<p><s>a</s></p>'],
    ['citação', '<blockquote><p>a</p></blockquote>'],
    ['tabela', '<table><tr><td>a</td></tr></table>'],
    ['linha divisória', '<p>a</p><hr />'],
    ['lista dentro de lista', '<ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul>'],
    ['item com dois parágrafos', '<ul><li><p>a</p><p>b</p></li></ul>'],
  ])('%s não cabe no texto simples', (_, html) => {
    expect(htmlToEditable(html).lossy).toBe(true);
  });

  test.each([
    '',
    null,
    '<p style="text-align:left">a</p>',
    '<p><span>a</span></p>',
    '<div>a</div>',
    '<b>a</b>',
  ])('%j cabe no texto simples', (html) => expect(htmlToEditable(html).lossy).toBe(false));

  test('o texto simples de um conteúdo complexo guarda todo o texto, as listas e o negrito', () => {
    const { text, marks } = htmlToEditable(
      '<h2 style="text-align:center">Resumo</h2><p><b>Nota</b> <a href="https://a.b">site</a></p><ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul><blockquote><p>c</p></blockquote><table><tr><th>D</th><th>E</th></tr></table>',
    );
    expect(text).toBe('Resumo\nNota site\n- a\n- b\nc\nD | E');
    expect(editableToHtml({ text, marks })).toBe(
      '<p>Resumo</p><p><strong>Nota</strong> site</p><ul><li><p>a</p></li><li><p>b</p></li></ul><p>c</p><p>D | E</p>',
    );
  });

  const edit = (html: string, change: (text: string) => string) => {
    const editable = htmlToEditable(html);
    return editableToHtml(updateEditable(editable, change(editable.text)));
  };

  test('alterar um trecho mantém a formatação do resto', () => {
    const html = '<p>O <strong>prazo</strong> vence<br />hoje</p>';
    expect(edit(html, (text) => text.replace('vence', 'terminou'))).toBe(
      '<p>O <strong>prazo</strong> terminou<br />hoje</p>',
    );
    expect(edit(html, (text) => text.replace('prazo', 'prazzo'))).toBe(
      '<p>O <strong>prazzo</strong> vence<br />hoje</p>',
    );
    expect(edit(html, (text) => text.replace('prazo', 'limite'))).toBe(
      '<p>O <strong>limite</strong> vence<br />hoje</p>',
    );
    expect(edit(html, (text) => text.replace('prazo', 'prazo final'))).toBe(
      '<p>O <strong>prazo</strong> final vence<br />hoje</p>',
    );
    expect(edit('<p><strong>Título</strong></p>', (text) => `${text}\nTexto`)).toBe(
      '<p><strong>Título</strong></p><p>Texto</p>',
    );
  });

  test('listas crescem, encolhem e acabam pelo texto', () => {
    const html = '<ul><li><p>a</p></li></ul>';
    expect(edit(html, (text) => `${text}\n- b`)).toBe('<ul><li><p>a</p></li><li><p>b</p></li></ul>');
    expect(edit(html, (text) => text.slice(2))).toBe('<p>a</p>');
    expect(edit('<p>- a</p>', () => 'a')).toBe('<p>a</p>');
    expect(edit(html, () => '')).toBe('');
  });

  test('emojis não se partem entre trechos', () => {
    expect(edit('<p>a<strong>😀</strong></p>', (text) => text.replace('😀', '😁'))).toBe(
      '<p>a<strong>😁</strong></p>',
    );
    expect(edit('<p>😀<strong>😀</strong></p>', () => '😀😁😀')).toBe('<p>😀😁<strong>😀</strong></p>');
  });

  test('avisa quando há formatação escondida', () => {
    expect(hasFormat(htmlToEditable('<p>a<b>b</b></p>'))).toBe(true);
    expect(hasFormat(htmlToEditable('<p>- a<br />b</p>'))).toBe(false);
  });
});
