import { describe, expect, it } from 'vitest';
import {
  cardFormSchema,
  cardPayload,
  detectCardBrand,
  expiryError,
  formatCardNumber,
  formatExpiry,
  isValidCardNumber,
  parseExpiry,
} from './card';

describe('cartão do checkout', () => {
  it('reconhece a bandeira pelo início do número, com Elo e Hipercard antes de Visa, Mastercard e Diners', () => {
    expect(detectCardBrand('4539 6560 4839 2220')).toBe('VISA');
    expect(detectCardBrand('5263837253278275')).toBe('MASTERCARD');
    expect(detectCardBrand('2221000000000009')).toBe('MASTERCARD');
    expect(detectCardBrand('3471 756966 23141')).toBe('AMEX');
    expect(detectCardBrand('6362970000457013')).toBe('ELO');
    expect(detectCardBrand('4011780000000000')).toBe('ELO');
    expect(detectCardBrand('5067230000000000')).toBe('ELO');
    expect(detectCardBrand('6062825624254001')).toBe('HIPERCARD');
    expect(detectCardBrand('3841001111222233334')).toBe('HIPERCARD');
    expect(detectCardBrand('30569309025904')).toBe('DINERS');
    expect(detectCardBrand('')).toBeNull();
    expect(detectCardBrand('9999')).toBeNull();
  });

  it('confere o dígito verificador e o tamanho do número', () => {
    expect(isValidCardNumber('4539 6560 4839 2220')).toBe(true);
    expect(isValidCardNumber('5184019740373151')).toBe(true);
    expect(isValidCardNumber('4539 6560 4839 2221')).toBe(false);
    expect(isValidCardNumber('4111 1111')).toBe(false);
  });

  it('formata o número como no plástico e limita o Amex a 15 dígitos', () => {
    expect(formatCardNumber('4539656048392220')).toBe('4539 6560 4839 2220');
    expect(formatCardNumber('347175696623141999')).toBe('3471 756966 23141');
    expect(formatCardNumber('30569309025904')).toBe('3056 930902 5904');
    expect(formatCardNumber('45a39')).toBe('4539');
  });

  it('formata e confere a validade, que vale até o fim do mês', () => {
    expect(formatExpiry('5')).toBe('05');
    expect(formatExpiry('1230')).toBe('12/30');
    expect(parseExpiry('12/30')).toEqual({ month: '12', year: '2030' });
    expect(parseExpiry('13/30')).toBeNull();
    const now = new Date(2026, 10, 12);
    expect(expiryError('11/26', now)).toBeNull();
    expect(expiryError('10/26', now)).toBe('Cartão vencido. Confira a validade.');
    expect(expiryError('11/49', now)).toBe('Validade inválida.');
    expect(expiryError('1', now)).toBe('Informe a validade no formato MM/AA.');
  });

  it('pede 4 dígitos de código no Amex e 3 nas demais bandeiras', () => {
    const base = {
      expiry: '12/30',
      holderName: 'Maria Titular',
      document: '529.982.247-25',
      phone: '(45) 99809-4531',
      postalCode: '85851-000',
      addressNumber: '100',
    };
    expect(cardFormSchema.safeParse({ ...base, number: '4539656048392220', ccv: '737' }).success).toBe(true);
    const amex = cardFormSchema.safeParse({ ...base, number: '347175696623141', ccv: '737' });
    expect(amex.success).toBe(false);
    expect(amex.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['ccv']);
  });

  it('monta o corpo do pagamento só com dígitos e o ano com 4 dígitos', () => {
    expect(
      cardPayload(
        {
          number: '4539 6560 4839 2220',
          expiry: '12/30',
          ccv: '737',
          holderName: ' Maria Titular ',
          document: '529.982.247-25',
          phone: '(45) 99809-4531',
          postalCode: '85851-000',
          addressNumber: ' 100 ',
        },
        'financeiro@alfa.test',
      ),
    ).toEqual({
      card: {
        holderName: 'Maria Titular',
        number: '4539656048392220',
        expiryMonth: '12',
        expiryYear: '2030',
        ccv: '737',
      },
      holder: {
        cpfCnpj: '52998224725',
        email: 'financeiro@alfa.test',
        phone: '45998094531',
        postalCode: '85851000',
        addressNumber: '100',
      },
    });
  });
});
