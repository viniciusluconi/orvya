import { describe, expect, it } from 'vitest';
import {
  dedupeCourtParts,
  formatMatterCourt,
  formatMatterTitle,
  MATTER_ROLE_PAIRS,
  matterPartyPole,
  parseMatterRecordNumber,
} from './matters';

it('interpreta números de ficha com prefixo e zeros à esquerda, dentro do limite do cadastro', () => {
  for (const [text, expected] of [
    ['1', 1],
    ['0008', 8],
    ['9999', 9999],
    ['Ficha 0008', 8],
    ['ficha nº 1234', 1234],
    ['#0012', 12],
  ] as const)
    expect(parseMatterRecordNumber(text)).toBe(expected);
  for (const text of [
    '',
    '0',
    '-1',
    '1.5',
    '10000',
    '2147483648',
    'processo 12',
    '1001234-56.2026.8.26.0100',
  ])
    expect(parseMatterRecordNumber(text)).toBeNull();
});

describe('título automático de processos', () => {
  it('identifica o polo por qualificação, independentemente da ordem dos polos', () => {
    for (const [active, passive] of MATTER_ROLE_PAIRS) {
      expect(matterPartyPole(active)).toBe('ACTIVE');
      expect(matterPartyPole(passive)).toBe('PASSIVE');
      expect(
        formatMatterTitle([
          { name: 'Banco Alfa', roleName: passive },
          { name: 'Ana Silva', roleName: active },
        ]),
      ).toBe('Ana Silva x Banco Alfa');
    }
    expect(matterPartyPole('  RÉ  ')).toBe('PASSIVE');
    expect(matterPartyPole('autora')).toBe('ACTIVE');
    expect(matterPartyPole('Juiz')).toBeNull();
  });

  it('usa somente a primeira parte de cada polo e um único “e Outro” por polo', () => {
    expect(
      formatMatterTitle([
        { name: 'Ana', roleName: 'Autor' },
        { name: 'Bruna', roleName: 'Autor' },
        { name: 'Carla', roleName: 'Autor' },
        { name: 'Banco Alfa', roleName: 'Réu' },
        { name: 'Banco Beta', roleName: 'Réu' },
        { name: 'Magistrado', roleName: 'Juiz' },
      ]),
    ).toBe('Ana e Outro x Banco Alfa e Outro');
  });

  it('omite o polo vazio e participantes sem nome', () => {
    expect(
      formatMatterTitle([
        { name: '  Ana  ', roleName: 'Autor' },
        { name: ' ', roleName: 'Réu' },
      ]),
    ).toBe('Ana');
    expect(
      formatMatterTitle([
        { name: 'Banco Alfa', roleName: 'Réu' },
        { name: 'Banco Beta', roleName: 'Réu' },
      ]),
    ).toBe('Banco Alfa e Outro');
    expect(formatMatterTitle([{ name: 'Ana', roleName: 'Qualificação personalizada' }])).toBe('Ana');
    expect(formatMatterTitle([], 'Título legado sem partes')).toBe('Título legado sem partes');
  });

  it('aceita os polos explícitos informados pelo tribunal e preserva nomes completos', () => {
    const name = 'A'.repeat(220);
    expect(
      formatMatterTitle([
        { name, pole: 'PASSIVE' },
        { name: 'Ana', pole: 'ACTIVE' },
      ]),
    ).toBe(`Ana x ${name}`);
  });
});

describe('formatMatterCourt', () => {
  it('junta os campos distintos', () => {
    expect(formatMatterCourt({ courtDivision: '1ª Vara Cível', courtForum: 'Foro Central' })).toBe(
      '1ª Vara Cível / Foro Central',
    );
  });

  it('não repete a vara gravada de novo pela captura', () => {
    expect(formatMatterCourt({ courtDivision: '1ª Vara Cível', courtBranch: '1ª VARA CÍVEL' })).toBe(
      '1ª Vara Cível',
    );
    expect(
      formatMatterCourt({ courtDivision: '1ª Vara Cível / Foro Central', courtBranch: '1ª Vara Cível' }),
    ).toBe('1ª Vara Cível / Foro Central');
  });

  it('fica com o trecho mais completo', () => {
    expect(
      formatMatterCourt({ courtDivision: '1ª Vara Cível', courtBranch: '1ª Vara Cível de Curitiba' }),
    ).toBe('1ª Vara Cível de Curitiba');
  });

  it('reconhece a mesma vara com outra grafia', () => {
    expect(
      formatMatterCourt({
        courtDivision: '3º Juizado Especial Cível de Cascavel/PR',
        courtBranch: '3° JUIZADO ESPECIAL CIVEL DE CASCAVEL',
      }),
    ).toBe('3º Juizado Especial Cível de Cascavel/PR');
    expect(
      dedupeCourtParts('3º Juizado Especial Cível de Cascavel/PR / 3º Juizado Especial Cível'.split(' / ')),
    ).toEqual(['3º Juizado Especial Cível de Cascavel/PR']);
  });
});
