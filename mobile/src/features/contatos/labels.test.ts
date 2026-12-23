import { addressLabel, documentLabel, matchText } from './labels';

const address = {
  zipCode: '01310-100',
  street: 'Av. Exemplo',
  number: '100',
  district: 'Centro',
  city: 'São Paulo',
  state: 'SP',
  country: 'Brasil',
};

test('endereço numa linha só, com o país apenas quando é outro', () => {
  expect(addressLabel(address)).toBe('Av. Exemplo, 100 · Centro · São Paulo/SP · CEP 01310-100');
  expect(addressLabel({ ...address, complement: 'ap. 12', country: 'Portugal' })).toBe(
    'Av. Exemplo, 100 - ap. 12 · Centro · São Paulo/SP · CEP 01310-100 · Portugal',
  );
});

test('o CPF vem antes do CNPJ', () => {
  expect(documentLabel({ cpf: '52998224725', cnpj: '11222333000181' })).toBe('529.982.247-25');
  expect(documentLabel({ cnpj: '11222333000181' })).toBe('11.222.333/0001-81');
  expect(documentLabel({})).toBe('');
  expect(documentLabel(null)).toBe('');
});

test('o que dois contatos têm de igual, numa frase', () => {
  expect(matchText(['phone'])).toBe('o mesmo telefone');
  expect(matchText(['document', 'email', 'phone'])).toBe(
    'o mesmo CPF/CNPJ, o mesmo e-mail e o mesmo telefone',
  );
});
