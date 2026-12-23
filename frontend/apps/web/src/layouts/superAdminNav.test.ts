import { describe, expect, it } from 'vitest';
import {
  hasPlatformArea,
  PLATFORM_AREAS,
  platformAreasAnyForPage,
  platformAreasForPage,
  type PlatformArea,
} from '@orvya/shared';
import { ADMIN_NAV, canOpen, isNavItemActive, visibleNav } from './superAdminNav';

const user = (
  areas: PlatformArea[],
  extra: { platformRole?: string; isPrimarySuperAdmin?: boolean; cliAccess?: boolean } = {},
) => ({ platformRole: 'SUPER_ADMIN', platformAreas: areas, isPrimarySuperAdmin: false, ...extra });
const full = user([...PLATFORM_AREAS]);
/** O menu de quem tem tudo menos a CLI, que é ligada por pessoa. */
const WITHOUT_CLI = ADMIN_NAV.filter((entry) => !entry.cli).map((entry) => entry.label);
// O Repositório só aparece com `features.gitPanel` do /auth/me; as contas abaixo já têm a chave ligada.
const FEATURES = { gitPanel: true };
const labels = (who: ReturnType<typeof user>, search = '', features: Record<string, boolean> = FEATURES) =>
  visibleNav(who, search, features).map((item) => item.label);
const item = (label: string) => ADMIN_NAV.find((entry) => entry.label === label)!;
/** Todas as combinações de áreas (inclusive nenhuma). */
const combinations = PLATFORM_AREAS.reduce<PlatformArea[][]>(
  (all, area) => [...all, ...all.map((set) => [...set, area])],
  [[]],
);

