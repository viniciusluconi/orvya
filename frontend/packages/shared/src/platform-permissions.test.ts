import { describe, expect, it } from 'vitest';
import {
  hasPlatformArea,
  hasPlatformPermission,
  PLATFORM_AREAS,
  platformAreasAnyForPage,
  platformAreasForPage,
  platformHome,
} from './permissions';

describe('permissões por área do Super Admin', () => {
  it('administrador padrão sempre tem todas as áreas sem conceder capacidades de escrita ao suporte', () => {
    const primary = { platformAreas: [], isPrimarySuperAdmin: true };
    for (const area of PLATFORM_AREAS) expect(hasPlatformArea(primary, area)).toBe(true);
    expect(hasPlatformPermission('SUPER_ADMIN', 'platform.superadmins.manage', primary)).toBe(true);
    expect(hasPlatformPermission('SUPPORT', 'platform.write', primary)).toBe(false);
  });

  it('restringe gestão de administradores a acesso total e operações à área correspondente', () => {
    expect(
      hasPlatformPermission('SUPER_ADMIN', 'platform.superadmins.manage', { platformAreas: ['CLIENTS'] }),
    ).toBe(false);
    expect(
      hasPlatformPermission('SUPER_ADMIN', 'platform.superadmins.manage', {
        platformAreas: [...PLATFORM_AREAS],
      }),
    ).toBe(true);
    expect(hasPlatformPermission('SUPER_ADMIN', 'platform.ops.write', { platformAreas: ['CLIENTS'] })).toBe(
      false,
    );
    expect(
      hasPlatformPermission('SUPER_ADMIN', 'platform.impersonate', { platformAreas: ['OPERATIONS'] }),
    ).toBe(false);
  });

  it('aquisição e Assistente: áreas da página e das subpáginas', () => {
    expect(platformAreasAnyForPage('/superadmin/acquisition')).toEqual(['CLIENTS', 'PLATFORM']);
    expect(platformAreasForPage('/superadmin/acquisition/conversions')).toEqual(['PLATFORM']);
    expect(platformAreasForPage('/superadmin/captain')).toEqual(['CLIENTS']);
    // O Atendimento saiu do painel: cai no padrão restritivo.
    expect(platformAreasForPage('/superadmin/support')).toEqual([...PLATFORM_AREAS]);
  });

  it('define destino inicial permitido e protege dashboard e subrotas', () => {
    expect(platformHome({ platformAreas: ['BILLING'] })).toBe('/superadmin');
    expect(platformHome({ platformAreas: ['OPERATIONS'] })).toBe('/superadmin');
    expect(platformHome({ platformAreas: [] })).toBe('/superadmin/profile');
    expect(platformHome({ platformAreas: [], isPrimarySuperAdmin: true })).toBe('/superadmin');
    expect(platformAreasForPage('/superadmin')).toEqual([]);
    expect(platformAreasForPage('/superadmin/tenants/123/billing')).toEqual(['CLIENTS']);
    expect(platformAreasForPage('/superadmin/billing/webhooks')).toEqual(['BILLING']);
    expect(platformAreasForPage('/superadmin/features')).toEqual(['BILLING']);
    expect(platformAreasForPage('/superadmin/repository')).toEqual(['OPERATIONS']);
    expect(platformAreasForPage('/superadmin/cli')).toEqual(['OPERATIONS']);
    expect(platformAreasForPage('/superadmin/integrations/github')).toEqual(['OPERATIONS']);
    // Páginas retiradas (Ops, terminal) caem no padrão restritivo: exigem todas as áreas.
    expect(platformAreasForPage('/superadmin/ops/cli')).toEqual([...PLATFORM_AREAS]);
    expect(platformAreasForPage('/superadmin/profile')).toEqual([]);
    expect(platformAreasForPage('/superadmin/notices')).toEqual(['PLATFORM']);
    expect(platformAreasForPage('/superadmin/settings')).toEqual([]);
  });
});
