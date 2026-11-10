import AxeBuilder from '@axe-core/playwright';
import type { Page, TestInfo } from '@playwright/test';

export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

type Node = { id: string; impact?: string | null; html: string; target: string; summary?: string };

/** Executa o axe e anexa o registro completo ao relatório do teste. */
export async function auditA11y(page: Page, info: TestInfo, name: string, configure = (builder: AxeBuilder) => builder) {
  const result = await configure(new AxeBuilder({ page }).withTags(WCAG_TAGS)).analyze();
  const nodes: Node[] = result.violations.flatMap((violation) =>
    violation.nodes.map((node) => ({
      id: violation.id,
      impact: violation.impact,
      html: node.html,
      target: node.target.join(' '),
      summary: node.failureSummary,
    })),
  );
  await info.attach(`a11y-${name}.json`, { body: Buffer.from(JSON.stringify({ violations: result.violations }, null, 2)), contentType: 'application/json' });
  return { unexpected: nodes };
}