describe('menu do Console Admin', () => {
  it('tem os destinos do painel, na ordem combinada', () => {
    expect(ADMIN_NAV.map((entry) => entry.label)).toEqual([
      'Painel',
      'Contas e usuários',
      'Aquisição',
      'Assistente',
      'Planos',
      'Cobranças',
      'Integrações',
      'Repositório',
      'Atividades',
      'CLI',
      'Configurações',
    ]);
    expect(new Set(ADMIN_NAV.map((entry) => entry.to)).size).toBe(ADMIN_NAV.length);
  });

  it('todo destino tem área mapeada (nenhum cai na regra de página desconhecida)', () => {
    for (const { to } of ADMIN_NAV)
      expect(platformAreasForPage(to).length, to).toBeLessThan(PLATFORM_AREAS.length);
  });

  it('mostra a cada área só as páginas dela', () => {
    expect(labels(user(['CLIENTS']))).toEqual([
      'Painel',
      'Contas e usuários',
      'Aquisição',
      'Assistente',
      'Configurações',
    ]);
    expect(labels(user(['BILLING']))).toEqual(['Painel', 'Planos', 'Cobranças']);
    expect(labels(user(['PLATFORM']))).toEqual([
      'Painel',
      'Aquisição',
      'Integrações',
      'Atividades',
      'Configurações',
    ]);
    expect(labels(user(['OPERATIONS']))).toEqual(['Painel', 'Integrações', 'Repositório', 'Configurações']);
    expect(labels(user([]))).toEqual(['Painel']);
    expect(labels(full)).toEqual(WITHOUT_CLI);
  });

  it('a CLI só aparece para quem a tem ligada, com escrita na área Operação', () => {
    expect(labels({ ...full, cliAccess: true })).toEqual(ADMIN_NAV.map((entry) => entry.label));
    expect(labels(user(['OPERATIONS'], { cliAccess: true }))).toContain('CLI');
    expect(labels(user(['CLIENTS'], { cliAccess: true }))).not.toContain('CLI');
    expect(labels({ ...full, platformRole: 'SUPPORT', cliAccess: true })).not.toContain('CLI');
    expect(labels(user([], { isPrimarySuperAdmin: true }))).not.toContain('CLI');
  });

  it('o padrão vê o menu completo mesmo com uma lista de áreas inconsistente', () => {
    expect(labels(user(['CLIENTS'], { isPrimarySuperAdmin: true }))).toEqual(WITHOUT_CLI);
  });

  it('o suporte vê as mesmas páginas das áreas liberadas', () => {
    expect(labels(user(['CLIENTS'], { platformRole: 'SUPPORT' }))).toEqual([
      'Painel',
      'Contas e usuários',
      'Aquisição',
      'Assistente',
      'Configurações',
    ]);
  });

  it('o Repositório só aparece com a chave do servidor (desligado fora do desenvolvimento)', () => {
    expect(labels(full, '', {})).not.toContain('Repositório');
    expect(labels(full, '', { gitPanel: false })).not.toContain('Repositório');
    expect(labels(full, '', { reviews: true })).not.toContain('Repositório');
    expect(labels(full, 'commit', {})).toEqual([]);
    expect(labels(full)).toContain('Repositório');
  });

  it('libera Integrações para Plataforma ou Operação, e Configurações também para Clientes (aba Equipe)', () => {
    for (const label of ['Configurações', 'Integrações']) {
      expect(canOpen(user(['PLATFORM']), item(label)), label).toBe(true);
      expect(canOpen(user(['OPERATIONS']), item(label)), label).toBe(true);
      expect(canOpen(user(['BILLING']), item(label)), label).toBe(false);
    }
    expect(canOpen(user(['CLIENTS']), item('Integrações'))).toBe(false);
    expect(canOpen(user(['CLIENTS']), item('Configurações'))).toBe(true);
  });

  it('o menu nunca oferece uma página que a guarda de rota recusaria', () => {
    for (const areas of combinations) {
      const who = user(areas);
      for (const entry of visibleNav(who, '', FEATURES)) {
        const anyOf = platformAreasAnyForPage(entry.to);
        const guard =
          platformAreasForPage(entry.to).every((area) => hasPlatformArea(who, area)) &&
          (!anyOf || anyOf.some((area) => hasPlatformArea(who, area)));
        expect(guard, `${entry.to} com ${areas.join(',') || 'nenhuma área'}`).toBe(true);
      }
    }
  });

  it('destaca o item nas abas e nos detalhes da área, e o Painel só na página inicial', () => {
    const accounts = item('Contas e usuários');
    for (const path of [
      '/superadmin/accounts',
      '/superadmin/accounts/offices/abc',
      '/superadmin/accounts/users/abc',
    ])
      expect(isNavItemActive(accounts, path), path).toBe(true);
    expect(isNavItemActive(accounts, '/superadmin/plans')).toBe(false);
    expect(isNavItemActive(accounts, '/superadmin/accountsx')).toBe(false);
    expect(isNavItemActive(item('Integrações'), '/superadmin/integrations/courts/tribunais/tjsp')).toBe(true);
    expect(isNavItemActive(item('Cobranças'), '/superadmin/billing/invoices/i1')).toBe(true);
    expect(isNavItemActive(item('Repositório'), '/superadmin/repository')).toBe(true);
    expect(isNavItemActive(item('Assistente'), '/superadmin/captain')).toBe(true);
    expect(isNavItemActive(item('Planos'), '/superadmin/repository')).toBe(false);
    const home = item('Painel');
    expect(isNavItemActive(home, '/superadmin')).toBe(true);
    expect(isNavItemActive(home, '/superadmin/')).toBe(true);
    expect(isNavItemActive(home, '/superadmin/accounts')).toBe(false);
  });

  it('a busca encontra páginas por sinônimos, sem acento, e respeita a área', () => {
    expect(labels(full, 'usuários')).toEqual(['Contas e usuários']);
    expect(labels(full, 'webhook')).toEqual(['Cobranças']);
    expect(labels(full, 'auditoria')).toEqual(['Atividades']);
    expect(labels(full, 'copilot')).toEqual(['Assistente']);
    expect(labels(full, 'commit')).toEqual(['Repositório']);
    expect(labels(full, 'multa')).toEqual(['Cobranças']);
    expect(labels(full, 'central de ajuda')).toEqual(['Configurações']);
    expect(labels(user(['BILLING']), 'revis')).toEqual([]);
    expect(labels(full, 'configuracoes')).toEqual(['Configurações']);
    expect(labels(full, '  CUPONS ')).toEqual(['Planos']);
    expect(labels(user(['BILLING']), 'cupons')).toEqual(['Planos']);
    expect(labels(user(['CLIENTS']), 'cupons')).toEqual([]);
    // Páginas retiradas do painel não voltam pela busca.
    for (const removed of ['banco de dados', 'terminal', 'servidores', 'docker', 'atendimento', 'whatsapp'])
      expect(labels(full, removed), removed).toEqual([]);
  });
});
