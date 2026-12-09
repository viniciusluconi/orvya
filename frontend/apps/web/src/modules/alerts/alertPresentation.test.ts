import { describe, expect, it } from 'vitest';
import { alertContextLabel, alertDay, alertTime, formatAlertText } from './alertPresentation';

describe('data e hora das notificações no painel do sino', () => {
  // 17/11/2026, 12h no horário de Brasília.
  const now = Date.parse('2026-11-17T15:00:00Z');
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

  it('separa hoje, ontem e anteriores pelo dia no fuso do usuário', () => {
    expect(alertDay(ago(5), now)).toBe('TODAY');
    expect(alertDay('2026-11-17T03:30:00Z', now)).toBe('TODAY');
    expect(alertDay('2026-11-17T02:30:00Z', now)).toBe('YESTERDAY');
    expect(alertDay('2026-11-16T03:00:00Z', now)).toBe('YESTERDAY');
    expect(alertDay('2026-11-16T02:59:00Z', now)).toBe('OLDER');
  });

  it('conta os minutos na primeira hora e depois mostra o horário de hoje e de ontem', () => {
    expect(alertTime(ago(0), now)).toBe('agora');
    expect(alertTime(ago(-2), now)).toBe('agora');
    expect(alertTime(ago(38), now)).toBe('38 min');
    expect(alertTime(ago(60), now)).toBe('11:00');
    expect(alertTime('2026-11-17T03:30:00Z', now)).toBe('00:30');
    expect(alertTime('2026-11-17T02:30:00Z', now)).toBe('23:30');
  });

  it('nas anteriores mostra a data, com o ano só fora do ano corrente', () => {
    expect(alertTime('2026-11-15T15:00:00Z', now)).toBe('15/11');
    expect(alertTime('2025-12-30T15:00:00Z', now)).toBe('30/12/2025');
  });
});

const cnj = '00012345620258260001';
const formatted = '0001234-56.2025.8.26.0001';
const matter = { id: 'matter', title: 'Ana Silva x Banco Exemplo', cnjNumber: cnj };

describe('apresentação dos vínculos das notificações', () => {
  it('mostra número pontuado e partes do processo', () => {
    expect(alertContextLabel({ matter })).toBe(`${formatted} · Ana Silva x Banco Exemplo`);
  });

  it('inclui a atividade e o vínculo completo com o processo', () => {
    expect(alertContextLabel({ contextLabel: 'Audiência de conciliação', matter })).toBe(
      `Audiência de conciliação · ${formatted} · Ana Silva x Banco Exemplo`,
    );
  });

  it('mostra registros sem processo, sem duplicar o título ou inventar vínculos', () => {
    expect(alertContextLabel({ contextLabel: 'Fatura nº 12 · Ana Silva' })).toBe('Fatura nº 12 · Ana Silva');
    expect(alertContextLabel({ contextLabel: matter.title, matter })).toBe(`${formatted} · ${matter.title}`);
    expect(alertContextLabel({ matter: { ...matter, cnjNumber: null } })).toBe(matter.title);
    expect(alertContextLabel({})).toBeNull();
  });

  it('formata CNJs antigos no título e corpo, preservando números já formatados e outros textos', () => {
    expect(formatAlertText(`Processo ${cnj}: recurso do processo ${formatted}.`)).toBe(
      `Processo ${formatted}: recurso do processo ${formatted}.`,
    );
    expect(formatAlertText('OAB 123456/SP · 10 processos.')).toBe('OAB 123456/SP · 10 processos.');
    expect(formatAlertText(`1${cnj}`)).toBe(`1${cnj}`);
  });
});
