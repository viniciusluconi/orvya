import { channelIn } from './find';

test('reconhece telefone e e-mail completos', () => {
  expect(channelIn('(11) 98765-4321')).toEqual({ phone: '11987654321' });
  expect(channelIn('+55 11 98765-4321')).toEqual({ phone: '11987654321' });
  expect(channelIn('011 3232-1010')).toEqual({ phone: '1132321010' });
  expect(channelIn('3232-1010')).toEqual({ phone: '32321010' });
  expect(channelIn('ana@exemplo.com.br')).toEqual({ email: 'ana@exemplo.com.br' });
});

test('nome, número curto, CNPJ e número de processo não são telefone', () => {
  for (const term of ['', 'Ana Lima', '1234', '11.222.333/0001-81', '1000001-11.2026.8.26.0100', 'ana@'])
    expect(channelIn(term)).toBeNull();
});
