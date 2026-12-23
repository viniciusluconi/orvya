import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { MaskedInput, masks, MoneyInput, pastedMoneyToDecimal, PercentInput } from '@orvya/ui';

afterEach(cleanup);
function Harness({ initial, allowNegative }: { initial: string | null; allowNegative?: boolean }) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <>
      <MoneyInput aria-label="Valor" allowNegative={allowNegative} value={value} onChange={setValue} />
      <output>{String(value)}</output>
    </>
  );
}

it('mostra e mantém o sinal de um saldo negativo ao editar', () => {
  render(<Harness initial="-500.00" allowNegative />);
  const input = screen.getByRole('textbox', { name: 'Valor' }) as HTMLInputElement;
  expect(input.value).toBe('-500,00');
  fireEvent.change(input, { target: { value: '-500,001' } });
  expect(input.value).toBe('-5.000,01');
  expect(screen.getByText('-5000.01')).toBeTruthy();
  fireEvent.change(input, { target: { value: '5.000,01' } });
  expect(screen.getByText('5000.01')).toBeTruthy();
});

it('continua sem sinal nos campos que só aceitam valores positivos', () => {
  render(<Harness initial={null} />);
  const input = screen.getByRole('textbox', { name: 'Valor' }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: '-1234' } });
  expect(input.value).toBe('12,34');
  expect(screen.getByText('12.34')).toBeTruthy();
});

it('mostra "R$" à frente dos valores e "%" nos percentuais', () => {
  render(
    <>
      <MoneyInput aria-label="Valor da causa" value="1500" onChange={() => undefined} />
      <PercentInput aria-label="Multa" value="2" onChange={() => undefined} />
    </>,
  );
  const money = screen.getByRole('textbox', { name: 'Valor da causa' }) as HTMLInputElement;
  expect(money.value).toBe('1.500,00');
  expect(money.closest('[data-slot="input-group"]')?.textContent).toBe('R$');
  const percent = screen.getByRole('textbox', { name: 'Multa' }) as HTMLInputElement;
  expect(percent.value).toBe('2,00');
  expect(percent.closest('[data-slot="input-group"]')?.textContent).toBe('%');
});

it('o valor colado sobre o campo vale como reais, não como centavos', () => {
  render(<Harness initial={null} />);
  const input = screen.getByRole('textbox', { name: 'Valor' }) as HTMLInputElement;
  fireEvent.paste(input, { clipboardData: { getData: () => '1500' } });
  expect(input.value).toBe('1.500,00');
  expect(screen.getByText('1500.00')).toBeTruthy();
  input.setSelectionRange(0, input.value.length);
  fireEvent.paste(input, { clipboardData: { getData: () => 'R$ 1.234,5' } });
  expect(input.value).toBe('1.234,50');
  expect(screen.getByText('1234.50')).toBeTruthy();
});

it('cola valor negativo só nos campos que aceitam sinal', () => {
  render(<Harness initial={null} allowNegative />);
  const input = screen.getByRole('textbox', { name: 'Valor' }) as HTMLInputElement;
  fireEvent.paste(input, { clipboardData: { getData: () => '-250' } });
  expect(input.value).toBe('-250,00');
  expect(screen.getByText('-250.00')).toBeTruthy();
});

it('interpreta separadores de milhar e decimais ao colar', () => {
  expect(pastedMoneyToDecimal('1500')).toBe('1500.00');
  expect(pastedMoneyToDecimal('1.500')).toBe('1500.00');
  expect(pastedMoneyToDecimal('1.500,5')).toBe('1500.50');
  expect(pastedMoneyToDecimal('1500.50')).toBe('1500.50');
  expect(pastedMoneyToDecimal('1,234.56')).toBe('1234.56');
  expect(pastedMoneyToDecimal('1.234.567')).toBe('1234567.00');
  expect(pastedMoneyToDecimal('R$ 0,99')).toBe('0.99');
  expect(pastedMoneyToDecimal('-80,00')).toBe('80.00');
  expect(pastedMoneyToDecimal('-80,00', true)).toBe('-80.00');
  expect(pastedMoneyToDecimal('sem número')).toBeNull();
});

