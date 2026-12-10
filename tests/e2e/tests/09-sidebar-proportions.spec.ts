import { expect, test, type Locator } from '@playwright/test';
import { seedCsrfCookie, themeColor } from './helpers';

async function expectSidebarIconSizes(nav: Locator, size: number) {
  const icons = nav.locator('[data-sidebar="menu-button"] > [data-symbol]:first-child');
  await expect(icons.first()).toHaveCSS('width', `${size}px`);
  const measurements = await icons.evaluateAll((elements) => elements.map((icon) => {
    const path = icon.querySelector('path')!;
    const bounds = path.getBBox();
    const matrix = path.getScreenCTM()!;
    return {
      symbol: icon.getAttribute('data-symbol'),
      width: icon.getBoundingClientRect().width,
      height: icon.getBoundingClientRect().height,
      drawing: Math.max(bounds.width * matrix.a, bounds.height * matrix.d),
    };
  }));
  for (const { symbol, width, height, drawing } of measurements) {
    expect(width, symbol ?? undefined).toBe(size);
    expect(height, symbol ?? undefined).toBe(size);
    expect(drawing / size, symbol ?? undefined).toBeGreaterThanOrEqual(0.8);
    expect(drawing / size, symbol ?? undefined).toBeLessThanOrEqual(0.95);
  }
}

// Sessões fictícias: estes cenários nunca consultam nem alteram a API real.
const session = (kind: 'office' | 'admin') => ({
  sessionKind: 'APP',
  user: {
    id: 'ui-user', name: 'Revisão da interface', email: 'ui@example.test', hasPhoto: false,
    platformRole: kind === 'admin' ? 'SUPER_ADMIN' : 'NONE',
    platformAreas: ['CLIENTS', 'PLATFORM', 'BILLING'], isPrimarySuperAdmin: kind === 'admin',
  },
  tenant: kind === 'office' ? {
    id: 'ui-tenant', name: 'Escritório de demonstração', status: 'ACTIVE', readOnly: false,
    subscriptionStatus: 'ACTIVE', trialEndsAt: null, trialDaysLeft: null,
  } : null,
  membership: kind === 'office' ? {
    userId: 'ui-user', profile: 'COORDINATOR', isAdmin: true,
    canAccessFinancial: true, canAccessHonoraries: true, teamIds: [],
  } : null,
  memberships: [], impersonation: null, plan: null,
  features: { workflows: true, publications: true },
  preferences: {
    timezone: 'America/Sao_Paulo', notificationPrefs: {}, widgetsConfig: {},
    icalToken: '',
  },
});

// A aba identifica a tarefa e o escritório; o H1 da página entra no título assim que ela carrega.
// O título da aba é fixo no aplicativo.
const pageTitle = (_page: string) => 'Orvya';

test('páginas abrem com foco no título, nunca em campo, e a navegação continua disponível pelo teclado', async ({ page }) => {
  await page.route('**/api/v1/**', (route) => route.fulfill({
    json: new URL(route.request().url()).pathname.endsWith('/auth/me') ? session('office') : [],
  }));
  const title = page.getByRole('heading', { level: 1 });
  await page.goto('/app/profile/identification');
  await expect(page).toHaveTitle(pageTitle('Meu perfil'));
  await expect(title).toBeFocused();
  const contacts = page.getByRole('navigation', { name: 'Menu principal', exact: true }).getByRole('link', { name: 'Contatos', exact: true });
  await contacts.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveTitle(pageTitle('Contatos'));
  await expect(title).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  await expect(title).not.toBeFocused();
  await page.goto('/app/contacts/new');
  await expect(page).toHaveTitle(pageTitle('Adicionar contato'));
  await expect(title).toBeFocused();
});

