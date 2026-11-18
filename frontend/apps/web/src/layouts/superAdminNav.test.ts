import { describe, expect, it } from 'vitest';
import { hasPlatformArea, PLATFORM_AREAS, platformAreasAnyForPage, platformAreasForPage, type PlatformArea } from '@orvya/shared';
import { ADMIN_NAV, canOpen, isNavItemActive, visibleNav } from './superAdminNav';

const user = (areas: PlatformArea[], extra: { platformRole?: string; isPrimarySuperAdmin?: boolean } = {}) => ({ platformRole: 'SUPER_ADMIN', platformAreas: areas, isPrimarySuperAdmin: false, ...extra });
const full = user([...PLATFORM_AREAS]);
// O Atendimento e as Revisões por IA só aparecem com `features.support` e `features.reviews` do /auth/me; as contas
// abaixo já têm as chaves ligadas.
const FEATURES = { support: true, reviews: true };
const labels = (who: ReturnType<typeof user>, search = '', features: Record<string, boolean> = FEATURES) => visibleNav(who, search, features).map((item) => item.label);
const item = (label: string) => ADMIN_NAV.find((entry) => entry.label === label)!;
/** Todas as combinações de áreas (inclusive nenhuma). */
const combinations = PLATFORM_AREAS.reduce<PlatformArea[][]>((all, area) => [...all, ...all.map((set) => [...set, area])], [[]]);

