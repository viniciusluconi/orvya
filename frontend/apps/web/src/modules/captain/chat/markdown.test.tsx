import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { MessageResponse } from '@/components/ai-elements/message';
import { markdownToHtml, markdownToText, parseInline, safeHref } from './markdown';

afterEach(cleanup);

const ANSWER = [
  '## Prazos da semana',
  '',
  '**Atenção:** o prazo de *contestação* vence em `23/03/2026`.',
  '',
  '1. Protocolar a peça',
  '   - conferir a procuração',
  '2. Avisar o cliente',
  '',
  '| Processo | Vencimento |',
  '|---|---:|',
  '| 0001 | 23/03 |',
  '',
  '> Fundamento: CPC, art. 219',
  '',
  '```',
  '<script>alert(1)</script>',
  '```',
  '',
  '---',
  '[site](https://orvya.net) e [ruim](javascript:alert(1)) <b>x</b>',
].join('\n');

describe('Markdown das respostas do Assistente', () => {
  it('vira HTML escapado para a minuta, sem links perigosos', () => {
    const html = markdownToHtml(ANSWER);
    expect(html).toContain('<h2>Prazos da semana</h2>');
    expect(html).toContain(
      '<p><strong>Atenção:</strong> o prazo de <em>contestação</em> vence em <code>23/03/2026</code>.</p>',
    );
    expect(html).toContain(
      '<ol><li><p>Protocolar a peça</p><ul><li><p>conferir a procuração</p></li></ul></li><li><p>Avisar o cliente</p></li></ol>',
    );
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect([...doc.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual([
      'Processo',
      'Vencimento',
    ]);
    expect([...doc.querySelectorAll('tbody td')].map((cell) => cell.textContent)).toEqual(['0001', '23/03']);
    expect(html).toContain('<blockquote><p>Fundamento: CPC, art. 219</p></blockquote>');
    expect(html).toContain('<pre><code>&lt;script&gt;alert(1)&lt;/script&gt;</code></pre>');
    expect(html).toContain('<hr>');
    expect(html).toContain('<a href="https://orvya.net">site</a>');
    expect(html).not.toContain('javascript:alert(1)"');
    expect(html).toContain('[ruim](javascript:alert(1)) &lt;b&gt;x&lt;/b&gt;');
  });

  it('aceita só web, e-mail e páginas do app como destino de link', () => {
    expect(safeHref('https://orvya.net/ajuda')).toBe('https://orvya.net/ajuda');
    expect(safeHref('mailto:contato@example.test')).toBe('mailto:contato@example.test');
    expect(safeHref('/app/matters/m1')).toBe('/app/matters/m1');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('//evil.example/app')).toBeNull();
    expect(safeHref('data:text/html,oi')).toBeNull();
  });

  it('não confunde sublinhados de nomes com itálico e deixa marcação sem fecho como texto (resposta pela metade)', () => {
    expect(parseInline('arquivo_final_v2 e _itálico_')).toEqual([
      { t: 'text', v: 'arquivo_final_v2 e ' },
      { t: 'em', c: [{ t: 'text', v: 'itálico' }] },
    ]);
    expect(parseInline('**negrito sem fim')).toEqual([{ t: 'text', v: '**negrito sem fim' }]);
    expect(parseInline('5 * 3 * 2')).toEqual([{ t: 'text', v: '5 * 3 * 2' }]);
  });

  it('na tela (MessageResponse): link interno pelo roteador, externo em nova aba, tabela e imagem sem baixar', () => {
    render(
      <MemoryRouter>
        <MessageResponse mode="static">
          {
            'Veja [o processo](/app/matters/m1), [a ajuda](https://orvya.net/ajuda) e [isto](javascript:alert(1)).\n\n![gráfico](https://example.test/x.png)\n\n| Prazo | Dia |\n|---|---|\n| Contestação | 23/03 |'
          }
        </MessageResponse>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'o processo' }).getAttribute('href')).toBe('/app/matters/m1');
    const external = screen.getByRole('link', { name: 'a ajuda' });
    expect(external.getAttribute('target')).toBe('_blank');
    expect(external.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.queryByRole('link', { name: 'isto' })).toBeNull();
    expect(screen.getByText('isto')).toBeTruthy();
    // Imagem de uma resposta nunca é baixada (levaria dados para fora): fica o texto alternativo.
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('[gráfico]')).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Prazo' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'Contestação' })).toBeTruthy();
  });

  it('copia como texto corrido, sem a marcação', () => {
    expect(markdownToText('# Notificação\n\nPrezado **cliente**,\n\n- item um\n- item dois')).toBe(
      'Notificação\n\nPrezado cliente,\n\n• item um\n• item dois',
    );
  });
});
