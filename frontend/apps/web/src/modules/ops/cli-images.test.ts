import { expect, it } from 'vitest';
import { findCliImages } from './cli-images';

it('reconhece saídas locais do Codex, URLs assinadas e links Markdown de imagens', () => {
  const found = findCliImages('Imagem: /root/.codex/generated/imagem.png\n' +
    '[Resultado](sandbox:/mnt/data/arte.webp)\n' +
    '![Imagem](https://cdn.example/render?id=123)\n' +
    'https://cdn.example/photo.jpg?signature=abc&size=200\n' +
    'Veja ./output/chart.png e ~/Downloads/referencia.gif');
  expect(found.map((image) => image.source)).toEqual(expect.arrayContaining([
    '/root/.codex/generated/imagem.png', '/mnt/data/arte.webp', 'https://cdn.example/render?id=123',
    'https://cdn.example/photo.jpg?signature=abc&size=200', './output/chart.png', '~/Downloads/referencia.gif',
  ]));
  expect(found.filter((image) => image.remote)).toHaveLength(2);
});

it('deduplica imagens e ignora protocolos ativos, credenciais e texto sem imagem', () => {
  expect(findCliImages('/tmp/image.png /tmp/image.png')).toHaveLength(1);
  expect(findCliImages('javascript:alert(1) https://user:secret@example.com/image.png https://example.com/guide.html arquivo.txt')).toEqual([]);
});

it('não carrega URLs de autenticação ou páginas sem extensão como imagens', () => {
  expect(findCliImages('https://auth.example/login?token=secret https://example.com/')).toEqual([]);
  expect(findCliImages('![Imagem](https://example.com/render?id=1)')).toHaveLength(1);
});

it('preserva espaços em links locais e caminhos file:// codificados', () => {
  const sources = findCliImages('[Imagem](</root/minha imagem.png>) file:///tmp/minha%20imagem.jpg').map((image) => image.source);
  expect(sources).toContain('/root/minha imagem.png');
  expect(sources).toContain('/tmp/minha imagem.jpg');
  expect(sources).toHaveLength(2);
});
