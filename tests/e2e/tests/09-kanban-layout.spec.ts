import { expect, test } from '@playwright/test';
import { login } from './ui-helpers';

test.skip(process.env.ORVYA_DEV_E2E !== '1', 'Auditoria explícita contra os dados fictícios.');

for (const width of [1366, 768, 390]) {
  test(`Kanban: oito colunas e quarenta cartões rolam na página e, lado a lado, só na faixa do quadro em ${width}px`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000);
    await login(page);
    const boards = await (await page.request.get('/api/v1/kanban/boards')).json();
    const original = boards.find((board: { isDefault: boolean }) => board.isDefault);
    expect(original).toBeTruthy();
    const cards = await (
      await page.request.get(
        `/api/v1/kanban/boards/${original.id}/columns/${original.columns[0].id}/cards?limit=1`,
      )
    ).json();
    expect(cards.items.length).toBeGreaterThan(0);
    const columns = Array.from({ length: 8 }, (_, index) => ({
      ...original.columns[0],
      id: `audit-col-${index}`,
      name: `Lista ${index + 1}`,
      position: index + 1,
    }));
    const board = { ...original, id: 'audit-layout', name: 'Quadro de validação', columns };
    await page.route('**/api/v1/kanban/boards', (route) => route.fulfill({ json: [board] }));
    await page.route('**/api/v1/kanban/boards/audit-layout/columns/*/cards?**', (route) => {
      const url = new URL(route.request().url());
      const many = url.pathname.includes('/audit-col-0/');
      const offset = url.searchParams.has('cursor') ? 30 : 0;
      const total = many ? 40 : 1;
      const items = Array.from({ length: many ? (offset ? 10 : 30) : 1 }, (_, index) => ({
        ...cards.items[0],
        id: `${url.pathname}-${offset + index}`,
        title: `Cartão ${offset + index + 1}`,
      }));
      return route.fulfill({ json: { items, total, nextCursor: many && !offset ? 'audit-page-2' : null } });
    });
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/app/kanban?board=audit-layout');
    const lists = page.getByRole('region', { name: /^Coluna Lista/ });
    await expect(lists).toHaveCount(8);
    const first = page.getByRole('region', { name: 'Coluna Lista 1', exact: true });
    await expect(first.locator('article')).toHaveCount(30);
    await first.getByRole('button', { name: 'Próxima página', exact: true }).click();
    await expect(first.locator('article')).toHaveCount(10);
    await first.getByRole('button', { name: 'Página anterior', exact: true }).click();
    await expect(first.locator('article')).toHaveCount(30);
    const state = await lists.evaluateAll((elements) => {
      const scrolls = (element: Element) => {
        const style = getComputedStyle(element);
        return /(auto|scroll)/.test(`${style.overflowX} ${style.overflowY}`);
      };
      return {
        internalScrollers: elements
          .flatMap((element) => [element, ...element.querySelectorAll('*')])
          .filter(scrolls)
          .map((element) => element.className),
        outsideViewport: elements.some((element) => element.getBoundingClientRect().right > innerWidth + 1),
        pageGrows: document.documentElement.scrollHeight > innerHeight,
        horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
      };
    });
    const positions = await lists.evaluateAll((elements) =>
      elements.map((element) => ({
        top: element.getBoundingClientRect().top,
        left: element.getBoundingClientRect().left,
      })),
    );
    // A partir de 768 px as colunas ficam numa só faixa, com rolagem horizontal própria; no celular, empilhadas.
    const sideBySide = width >= 768;
    if (sideBySide) expect(positions.every((position) => Math.abs(position.top - positions[0].top) < 1)).toBe(true);
    else expect(positions[1].top).toBeGreaterThan(positions[0].top);
    const strip = page.getByRole('region', { name: /^Etapas do quadro / });
    expect(await strip.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(sideBySide);
    await expect(strip).toHaveAttribute('tabindex', '0');
    expect(state).toEqual({
      internalScrollers: [],
      outsideViewport: sideBySide,
      pageGrows: true,
      horizontalOverflow: false,
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: info.outputPath(`kanban-${width}.png`) });
  });
}
