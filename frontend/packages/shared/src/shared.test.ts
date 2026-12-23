import { describe, expect, it } from 'vitest';
import {
  cleanCpfCnpj,
  addBusinessDays,
  cnjCheckDigits,
  cnpjFromBase,
  computeRetentions,
  contactDocumentsSchema,
  cpfFromBase,
  DEFAULT_TAX_RULES,
  easterSunday,
  formatBRL,
  formatCnj,
  formatCpfCnpj,
  isValidCnj,
  isValidCnpj,
  isValidCpf,
  isValidCpfCnpj,
  nationalHolidays,
  parseBRL,
  parseISODate,
  passwordProblem,
  Permissions,
  hasPlatformPermission,
  toISODate,
  countBusinessDays,
  isValidEmail,
  activityQuickSchema,
  deadline,
} from './index';
import type { MemberCtx } from './index';

describe('documentos', () => {
  it('valida CPF', () => {
    expect(isValidCpf('529.982.247-25')).toBe(true);
    expect(isValidCpf('529.982.247-26')).toBe(false);
    expect(isValidCpf('111.111.111-11')).toBe(false);
    expect(isValidCpf(cpfFromBase('123456789'))).toBe(true);
  });
  it('valida CNPJ', () => {
    expect(isValidCnpj('11.222.333/0001-81')).toBe(true);
    expect(isValidCnpj('11.222.333/0001-80')).toBe(false);
    expect(isValidCnpj(cnpjFromBase('112223330001'))).toBe(true);
    expect(isValidCpfCnpj('123')).toBe(false);
  });
  it('rótulo grudado no CPF não vira CNPJ alfanumérico', () => {
    for (const typed of ['CPF52998224725', 'cpf529.982.247-25', 'Doc529.982.247-25', 'CP.F52.998/2247-25']) {
      expect(cleanCpfCnpj(typed)).toBe('52998224725');
      expect(isValidCpfCnpj(typed)).toBe(true);
      expect(isValidCnpj(typed)).toBe(false);
    }
    expect(cleanCpfCnpj('CP.F12.345/0001-31')).toBe('CPF12345000131');
    expect(isValidCnpj('CPF12345000131')).toBe(true);
    expect(isValidCpfCnpj('CPF52998224724')).toBe(false);
  });
  it('valida, limpa e formata o CNPJ alfanumérico (exemplo da Receita Federal)', () => {
    expect(isValidCnpj('12.ABC.345/01DE-35')).toBe(true);
    expect(isValidCpfCnpj('12abc34501de35')).toBe(true);
    expect(isValidCnpj('12.ABC.345/01DE-36')).toBe(false);
    expect(isValidCnpj('12.ABC.345/01DE-3A')).toBe(false);
    expect(cleanCpfCnpj('12.abc.345/01de-35')).toBe('12ABC34501DE35');
    expect(cleanCpfCnpj('CPF 529.982.247-25')).toBe('52998224725');
    expect(cleanCpfCnpj('não informado')).toBe('');
    expect(formatCpfCnpj('12ABC34501DE35')).toBe('12.ABC.345/01DE-35');
    expect(contactDocumentsSchema.parse({ cnpj: '12.abc.345/01de-35' }).cnpj).toBe('12ABC34501DE35');
  });
  it('formata', () => {
    expect(formatCpfCnpj('52998224725')).toBe('529.982.247-25');
    expect(formatCpfCnpj('11222333000181')).toBe('11.222.333/0001-81');
    expect(isValidEmail('a@b.com')).toBe(true);
    expect(isValidEmail('a@b')).toBe(false);
  });
  it('valida e formata CNJ (mod 97)', () => {
    const dv = cnjCheckDigits('1000123', '2026', '8', '26', '0100');
    const num = `1000123${dv}20268260100`;
    expect(isValidCnj(num)).toBe(true);
    expect(formatCnj(num)).toBe(`1000123-${dv}.2026.8.26.0100`);
    expect(isValidCnj('10001230020268260100'.replace(/^(.{7})../, `$1${dv === '99' ? '98' : '99'}`))).toBe(
      false,
    );
  });
});

