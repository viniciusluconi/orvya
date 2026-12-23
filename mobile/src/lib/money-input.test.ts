import { decimalToMoneyInput } from '@orvya/ui/masks';
import { readMoney } from './money-input';

/** Digita uma tecla por vez, como no aparelho: cada uma entra no fim do que a tela mostra. */
function type(keys: string, value: string | null = null) {
  let typed = decimalToMoneyInput(value);
  for (const key of keys) {
    const shown = decimalToMoneyInput(value);
    const text = key === '<' ? shown.slice(0, -1) : shown + key;
    const next = readMoney(text, shown, typed);
    if (next !== undefined) value = next;
    typed = text;
  }
  return value;
}
const paste = (text: string, over: string | null = null) => {
  const shown = decimalToMoneyInput(over);
  return readMoney(text, shown, shown);
};

test('a digitação entra como centavos, e apagar desfaz', () => {
  expect(type('150000')).toBe('1500.00');
  expect(type('5')).toBe('0.05');
  expect(type('150000<<')).toBe('15.00');
  expect(type('<', '1500.00')).toBe('150.00');
});

test('duas teclas antes de a tela responder continuam sendo digitação', () => {
  // O teclado já tem "15" e a tela ainda mostra o 0,01 da primeira tecla.
  expect(readMoney('15', '0,01', '1')).toBe('0.15');
  expect(readMoney('0,0150', '0,15', '0,015')).toBe('1.50');
  // Apagando depressa, o mesmo.
  expect(readMoney('1.500,', '150,00', '1.500,0')).toBe('15.00');
});

test.each([
  ['1500', '1500.00'],
  ['1.500', '1500.00'],
  ['1500,5', '1500.50'],
  ['1234.56', '1234.56'],
  ['R$ 1.234,56', '1234.56'],
  [' R$ 80,00\n', '80.00'],
  ['valor a combinar', null],
])('colar "%s" vale como reais', (text, value) => {
  expect(paste(text)).toBe(value);
});

test('colar no lugar de outro valor também vale como reais', () => {
  expect(paste('1200', '1500.00')).toBe('1200.00');
  expect(paste('2.000', '1500.00')).toBe('2000.00');
  // Mesmo quando o texto é o começo do valor que estava ali.
  expect(paste('1.500', '1500.00')).toBe('1500.00');
  // O campo já apagado mostra 0,00, e o texto entra depois dele.
  expect(paste('0,001500', '0.00')).toBe('1500.00');
});

test('trocar o valor inteiro por uma tecla recomeça a digitação; apagá-lo inteiro esvazia o campo', () => {
  expect(paste('7', '1500.00')).toBe('0.07');
  expect(paste('', '1500.00')).toBeNull();
});

test('o que não cabe no servidor não entra', () => {
  expect(type('99999999999999')).toBe('999999999999.99');
  expect(type('999999999999991')).toBe('999999999999.99');
  expect(paste('0001234-56.2026.8.26.0100')).toBeUndefined();
});