describe('menu do Super Admin', () => {
  it('tem os doze destinos do painel, na ordem combinada', () => {
    expect(ADMIN_NAV.map((entry) => entry.label)).toEqual(['Painel', 'Contas e usuários', 'Aquisição', 'Atendimento', 'Planos', 'Cobranças', 'Funcionalidades', 'Integrações', 'Revisões por IA', 'Equipe Superadmin', 'Atividades', 'Configurações']);
    expect(new Set(ADMIN_NAV.map((entry) => entry.to)).size).toBe(ADMIN_NAV.length);
  });

  it('todo destino tem área mapeada (nenhum cai na regra de página desconhecida)', () => {
    for (const { to } of ADMIN_NAV) expect(platformAreasForPage(to).length, to).toBeLessThan(PLATFORM_AREAS.length);
  });

  it('mostra a cada área só as páginas dela', () => {
    expect(labels(user(['CLIENTS']))).toEqual(['Painel', 'Contas e usuários', 'Aquisição', 'Atendimento', 'Equipe Superadmin']);
    expect(labels(user(['BILLING']))).toEqual(['Painel', 'Planos', 'Cobranças']);
    expect(labels(user(['PLATFORM']))).toEqual(['Painel', 'Integrações', 'Atividades', 'Configurações']);
    expect(labels(user(['OPERATIONS']))).toEqual(['Painel', 'Funcionalidades', 'Integrações', 'Revisões por IA', 'Configurações']);
    expect(labels(user([]))).toEqual(['Painel']);
    expect(labels(full)).toEqual(ADMIN_NAV.map((entry) => entry.label));
  });

  it('o padrão vê o menu completo mesmo com uma lista de áreas inconsistente', () => {
    expect(labels(user(['CLIENTS'], { isPrimarySuperAdmin: true }))).toEqual(ADMIN_NAV.map((entry) => entry.label));
  });

  it('o suporte vê as mesmas páginas das áreas liberadas, inclusive o Atendimento', () => {
    expect(labels(user(['CLIENTS'], { platformRole: 'SUPPORT' }))).toEqual(['Painel', 'Contas e usuários', 'Aquisição', 'Atendimento', 'Equipe Superadmin']);
  });

  it('o Atendimento só aparece com a chave do servidor (o painel é servido antes de a API nova entrar no ar)', () => {
    expect(labels(full, '', {})).not.toContain('Atendimento');
    expect(labels(full, '', { support: false })).not.toContain('Atendimento');
    expect(labels(full, 'whatsapp', {})).toEqual(['Integrações']);
    expect(labels(full, 'whatsapp')).toEqual(['Atendimento', 'Integrações']);
    expect(labels(user(['PLATFORM']), 'conversas')).toEqual([]);
  });

  it('as Revisões por IA só aparecem com a chave do servidor (desligadas fora do desenvolvimento)', () => {
    expect(labels(full, '', { support: true })).not.toContain('Revisões por IA');
    expect(labels(full, '', { support: true, reviews: false })).not.toContain('Revisões por IA');
    expect(labels(full, 'commit', { support: true })).toEqual([]);
    expect(labels(full)).toContain('Revisões por IA');
  });

  it('libera Configurações e Integrações para Plataforma ou Operação', () => {
    for (const label of ['Configurações', 'Integrações']) {
      expect(canOpen(user(['PLATFORM']), item(label)), label).toBe(true);
      expect(canOpen(user(['OPERATIONS']), item(label)), label).toBe(true);
      expect(canOpen(user(['CLIENTS']), item(label)), label).toBe(false);
      expect(canOpen(user(['BILLING']), item(label)), label).toBe(false);
    }
  });

  it('o menu nunca oferece uma página que a guarda de rota recusaria', () => {
    for (const areas of combinations) {
      const who = user(areas);
      for (const entry of visibleNav(who, '', FEATURES)) {
        const anyOf = platformAreasAnyForPage(entry.to);
        const guard = platformAreasForPage(entry.to).every((area) => hasPlatformArea(who, area)) && (!anyOf || anyOf.some((area) => hasPlatformArea(who, area)));
        expect(guard, `${entry.to} com ${areas.join(',') || 'nenhuma área'}`).toBe(true);
      }
    }
  });

  it('destaca o item nas abas e nos detalhes da área, e o Painel só na página inicial', () => {
    const accounts = item('Contas e usuários');
    for (const path of ['/superadmin/accounts', '/superadmin/accounts/offices/abc', '/superadmin/accounts/users/abc']) expect(isNavItemActive(accounts, path), path).toBe(true);
    expect(isNavItemActive(accounts, '/superadmin/plans')).toBe(false);
    expect(isNavItemActive(accounts, '/superadmin/accountsx')).toBe(false);
    expect(isNavItemActive(item('Integrações'), '/superadmin/integrations/courts/tribunais/tjsp')).toBe(true);
    expect(isNavItemActive(item('Cobranças'), '/superadmin/billing/invoices/i1')).toBe(true);
    expect(isNavItemActive(item('Revisões por IA'), '/superadmin/reviews')).toBe(true);
    expect(isNavItemActive(item('Atendimento'), '/superadmin/support')).toBe(true);
    expect(isNavItemActive(item('Funcionalidades'), '/superadmin/reviews')).toBe(false);
    const home = item('Painel');
    expect(isNavItemActive(home, '/superadmin')).toBe(true);
    expect(isNavItemActive(home, '/superadmin/')).toBe(true);
    expect(isNavItemActive(home, '/superadmin/accounts')).toBe(false);
  });

  it('a busca encontra páginas por sinônimos, sem acento, e respeita a área', () => {
    expect(labels(full, 'usuários')).toEqual(['Contas e usuários']);
    expect(labels(full, 'webhook')).toEqual(['Cobranças']);
    expect(labels(full, 'auditoria')).toEqual(['Atividades']);
    expect(labels(full, 'anthropic')).toEqual(['Integrações']);
    expect(labels(full, 'íntegro')).toEqual(['Revisões por IA']);
    expect(labels(full, 'commit')).toEqual(['Revisões por IA']);
    expect(labels(full, 'multa')).toEqual(['Cobranças']);
    expect(labels(full, 'central de ajuda')).toEqual(['Configurações']);
    expect(labels(user(['BILLING']), 'revis')).toEqual([]);
    expect(labels(full, 'configuracoes')).toEqual(['Configurações']);
    expect(labels(full, '  CUPONS ')).toEqual(['Planos']);
    expect(labels(user(['BILLING']), 'cupons')).toEqual(['Planos']);
    expect(labels(user(['CLIENTS']), 'cupons')).toEqual([]);
    // Páginas retiradas do painel não voltam pela busca.
    for (const removed of ['banco de dados', 'terminal', 'servidores', 'docker']) expect(labels(full, removed), removed).toEqual([]);
  });
});