describe('dias úteis e feriados', () => {
  it('calcula a Páscoa', () => {
    expect(toISODate(easterSunday(2026))).toBe('2026-04-05');
    expect(toISODate(easterSunday(2025))).toBe('2025-04-20');
  });
  it('inclui feriados móveis', () => {
    const h = nationalHolidays(2026).map((x) => x.date);
    expect(h).toContain('2026-02-16'); // Carnaval
    expect(h).toContain('2026-02-17');
    expect(h).toContain('2026-04-03'); // Sexta-feira Santa
    expect(h).toContain('2026-06-04'); // Corpus Christi
  });
  it('soma dias úteis pulando fim de semana e feriados', () => {
    const hol = new Set(nationalHolidays(2026).map((x) => x.date));
    // sexta 2026-04-02 (quinta) + 1 útil => pula Sexta Santa (03) e fim de semana => segunda 06
    expect(toISODate(addBusinessDays(parseISODate('2026-04-02'), 1, hol))).toBe('2026-04-06');
    expect(toISODate(addBusinessDays(parseISODate('2026-04-06'), -1, hol))).toBe('2026-04-02');
    expect(toISODate(addBusinessDays(parseISODate('2026-04-02'), 3, hol, false))).toBe('2026-04-05');
    expect(countBusinessDays(parseISODate('2026-02-13'), parseISODate('2026-02-20'), hol)).toBe(3);
  });
  it('vira o ano e soma para trás pulando os feriados', () => {
    const hol = new Set([...nationalHolidays(2026), ...nationalHolidays(2027)].map((x) => x.date));
    // quarta 30/12/2026 + 2 úteis: quinta 31/12 e, pulando a Confraternização (sexta 01/01) e o fim de semana, segunda 04/01
    expect(toISODate(addBusinessDays(parseISODate('2026-12-30'), 2, hol))).toBe('2027-01-04');
    expect(toISODate(addBusinessDays(parseISODate('2027-01-04'), -1, hol))).toBe('2026-12-31');
    // Carnaval de 2027 (08 e 09/02) e Corpus Christi de 2026 (quinta 04/06)
    expect(toISODate(addBusinessDays(parseISODate('2027-02-05'), 1, hol))).toBe('2027-02-10');
    expect(toISODate(addBusinessDays(parseISODate('2026-06-03'), 1, hol))).toBe('2026-06-05');
  });
});

describe('prazo pela disponibilização no Diário (CPC, arts. 220 e 224)', () => {
  const hol = new Set([2025, 2026, 2027].flatMap((y) => nationalHolidays(y).map((x) => x.date)));
  const due = (date: string, days: number, options?: Parameters<typeof deadline>[3]) =>
    toISODate(deadline(parseISODate(date), days, hol, options).due);

  it('publica no 1º dia útil seguinte e conta a partir do 1º dia útil depois da publicação', () => {
    const r = deadline(parseISODate('2026-10-20'), 15, hol);
    expect([toISODate(r.published), toISODate(r.start), toISODate(r.due), r.suspended]).toEqual([
      '2026-10-21',
      '2026-10-22',
      '2026-11-12',
      false,
    ]);
  });
  it('suspende de 20/12 a 20/01, inclusive', () => {
    const r = deadline(parseISODate('2026-12-01'), 15, hol);
    expect([toISODate(r.due), r.suspended]).toEqual(['2027-01-25', true]);
    expect(due('2026-12-01', 15, { suspension: false })).toBe('2026-12-23');
    // Disponibilizada durante a suspensão: a contagem começa em 21/01.
    expect(toISODate(deadline(parseISODate('2027-01-15'), 1, hol).start)).toBe('2027-01-21');
  });
  it('em dias corridos, vence no 1º dia útil se cair em dia sem expediente', () => {
    // publicada 21/10 (quarta), contagem de 22/10; o 10º dia é sábado 31/10 => segunda 02/11 é Finados => terça 03/11
    expect(due('2026-10-20', 10, { businessDays: false })).toBe('2026-11-03');
  });
  it('com a data da publicação já informada, começa no dia útil seguinte a ela', () => {
    expect(due('2026-10-21', 15, { fromPublication: true })).toBe('2026-11-12');
    // sexta-feira: a contagem começa na segunda (Súmula 310 do STF)
    expect(toISODate(deadline(parseISODate('2026-10-23'), 1, hol, { fromPublication: true }).start)).toBe(
      '2026-10-26',
    );
  });
});

