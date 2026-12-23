import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CARLA, HELENA, holidaysOf, LIA, member, OFFICE, PAULO, RAFAEL, TAGS } from '../dados/configuracoes';
import { formatCredits } from '@/features/assistente/credits';
import { monthText } from '@/features/configuracoes/assistente/account';
import { parseTeam } from '@/features/configuracoes/equipes/teams';
import {
  addressText,
  officeValues,
  parseOffice,
  phoneLink,
  siteLink,
} from '@/features/configuracoes/escritorio/office';
import { parseTag, usageText } from '@/features/configuracoes/etiquetas/tags';
import { byMonth, parseHoliday, placeText } from '@/features/configuracoes/feriados/holidays';
import {
  extraAccess,
  inviteNote,
  noSeatsText,
  parseMember,
  seatError,
  memberValues,
  type MemberValues,
} from '@/features/configuracoes/usuarios/members';
import { PROFILE_INFO } from '@/features/configuracoes/usuarios/profiles';
import { fillEmpty } from '@/features/comum/cep';
import { HELP_TOPICS } from '@/features/suporte/topics';
import { ApiError } from '@/lib/errors';
import { problemsOf } from '@/lib/validation';
import { PROFILE_INFO as WEB_PROFILES } from '../../../frontend/apps/web/src/modules/admin/profiles';

const web = (file: string) =>
  readFileSync(join(__dirname, '../../../frontend/apps/web/src/modules', file), 'utf8');

