import AxeBuilder from '@axe-core/playwright';
import { expect, test, type BrowserContext } from '@playwright/test';
import { authedContext, coordinator } from './10-helpers';

// Acessibilidade (axe): Área de trabalho, Agenda e Kanban sem violações "critical"
let coord: BrowserContext;
test.beforeAll(async ({ browser }) => {
  coord = await authedContext(browser, coordinator);
});
test.afterAll(async () => {
  await coord?.close();
});

for (const [name, path, ready] of [
  ['Área de trabalho', '/app/workspace', /^(Bom dia|Boa tarde|Boa noite), /],
  ['Agenda', '/app/calendar', 'Agenda'],
  ['Kanban', '/app/kanban', 'CRM'],
] as const) {
  test(`axe: ${name} sem violações críticas`, async () => {
    const page = await coord.newPage();
    await page.goto(path);
    await expect(page.getByRole('heading', { name: ready }).first()).toBeVisible();
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await page.waitForTimeout(800);
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    const critical = r.violations.filter((v) => v.impact === 'critical');
    const summary = critical.map((v) => `${v.id}: ${v.help} → ${v.nodes.map((n) => n.target.join(' ')).slice(0, 5).join(' | ')}`);
    expect(summary, summary.join('\n')).toEqual([]);
    await page.close();
  });
}