describe('dinheiro e retenções', () => {
  it('formata e converte', () => {
    expect(formatBRL('1234.5').replace(/\s/g, ' ')).toBe('R$ 1.234,50');
    expect(parseBRL('1.234,56')).toBe('1234.56');
    expect(parseBRL('')).toBe('0.00');
  });
  it('aplica PCC e IRRF acima do mínimo', () => {
    const r = computeRetentions(100000, DEFAULT_TAX_RULES, false); // R$ 1.000,00
    expect(r.taxes[0].value).toBe('46.50');
    expect(r.taxes[1].value).toBe('15.00');
    expect(r.totalRetainedCents).toBe(6150);
  });
  it('não retém abaixo do mínimo nem no Simples', () => {
    expect(computeRetentions(50000, DEFAULT_TAX_RULES, false).totalRetainedCents).toBe(2325); // IRRF 7,50 < 10
    expect(computeRetentions(100000, DEFAULT_TAX_RULES, true).totalRetainedCents).toBe(0);
  });
});

describe('permissões', () => {
  const m = (profile: MemberCtx['profile'], userId = 'u1'): MemberCtx => ({
    userId,
    profile,
    isAdmin: false,
    canAccessFinancial: false,
    canAccessHonoraries: false,
  });
  const task = { type: 'TASK' as const, createdById: 'u2', responsibleId: 'u1' };
  const deadline = { type: 'DEADLINE' as const, createdById: 'u1', responsibleId: 'u3' };
  it('colaborador não cria prazos', () => {
    expect(Permissions.canCreateActivity(m('COLLABORATOR'), 'DEADLINE')).toBe(false);
    expect(Permissions.canCreateActivity(m('COLLABORATOR'), 'TASK')).toBe(true);
  });
  it('edição por perfil', () => {
    expect(Permissions.canEditActivity(m('COLLABORATOR'), task)).toBe(false);
    expect(Permissions.canEditActivity(m('AUTONOMOUS_LAWYER'), task)).toBe(true);
    expect(Permissions.canEditActivity(m('SUPERVISED_LAWYER'), deadline)).toBe(true);
    expect(Permissions.canEditActivity(m('AUTONOMOUS_LAWYER'), deadline)).toBe(true);
    expect(Permissions.canEditActivity(m('COORDINATOR', 'zz'), deadline)).toBe(true);
  });
  it('conclusão e exclusão', () => {
    expect(Permissions.canCompleteActivity(m('COLLABORATOR'), task)).toBe(true);
    expect(Permissions.canCompleteActivity(m('COLLABORATOR'), deadline)).toBe(false);
    // Criada por ele para outra pessoa: o advogado com autonomia conclui a tarefa e o evento, não o prazo.
    const delegated = { type: 'TASK' as const, createdById: 'u1', responsibleId: 'u3' };
    expect(Permissions.canCompleteActivity(m('AUTONOMOUS_LAWYER'), delegated)).toBe(true);
    expect(Permissions.canCompleteActivity(m('AUTONOMOUS_LAWYER'), { ...delegated, type: 'EVENT' })).toBe(true);
    expect(Permissions.canCompleteActivity(m('AUTONOMOUS_LAWYER'), deadline)).toBe(false);
    expect(Permissions.canCompleteActivity(m('SUPERVISED_LAWYER'), delegated)).toBe(false);
    expect(Permissions.canDeleteActivity(m('SUPERVISED_LAWYER'), task)).toBe(false);
    expect(Permissions.canDeleteActivity(m('SUPERVISED_LAWYER'), deadline)).toBe(true);
  });
  it('visibilidade de processos', () => {
    const x = { createdById: 'u2', responsibleId: 'u2', visibility: 'PRIVATE' as const };
    expect(Permissions.canViewMatter(m('AUTONOMOUS_LAWYER'), x)).toBe(false);
    expect(
      Permissions.canViewMatter(m('AUTONOMOUS_LAWYER'), { ...x, visibility: 'TEAM', teamId: 't1' }),
    ).toBe(false);
    expect(
      Permissions.canViewMatter(
        { ...m('AUTONOMOUS_LAWYER'), teamIds: ['t1'] },
        { ...x, visibility: 'TEAM', teamId: 't1' },
      ),
    ).toBe(true);
    expect(Permissions.can(m('COLLABORATOR'), 'publications.access')).toBe(false);
  });
  it('edição de registro alheio segue a matriz: só o Coordenador', () => {
    const others = { createdById: 'u2', responsibleId: 'u3' };
    expect(Permissions.canEditRecord(m('COLLABORATOR'), others)).toBe(false);
    expect(Permissions.canEditRecord(m('SUPERVISED_LAWYER'), others)).toBe(false);
    expect(Permissions.canEditRecord(m('AUTONOMOUS_LAWYER'), others)).toBe(false);
    expect(Permissions.canEditRecord(m('COORDINATOR'), others)).toBe(true);
    // Contatos não têm responsável: vale só a autoria.
    expect(Permissions.canEditRecord(m('AUTONOMOUS_LAWYER'), { createdById: 'u2' })).toBe(false);
    expect(
      Permissions.canEditRecord(m('AUTONOMOUS_LAWYER'), { createdById: 'u2', responsibleId: null }),
    ).toBe(false);
  });
  it('registro próprio: criador edita; responsável edita, salvo o colaborador', () => {
    for (const profile of ['COLLABORATOR', 'SUPERVISED_LAWYER', 'AUTONOMOUS_LAWYER'] as const)
      expect(Permissions.canEditRecord(m(profile), { createdById: 'u1', responsibleId: 'u3' })).toBe(true);
    expect(
      Permissions.canEditRecord(m('SUPERVISED_LAWYER'), { createdById: 'u2', responsibleId: 'u1' }),
    ).toBe(true);
    expect(
      Permissions.canEditRecord(m('AUTONOMOUS_LAWYER'), { createdById: 'u2', responsibleId: 'u1' }),
    ).toBe(true);
    expect(Permissions.canEditRecord(m('COLLABORATOR'), { createdById: 'u2', responsibleId: 'u1' })).toBe(
      false,
    );
  });
  it('plataforma', () => {
    expect(hasPlatformPermission('SUPPORT', 'platform.write')).toBe(false);
    expect(hasPlatformPermission('SUPER_ADMIN', 'platform.ops.write')).toBe(true);
    expect(hasPlatformPermission('NONE', 'platform.read')).toBe(false);
  });
});

describe('senha', () => {
  it('aplica a política', () => {
    expect(passwordProblem('curta')).toMatch(/6 caracteres/);
    expect(passwordProblem('123456')).toBeNull();
    expect(passwordProblem('joaosilva', 'joaosilva@x.com')).toBeNull();
    expect(passwordProblem('aaaaaa')).toBeNull();
  });
});

describe('ação rápida de atividade', () => {
  it('campo ausente não vira null (prioridade não apaga a data)', () => {
    expect(activityQuickSchema.parse({ priority: 2 })).toEqual({ priority: 2 });
    expect(activityQuickSchema.parse({ dueDate: null })).toEqual({ dueDate: null });
    expect(activityQuickSchema.parse({ dueDate: '' })).toEqual({ dueDate: null });
    expect(activityQuickSchema.safeParse({}).success).toBe(false);
  });
});