test('perfil: foto ampliada, apelido oculto e espaçamento do cabeçalho', async ({ page }) => {
  await page.route('**/api/v1/**', (route) => route.fulfill({
    json: new URL(route.request().url()).pathname.endsWith('/auth/me')
      ? { ...session('office'), user: { ...session('office').user, nickname: 'Apelido preservado' } }
      : [],
  }));
  await page.goto('/app/profile/identification');
  // A foto fica no cartão único da Identificação, sem título próprio: o avatar é o botão de envio.
  const photo = page.getByRole('button', { name: /^(Enviar|Alterar) foto$/ });
  await expect(photo.locator('[data-slot="avatar"]')).toHaveCSS('width', '90px');
  await expect(photo.locator('[data-slot="avatar"]')).toHaveCSS('height', '90px');
  await expect(photo.locator('[data-slot="avatar-fallback"]')).toHaveCSS('font-size', '34px');
  await expect(photo.locator('[data-slot="avatar-fallback"]')).toHaveCSS('font-weight', '500');
  await expect(page.getByRole('textbox', { name: 'Apelido', exact: true })).toHaveCount(0);
  await expect(page.locator('#p-nick')).toBeHidden();
  await expect(page.locator('#p-nick')).toHaveValue('Apelido preservado');
  const profile = page.getByRole('banner').getByRole('button', { name: session('office').user.name, exact: true });
  // No cabeçalho, a pessoa é o ícone circle-user (24 px), sem o avatar.
  await expect(profile.locator('[data-symbol="circle-user"]')).toHaveCSS('width', '24px');
  await expect(profile.locator('[data-symbol="circle-user"]')).toHaveCSS('height', '24px');
  await expect(profile.locator('[data-slot="avatar"]')).toHaveCount(0);
  await expect(page.getByRole('banner').locator('button[aria-label="Comentários"]')).toBeHidden();
  const currentTab = page.locator('a[data-slot="navigation-menu-link"]', { hasText: 'Identificação' });
  await expect(currentTab).toHaveAttribute('aria-current', 'page');
  await expect(currentTab).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  // Aba atual do Astrea: texto na cor do texto e só a borda inferior no azul 400.
  await expect(currentTab).toHaveCSS('color', await themeColor(page, '--foreground'));
  await expect(currentTab).toHaveCSS('border-bottom-color', await themeColor(page, '--identity-primary-400'));
  for (const button of await page.locator('header > .ml-auto > button').all()) {
    await expect(button).toHaveCSS('margin-left', '2px');
  }
});

