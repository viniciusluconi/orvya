import { describe, expect, it } from 'vitest';
import { alertContextLabel, formatAlertText } from './alertPresentation';

const cnj = '00012345620258260001';
const formatted = '0001234-56.2025.8.26.0001';
const matter = { id: 'matter', title: 'Ana Silva x Banco Exemplo', cnjNumber: cnj };

describe('apresentação dos vínculos das notificações', () => {
  it('mostra número pontuado e partes do processo', () => {
    expect(alertContextLabel({ matter })).toBe(`${formatted} · Ana Silva x Banco Exemplo`);
  });

  it('inclui a atividade e o vínculo completo com o processo', () => {
    expect(alertContextLabel({ contextLabel: 'Audiência de conciliação', matter }))
      .toBe(`Audiência de conciliação · ${formatted} · Ana Silva x Banco Exemplo`);
  });

  it('mostra registros sem processo, sem duplicar o título ou inventar vínculos', () => {
    expect(alertContextLabel({ contextLabel: 'Fatura nº 12 · Ana Silva' })).toBe('Fatura nº 12 · Ana Silva');
    expect(alertContextLabel({ contextLabel: matter.title, matter })).toBe(`${formatted} · ${matter.title}`);
    expect(alertContextLabel({ matter: { ...matter, cnjNumber: null } })).toBe(matter.title);
    expect(alertContextLabel({})).toBeNull();
  });

  it('formata CNJs antigos no título e corpo, preservando números já formatados e outros textos', () => {
    expect(formatAlertText(`Processo ${cnj}: recurso do processo ${formatted}.`)).toBe(`Processo ${formatted}: recurso do processo ${formatted}.`);
    expect(formatAlertText('OAB 123456/SP · 10 processos.')).toBe('OAB 123456/SP · 10 processos.');
    expect(formatAlertText(`1${cnj}`)).toBe(`1${cnj}`);
  });
});
