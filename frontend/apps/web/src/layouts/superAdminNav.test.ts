import { describe, expect, it } from 'vitest';
import { matchPath, type RouteObject } from 'react-router-dom';
import { PLATFORM_AREAS, platformAreasForPage, type PlatformArea } from '@orvya/shared';
import { routes as adminRoutes } from '@/modules/superadmin/routes';
import { routes as opsRoutes } from '@/modules/ops/routes';
import { ADMIN_NAV, canOpen, contextOf, isNavItemActive, visibleNav, type AdminDestination } from './superAdminNav';

const user = (areas: PlatformArea[]) => ({ platformRole: 'SUPER_ADMIN', platformAreas: areas, isPrimarySuperAdmin: false });
const full = user([...PLATFORM_AREAS]);
const destinations = ADMIN_NAV.flatMap((group) => group.items.flatMap((item): AdminDestination[] => [item, ...(item.context ?? [])]));

function paths(routes: RouteObject[], parent = ''): string[] {
  return routes.flatMap((route) => {
    const path = route.index ? parent : `${parent}/${route.path ?? ''}`.replace(/\/+/g, '/');
    return [path, ...(route.children ? paths(route.children, path) : [])];
  }).filter((path) => !path.includes('*'));
}

describe('menu do Super Admin', () => {
  it('todo destino tem rota real e área mapeada', () => {
    const known = paths([...adminRoutes, ...opsRoutes], '/superadmin');
    for (const { to } of destinations) {
      expect(known.some((pattern) => matchPath({ path: pattern || '/superadmin', end: true }, to)), to).toBe(true);
      expect(platformAreasForPage(to).length, to).toBeLessThan(PLATFORM_AREAS.length);
    }
  });

  it('mantém o submenu da área só nas páginas de lista', () => {
    expect(contextOf('/superadmin/tenants', full)?.active).toBe('/superadmin/tenants');
    expect(contextOf('/superadmin/users/', full)?.links.map((link) => link.label)).toEqual(['Escritórios', 'Usuários', 'Uso e limites']);
    expect(contextOf('/superadmin/tenants/abc/billing', full)).toBeNull();
    expect(contextOf('/superadmin/billing/webhooks', full)?.links.map((link) => link.label)).toContain('Notificações de pagamento');
    expect(contextOf('/superadmin/system', full)).toBeNull();
  });

  it('dispensa o submenu quando resta uma página acessível', () => {
    expect(contextOf('/superadmin/settings', user(['OPERATIONS']))).toBeNull();
  });

  it('destaca o item do menu nas páginas reunidas e nos detalhes', () => {
    const item = ADMIN_NAV[0].items[1];
    for (const path of ['/superadmin/tenants', '/superadmin/tenants/abc/billing', '/superadmin/users', '/superadmin/users/abc', '/superadmin/limits']) expect(isNavItemActive(item, path), path).toBe(true);
    expect(isNavItemActive(item, '/superadmin/plans')).toBe(false);
    expect(isNavItemActive(ADMIN_NAV[0].items[0], '/superadmin/tenants')).toBe(false);
  });

  it('a busca encontra páginas reunidas e sinônimos', () => {
    const labels = (search: string, who = full) => visibleNav(who, search).flatMap((group) => group.items.map((item) => item.label));
    expect(labels('usuários')).toEqual(['Usuários']);
    expect(labels('webhook')).toEqual(['Notificações de pagamento']);
    expect(labels('RDS')).toEqual(['Banco de dados']);
    expect(labels('cupons', user(['CLIENTS']))).toEqual([]);
  });

  it('libera Configurações para Plataforma ou Operação', () => {
    const settings = destinations.find((d) => d.to === '/superadmin/settings')!;
    expect(canOpen(user(['PLATFORM']), settings)).toBe(true);
    expect(canOpen(user(['OPERATIONS']), settings)).toBe(true);
    expect(canOpen(user(['CLIENTS']), settings)).toBe(false);
  });
});
