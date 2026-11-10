import { expect, test, type Page } from '@playwright/test';
import { as, PW, U, uid } from './30-helpers';

// Age em contêineres e no SSH reais do host: roda só em instalação sintética, com autorização explícita.
test.skip(process.env.ORVYA_E2E_HOST_ACTIONS !== '1', 'Defina ORVYA_E2E_HOST_ACTIONS=1 somente em instalação sintética.');

test('CLI retoma diretório, variáveis e processos após navegar, recarregar e fechar a página', async ({ browser }) => {
  test.setTimeout(120_000);
  const { ctx, page: initialPage } = await as(browser, process.env.E2E_SA_EMAIL ?? U.sa, process.env.E2E_SA_PASSWORD ?? PW);
  let page = initialPage;
  const marker = uid();
  const connected = () => page.getByRole('status').filter({ hasText: 'Conectado como root' });
  const command = async (target: Page, value: string, output: string) => {
    const input = target.getByRole('textbox', { name: 'Entrada do terminal SSH' });
    await input.pressSequentially(value, { delay: 1 });
    await input.press('Enter');
    await expect(target.locator('.xterm-accessibility-tree')).toContainText(output);
  };
  try {
    await page.goto('/superadmin/ops/cli');
    await expect(connected()).toBeVisible({ timeout: 25_000 });
    await command(page, `export ORVYA_E2E_CLI=${marker}; ORVYA_E2E_CLI_DIR=$PWD; cd /tmp; sleep 120 & ORVYA_E2E_CLI_PID=$!; printf '\\nROOT_%s\\n' "$(id -un)"`, 'ROOT_root');

    await page.getByRole('link', { name: 'Visão geral', exact: true }).click();
    await page.getByRole('link', { name: 'Abrir terminal CLI', exact: true }).click();
    await expect(connected()).toBeVisible({ timeout: 25_000 });
    await command(page, `printf '\\nNAV_%s_%s\\n' "$ORVYA_E2E_CLI" "$PWD"`, `NAV_${marker}_/tmp`);

    await page.reload();
    await expect(connected()).toBeVisible({ timeout: 25_000 });
    await command(page, `printf '\\nRELOAD_%s_%s\\n' "$ORVYA_E2E_CLI" "$PWD"`, `RELOAD_${marker}_/tmp`);

    await page.close();
    page = await ctx.newPage();
    await page.goto('/superadmin/ops/cli');
    await expect(connected()).toBeVisible({ timeout: 25_000 });
    await command(page, `printf '\\nRETURN_%s_%s\\n' "$ORVYA_E2E_CLI" "$PWD"; kill -0 "$ORVYA_E2E_CLI_PID" && printf '\\nPROCESS_ALIVE_%s\\n' "$ORVYA_E2E_CLI"`, `PROCESS_ALIVE_${marker}`);
    await expect(page.locator('.xterm-accessibility-tree')).toContainText(`RETURN_${marker}_/tmp`);
  } finally {
    if (!page.isClosed() && await connected().isVisible().catch(() => false)) {
      await command(page, 'if [ -n "$ORVYA_E2E_CLI_PID" ]; then kill "$ORVYA_E2E_CLI_PID" 2>/dev/null; fi; cd "${ORVYA_E2E_CLI_DIR:-/root}"; unset ORVYA_E2E_CLI ORVYA_E2E_CLI_PID ORVYA_E2E_CLI_DIR; printf "\\nCLI_CLEANUP_OK\\n"', 'CLI_CLEANUP_OK');
    }
    await ctx.close();
  }
});