it('telefone, CEP, CPF e CNPJ formatam ao digitar ou colar', () => {
  expect(masks.phone('4599998888')).toBe('(45) 9999-8888');
  expect(masks.phone('45999998888')).toBe('(45) 99999-8888');
  expect(masks.phone('+55 45 99999-8888')).toBe('(45) 99999-8888');
  expect(masks.phone('045 3333-4444')).toBe('(45) 3333-4444');
  expect(masks.phone('(55) 99999-8888')).toBe('(55) 99999-8888');
  expect(masks.cep('85800000')).toBe('85800-000');
  expect(masks.cpf('12345678909')).toBe('123.456.789-09');
  expect(masks.cnpj('11222333000181')).toBe('11.222.333/0001-81');
  expect(masks.cpfCnpj('11.222.333/0001-81')).toBe('11.222.333/0001-81');
});

it('CNPJ alfanumérico: aceita letras, passa a maiúsculas e só dígitos no fim', () => {
  expect(masks.cnpj('12abc34501de35')).toBe('12.ABC.345/01DE-35');
  expect(masks.cnpj('12.abc.345/01de-3x')).toBe('12.ABC.345/01DE-3');
  expect(masks.cnpj('12a')).toBe('12.A');
  // CPF ou CNPJ no mesmo campo: a primeira letra já mostra que é CNPJ.
  expect(masks.cpfCnpj('123456')).toBe('123.456');
  expect(masks.cpfCnpj('123.456A')).toBe('12.345.6A');
  render(<MaskedInput aria-label="CNPJ" mask="cnpj" value="12ABC34501DE35" onChange={() => {}} />);
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'CNPJ' });
  expect(field.value).toBe('12.ABC.345/01DE-35');
  // O teclado numérico do celular não tem letras.
  expect(field.inputMode).toBe('text');
});

it.each([
  ['CNPJ 11.222.333/0001-81', '11.222.333/0001-81'],
  ['CNPJ: 11.222.333/0001-81', '11.222.333/0001-81'],
  ['CNPJ nº 11.222.333/0001-81', '11.222.333/0001-81'],
  ['CPF/CNPJ: 11222333000181', '11.222.333/0001-81'],
  ['CNPJ11222333000181', '11.222.333/0001-81'],
  ['CNPJ11.222.333/0001-81', '11.222.333/0001-81'],
  ['Empresa Exemplo Ltda., CNPJ 11.222.333/0001-81, com sede', '11.222.333/0001-81'],
  ['CNPJ nº 12.abc.345/01de-35', '12.ABC.345/01DE-35'],
  ['CNPJ nº 12abc34501de35', '12.ABC.345/01DE-35'],
])('colar "%s" no campo de CNPJ deixa só o documento', (pasted, shown) => {
  expect(masks.cnpj(pasted)).toBe(shown);
  expect(masks.cpfCnpj(pasted)).toBe(shown);
});

it.each([
  'CPF 529.982.247-25',
  'CPF nº 529.982.247-25',
  'CPF: 52998224725',
  'CPF529.982.247-25',
  'Maria, 529.982.247-25',
])('colar "%s" no campo de CPF ou CNPJ deixa só o CPF', (pasted) =>
  expect(masks.cpfCnpj(pasted)).toBe('529.982.247-25'),
);

it('CNPJ alfanumérico que começa com as letras do rótulo pode ser digitado tecla a tecla ou colado', () => {
  for (const letters of ['CPF', 'CNPJ']) {
    const typed = `${letters}12345678`.slice(0, 12).padEnd(12, '0') + '99';
    let shown = '';
    for (const key of typed) shown = masks.cpfCnpj(shown + key);
    expect(shown.replace(/[^0-9A-Z]/g, '')).toBe(typed);
  }
  expect(masks.cnpj('CPF12345000131')).toBe('CP.F12.345/0001-31');
});

it('a máscara com DDI aceita + como primeira tecla sem truncar números de outros países', () => {
  function Phone() {
    const [value, setValue] = useState('11987654321');
    return <MaskedInput aria-label="Celular" mask="phoneWithDdi" value={value} onChange={setValue} />;
  }
  render(<Phone />);
  const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Celular' });
  expect(field.inputMode).toBe('tel');
  expect(field.value).toBe('(11) 98765-4321');
  fireEvent.change(field, { target: { value: '+' } });
  expect(field.value).toBe('+');
  fireEvent.change(field, { target: { value: '+44 20 7946 0123' } });
  expect(field.value).toBe('+442079460123');
  fireEvent.change(field, { target: { value: '5511987654321' } });
  expect(field.value).toBe('5511987654321');
});

it('exibe com pontuação o documento gravado só com dígitos', () => {
  render(<MaskedInput aria-label="CPF" mask="cpf" value="12345678909" onChange={() => undefined} />);
  expect((screen.getByRole('textbox', { name: 'CPF' }) as HTMLInputElement).value).toBe('123.456.789-09');
});