describe('mesmos textos do web', () => {
  test('explicação dos perfis de acesso', () => {
    expect(PROFILE_INFO).toEqual(WEB_PROFILES);
  });

  test('assuntos do Suporte: os mesmos, na mesma ordem, menos o que fala de contratação', () => {
    const source = web('support/SupportPage.tsx');
    const topics = [
      ...source.matchAll(/title: '([^']+)',\s+tip: '([^']+)',\s+subject: '[^']+',\s+path: '\/ajuda([^']+)'/g),
    ];
    expect(topics).toHaveLength(13);
    const kept = topics.filter(([, , , path]) => path !== '/planos/');
    expect(HELP_TOPICS.map(({ path }) => path)).toEqual(kept.map(([, , , path]) => path));
    // Dois textos mudam de propósito: palavra em inglês e nome de recurso técnico.
    const changed = kept.filter(
      ([, title, tip], index) => title !== HELP_TOPICS[index].title || tip !== HELP_TOPICS[index].text,
    );
    expect(changed.map(([, title]) => title)).toEqual([
      'Agenda, atividades e workflows',
      'Documentos e assinaturas',
    ]);
  });
});

describe('escritório', () => {
  test('endereço incompleto não deixa separadores sobrando', () => {
    expect(addressText(null)).toBeNull();
    expect(addressText({ city: 'Campinas' })).toBeNull();
    expect(addressText({ street: 'Rua das Flores', city: 'Campinas' })).toBe('Rua das Flores · Campinas');
  });

  test('telefone brasileiro liga com o código do país; outros, como digitados', () => {
    expect(phoneLink('(11) 98888-7777')).toBe('tel:+5511988887777');
    expect(phoneLink('3000-2026')).toBe('tel:30002026');
    expect(phoneLink('0800 123 4567')).toBe('tel:08001234567');
  });

  test('site com e sem o começo do endereço', () => {
    expect(siteLink('HTTP://exemplo.com.br')).toBe('HTTP://exemplo.com.br');
    expect(siteLink(' exemplo.com.br ')).toBe('https://exemplo.com.br');
  });

  test('abrir e salvar sem mudar nada devolve o que estava gravado', () => {
    const { data } = parseOffice(officeValues(OFFICE));
    for (const [field, value] of Object.entries(data!))
      expect([field, value]).toEqual([field, OFFICE[field]]);
    expect(Object.keys(data!)).toHaveLength(11);
  });

  test('prazo de espera fora de 1 a 90 dias', () => {
    const days = (consultationWaitDays: string) =>
      problemsOf(parseOffice({ ...officeValues(OFFICE), consultationWaitDays }));
    for (const wrong of ['', '0', '91', '1.5'])
      expect(days(wrong)).toEqual({ consultationWaitDays: 'Informe de 1 a 90 dias' });
    for (const right of ['1', '90']) expect(days(right)).toEqual({});
  });

  test('mais de 30 áreas de atuação', () => {
    const practiceAreas = Array.from({ length: 31 }, (_, index) => `Área ${index}`).join(',');
    expect(problemsOf(parseOffice({ ...officeValues(OFFICE), practiceAreas }))).toEqual({
      practiceAreas: 'Informe até 30 áreas',
    });
  });

  test('o CEP só preenche o que está vazio', () => {
    expect(
      fillEmpty(
        { street: 'Rua das Flores', number: '', district: '', city: '', state: '' },
        { street: 'Avenida Brasil', district: 'Centro', city: 'Campinas', state: 'SP' },
      ),
    ).toEqual({ street: 'Rua das Flores', number: '', district: 'Centro', city: 'Campinas', state: 'SP' });
  });
});

describe('usuários', () => {
  test('acessos além do perfil', () => {
    expect(extraAccess(RAFAEL)).toEqual(['Financeiro', 'Honorários']);
    expect(extraAccess(member({ canAccessFinancial: false, canAccessHonoraries: true }))).toEqual([
      'Honorários',
    ]);
    expect(extraAccess(PAULO)).toEqual([]);
  });

  test('situação do convite', () => {
    const now = new Date('2026-12-22T12:00:00Z');
    expect(inviteNote({ ...HELENA, inviteExpiresAt: '2026-12-29T02:00:00.000Z' }, now)).toBe(
      'Válido até 28/12/2026',
    );
    expect(inviteNote({ ...HELENA, inviteExpiresAt: '2026-12-22T11:59:00.000Z' }, now)).toBe(
      'Convite expirado',
    );
    expect(inviteNote({ ...HELENA, inviteExpiresAt: null }, now)).toBeNull();
    expect(inviteNote(LIA, now)).toBe('Convite cancelado');
    expect(inviteNote(PAULO, now)).toBeNull();
  });

  test('quantos desativar para abrir uma vaga', () => {
    expect(noSeatsText({ used: 3, max: 3 })).toMatch(/Desative um usuário para/);
    expect(noSeatsText({ used: 5, max: 3 })).toMatch(/Desative 3 usuários para/);
  });

  test('só a falta de vaga troca o texto do servidor', () => {
    const other = new ApiError(
      422,
      'LAST_ADMIN',
      'O escritório precisa de pelo menos um administrador ativo.',
    );
    expect(seatError(other)).toBe(other);
    const refused = seatError(new ApiError(402, 'PLAN_LIMIT_REACHED', 'Faça o upgrade.')) as ApiError;
    expect(refused.message).toMatch(/^O escritório está com todas as vagas/);
  });

  test('na edição vai só o que mudou', () => {
    const changed = (changes: Partial<MemberValues>, one = RAFAEL) =>
      parseMember({ ...memberValues(one), ...changes }, one).data;
    expect(changed({})).toEqual({});
    expect(changed({ canAccessFinancial: false })).toEqual({ canAccessFinancial: false });
    // Passar a Colaborador leva a administração junto.
    expect(changed({ profile: 'COLLABORATOR' }, CARLA)).toEqual({ profile: 'COLLABORATOR', isAdmin: false });
  });
});

test('equipe: nome aparado e identificadores das pessoas', () => {
  expect(parseTeam({ name: ' Cível ', memberIds: [{ id: 'u-1', label: 'Ana' }] }).data).toEqual({
    name: 'Cível',
    memberIds: ['u-1'],
  });
});

test('etiqueta: uso no singular e no plural', () => {
  expect(usageText(TAGS[0])).toBe('2 contatos · 1 processo');
  expect(usageText({ ...TAGS[0], usage: { CONTACT: 0, MATTER: 0, CONSULTATION: 1 } })).toBe('1 atendimento');
  expect(usageText(TAGS[1])).toBe('Sem uso');
  expect(problemsOf(parseTag({ name: 'x'.repeat(41), color: 'blue' }))).toEqual({
    name: 'Máximo de 40 caracteres',
  });
});

describe('feriados', () => {
  test('agrupa por mês sem passar pelo fuso do aparelho', () => {
    expect(byMonth(holidaysOf(2027)).map(({ title, data }) => [title, data.length])).toEqual([
      ['Janeiro', 1],
      ['Julho', 1],
    ]);
  });

  test('local com cidade, estado, os dois ou nenhum', () => {
    expect(placeText({ city: 'Campinas', uf: 'SP' })).toBe('Campinas/SP');
    expect(placeText({ city: null, uf: 'SP' })).toBe('SP');
    expect(placeText({ city: null, uf: null })).toBe('');
  });

  test('data que não existe', () => {
    const values = { name: 'Teste', scope: 'FORENSE', uf: '', city: '' };
    expect(problemsOf(parseHoliday({ ...values, date: '2027-02-30' }))).toEqual({ date: 'Informe a data' });
    expect(problemsOf(parseHoliday({ ...values, date: '2027-02-28' }))).toEqual({});
  });
});

test('créditos com uma casa, sempre para baixo, e o mês como no web', () => {
  expect([12, 3.59, 0.04, 1234.5].map(formatCredits)).toEqual(['12', '3,5', '0', '1.234,5']);
  expect(monthText('2026-12')).toBe('12/2026');
});