for (const kind of ['office', 'admin'] as const) {
  for (const width of [390, 768, 1366]) {
    test(`sidebar ${kind}: recuos, proporções e navegação em ${width}px`, async ({ page }, info) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/api/v1/**', async (route) => {
        const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
        const json = path === '/auth/me' ? session(kind)
          : path === '/alerts/counts' ? { unread: 3 }
          : ['/contacts', '/matters/search', '/lawsuit-monitors'].includes(path)
            ? { items: [], total: 0, grandTotal: 0, nextCursor: null }
            // Listagens do painel (Contas e usuários) usam a página `{ data, page, pageSize, total }`.
            : path === '/superadmin/tenants' ? { data: [], page: 1, pageSize: 30, total: 0 }
            : [];
        await route.fulfill({ json });
      });
      await page.setViewportSize({ width, height: 900 });
      await page.goto(kind === 'office' ? '/app/contacts' : '/superadmin/accounts');
      const nav = page.getByRole('navigation', { name: kind === 'office' ? 'Menu principal' : 'Menu do Console Admin', exact: true });
      if (width < 1024) await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
      await expect(nav).toBeVisible();
      if (width < 768) {
        const header = page.getByRole('banner');
        const headerBox = (await header.boundingBox())!;
        const panel = page.locator('.mobile-menu-frame');
        await expect(panel).toHaveCSS('width', `${width}px`);
        await expect.poll(async () => (await nav.boundingBox())?.y).toBe(headerBox.y + headerBox.height);
        const box = (await nav.boundingBox())!;
        expect(box.y + box.height).toBe(900);
        await expect(header.getByRole('button', { name: 'Fechar menu' })).toBeVisible();
        await expect(page.locator('#conteudo')).toHaveAttribute('inert', '');
      }
      // Itens do menu principal com 40 px de altura, no escritório e no Super Admin.
      const first = nav.locator('[data-slot="sidebar-menu-button"]').first();
      await expect(first).toHaveCSS('height', '40px');
      await expect(first).toHaveCSS('font-size', '14px');
      const current = nav.locator('[data-slot="sidebar-menu-button"][aria-current="page"]');
      const normal = nav.locator('[data-slot="sidebar-menu-button"]:not([aria-current="page"])').first();
      await expect(current).toHaveCount(1);
      const normalStyle = await normal.evaluate((link) => getComputedStyle(link).backgroundColor);
      // A página atual ganha o fundo do hover; o peso continua regular.
      await expect(current).not.toHaveCSS('background-color', normalStyle);
      await expect(normal).toHaveCSS('font-weight', '400');
      await expect(current).toHaveCSS('font-weight', '400');
      if (width >= 1024) {
        await normal.hover();
        await expect(normal).toHaveCSS('font-weight', '400');
        await current.hover();
        await expect(current).toHaveCSS('font-weight', '400');
      }
      const measures = await nav.evaluate((element) => {
        const links = [...element.querySelectorAll<HTMLElement>('[data-slot="sidebar-menu-button"]')];
        const first = links[0];
        const navBox = element.getBoundingClientRect();
        const linkBox = first.getBoundingClientRect();
        return {
          inset: linkBox.left - navBox.left,
          padding: parseFloat(getComputedStyle(first).paddingLeft),
          iconGap: parseFloat(getComputedStyle(first).gap),
          itemGap: parseFloat(getComputedStyle(first.parentElement!.parentElement!).gap),
          overflow: element.scrollWidth > element.clientWidth + 1,
          contained: links.every((link) => {
            const box = link.getBoundingClientRect();
            return box.left >= navBox.left + 12 && box.right <= navBox.right - 12;
          }),
        };
      });
      expect(measures.inset).toBeGreaterThanOrEqual(16);
      expect(measures.padding).toBeGreaterThanOrEqual(12);
      expect(measures.iconGap).toBeGreaterThanOrEqual(8);
      expect(measures.itemGap).toBe(1);
      await expectSidebarIconSizes(nav, 20);
      expect(measures.overflow).toBe(false);
      expect(measures.contained).toBe(true);
      await first.focus();
      await expect(first).toBeFocused();
      await page.evaluate(() => document.fonts.ready);
      if (kind === 'office' && width >= 1024) {
        const search = page.getByRole('search', { name: 'Pesquisa global' });
        await expect(search).toHaveCSS('width', '280px');
        await search.hover();
        await expect(search).toHaveCSS('width', '480px');
        await expect(search.locator('[data-symbol="search"]')).toHaveCSS('width', '20px');
        // A busca começa à esquerda do espaço disponível no cabeçalho.
        const searchBox = await search.boundingBox();
        const slotBox = await search.locator('..').boundingBox();
        expect(Math.abs(searchBox!.x - slotBox!.x)).toBeLessThanOrEqual(1);
        const profile = page.getByRole('button', { name: 'Revisão da interface', exact: true });
        await expect(profile).toHaveCSS('background-color', await themeColor(page, '--border'));
        await profile.hover();
        await expect(profile).toHaveCSS('background-color', await themeColor(page, '--border'));
        await profile.click();
        await expect(page.getByRole('menuitem', { name: 'Meu perfil', exact: true })).toBeVisible();
        expect(await page.locator('body').getAttribute('data-scroll-locked')).toBeNull();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('button', { name: 'Resultados de buscas', exact: true }).locator('[data-slot="search-results-icon"]')).toBeVisible();
        await search.getByRole('combobox', { name: 'Pesquisar', exact: true }).fill('Ana');
        await expect(page.locator('[data-slot="popover-content"]').filter({ has: page.getByRole('listbox', { name: 'Sugestões de pesquisa' }) })).toHaveCSS('width', '720px');
        await page.keyboard.press('Escape');
      }
      await page.screenshot({ path: info.outputPath(`sidebar-${kind}-${width}.png`) });
      if (width >= 1024) {
        // Menu recuado: 72 px, alvos de 48 × 40 px na mesma altura do expandido e ícones de 24 px; lembrado ao recarregar.
        const expandedTop = (await first.boundingBox())!.y;
        await nav.getByRole('button', { name: 'Recolher menu', exact: true }).click();
        await expect(page.locator('[data-slot="sidebar-container"]')).toHaveCSS('width', '72px');
        await expect(first).toHaveCSS('width', '48px');
        await expect(first).toHaveCSS('height', '40px');
        await expectSidebarIconSizes(nav, 24);
        expect(Math.abs((await first.boundingBox())!.y - expandedTop)).toBeLessThanOrEqual(1);
        await page.screenshot({ path: info.outputPath(`sidebar-${kind}-${width}-recuado.png`) });
        await page.reload();
        await nav.getByRole('button', { name: 'Expandir menu', exact: true }).click();
        await expect(nav.getByRole('button', { name: 'Recolher menu', exact: true })).toBeVisible();
      }
      if (width < 1024) {
        const expectClosed = async () => {
          if (width < 768) await expect(nav).not.toBeVisible();
          else {
            // A gaveta de tablet permanece montada, fora da tela e sem foco/interação.
            await expect(page.locator('[data-slot="sidebar-container"]')).toHaveAttribute('inert', '');
            await expect.poll(async () => {
              const box = await nav.boundingBox();
              return box ? box.x + box.width : 0;
            }).toBeLessThanOrEqual(1);
          }
        };
        await page.getByRole('button', { name: 'Fechar menu', exact: true }).click();
        await expectClosed();
        await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
        await expect(nav).toBeVisible();
        await first.click();
        await expectClosed();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      expect(errors).toEqual([]);
    });
  }
}
