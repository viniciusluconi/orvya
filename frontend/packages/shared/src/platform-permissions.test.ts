import { describe, expect, it } from 'vitest';
import { hasPlatformArea, hasPlatformPermission, PLATFORM_AREAS, platformAreasAnyForPage, platformAreasForPage, platformHome } from './permissions';

describe('permissões por área do Super Admin', () => {
  it('administrador padrão sempre tem todas as áreas sem conceder capacidades de escrita ao suporte', () => {
    const primary = { platformAreas: [], isPrimarySuperAdmin: true };
    for (const area of PLATFORM_AREAS) expect(hasPlatformArea(primary, area)).toBe(true);
    expect(hasPlatformPermission('SUPER_ADMIN', 'platform.superadmins.manage', primary)).toBe(true);
    expect(hasPlatformPermission('SUPPORT', 'platform.write', primary)).toBe(false);
  });

  it('restringe gestão de administradores a acesso total e operações à área correspondente', () => {
    expect(hasPlatformPermission('SUPER_ADMIN', 'platform.superadmins.manage', { platformAreas: ['CLIENTS'] })).toBe(false);
    expect(hasPlatformPermission('SUPER_ADMIN', 'platform.superadmins.manage', { platformAreas: [...PLATFORM_AREAS] })).toBe(true);
    expect(hasPlatformPermission('SUPER_ADMIN', 'platform.ops.write', { platformAreas: ['CLIENTS'] })).toBe(false);
    expect(hasPlatformPermission('SUPER_ADMIN', 'platform.impersonate', { platformAreas: ['OPERATIONS'] })).toBe(false);
  });

  it('Atendimento: responder é do Super Admin e do Suporte, na área Clientes', () => {
    const clients = { platformAreas: ['CLIENTS' as const] };
    expect(hasPlatformPermission('SUPER_ADMIN', 'platform.support.reply', clients)).toBe(true);
    expect(hasPlatformPermission('SUPPORT', 'platform.support.reply', clients)).toBe(true);
    expect(hasPlatformPermission('SUPPORT', 'platform.support.reply', { platformAreas: ['BILLING'] })).toBe(false);
    expect(hasPlatformPermission('NONE', 'platform.support.reply', clients)).toBe(false);
    // Os ajustes e a exclusão a pedido do titular continuam pedindo escrita.
    expect(hasPlatformPermission('SUPPORT', 'platform.write', clients)).toBe(false);
    expect(platformAreasAnyForPage('/superadmin/support')).toEqual(['CLIENTS', 'PLATFORM']);
    expect(platformAreasForPage('/superadmin/support/whatsapp')).toEqual(['PLATFORM']);
    expect(platformAreasAnyForPage('/superadmin/acquisition')).toEqual(['CLIENTS', 'PLATFORM']);
    expect(platformAreasForPage('/superadmin/acquisition/conversions')).toEqual(['PLATFORM']);
    expect(platformAreasForPage('/superadmin/integrations/whatsapp')).toEqual(['PLATFORM']);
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
    expect(platformAreasForPage('/superadmin/reviews')).toEqual(['OPERATIONS']);
    expect(platformAreasForPage('/superadmin/integrations/anthropic')).toEqual(['OPERATIONS']);
    // Páginas retiradas (Ops, terminal) caem no padrão restritivo: exigem todas as áreas.
    expect(platformAreasForPage('/superadmin/ops/cli')).toEqual([...PLATFORM_AREAS]);
    expect(platformAreasForPage('/superadmin/profile')).toEqual([]);
    expect(platformAreasForPage('/superadmin/notices')).toEqual(['PLATFORM']);
    expect(platformAreasForPage('/superadmin/settings')).toEqual([]);
  });
});
