import { expect, test } from '@playwright/test';
import * as net from 'node:net';
import { as, BASE, itemsOf, U, uid } from './30-helpers';

// OP (VPS) e DK (Docker Manager) — métricas ao vivo, histórico, regra de alerta (disparo + silêncio), checagem HTTP,
// containers protegidos (428/423, confirmação reforçada) e ciclo de vida de um container descartável.
// Age em contêineres e no SSH reais do host: roda só em instalação sintética, com autorização explícita.
test.skip(process.env.ORVYA_E2E_HOST_ACTIONS !== '1', 'Defina ORVYA_E2E_HOST_ACTIONS=1 somente em instalação sintética.');
test.describe.configure({ mode: 'serial' });

let sa: Awaited<ReturnType<typeof as>>;
let serverId = 'primary';
const cleanup: (() => Promise<unknown>)[] = [];
const dk = () => `/superadmin/ops/servers/${serverId}/docker`;

test.beforeAll(async ({ browser }) => {
  sa = await as(browser, U.sa);
  const servers = await sa.api.json('/superadmin/ops/servers');
  serverId = (servers.find((s: any) => s.isPrimary) ?? servers[0]).id;
});
test.afterAll(async () => {
  for (const f of cleanup.reverse()) await f().catch(() => undefined);
  await sa?.ctx.close();
});

async function freePort(): Promise<number> {
  for (let i = 0; i < 20; i++) {
    const port = 41000 + Math.floor(Math.random() * 8000);
    const ok = await new Promise<boolean>((res) => {
      const srv = net.createServer().once('error', () => res(false)).once('listening', () => srv.close(() => res(true)));
      srv.listen(port, '127.0.0.1');
    });
    if (ok) return port;
  }
  throw new Error('sem porta livre');
}

const stat = (p: import('@playwright/test').Page, label: string) => p.locator(`div:has(> span:text-is("${label}"))`).first();

test('OP-25 servidores: métricas ao vivo (CPU/memória/disco) e gráfico de histórico', async () => {
  const p = sa.page;
  await p.goto(`/superadmin/ops/servers/${serverId}`);
  await expect(p.getByRole('heading', { name: 'Servidores', exact: true })).toBeVisible();
  await expect(p.getByRole('tab', { name: 'Visão geral' })).toHaveAttribute('aria-selected', 'true');
  for (const label of ['CPU', 'Memória', 'Disco']) await expect(stat(p, label)).toContainText(/\d+([.,]\d+)?\s*%/, { timeout: 30_000 });
  await expect(stat(p, 'Uptime')).not.toContainText('—');
  const cur = await sa.api.json(`/superadmin/ops/servers/${serverId}/metrics/current`);
  expect(typeof cur.cpuPct).toBe('number');
  expect(cur.mem.total).toBeGreaterThan(0);
  expect(cur.mounts.some((m: any) => m.mount === '/' && m.inodesTotal > 0)).toBe(true);
  await expect(p.getByText('CPU %', { exact: true })).toBeVisible();
  await expect(p.locator('.recharts-surface').first()).toBeVisible();
  expect(await p.locator('.recharts-surface').count()).toBeGreaterThanOrEqual(4);
  await expect(p.locator('.recharts-surface path.recharts-curve, .recharts-surface .recharts-area-area').first()).toBeAttached();
  await expect(p.getByText(/Resolução: /)).toBeVisible();
  const hist = await sa.api.json(`/superadmin/ops/servers/${serverId}/metrics`, { range: '1h' });
  expect(hist.points.length).toBeGreaterThan(0);
});

test('OP-31 checagem HTTP: criar, executar agora e ver resultado OK', async () => {
  const p = sa.page;
  const name = `E2E30 healthz ${uid()}`;
  await p.goto(`/superadmin/ops/servers/${serverId}`);
  await p.getByRole('tab', { name: 'Checagens HTTP' }).click();
  await p.getByRole('button', { name: 'Adicionar checagem' }).click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('#ck-name').fill(name);
  await dlg.locator('#ck-url').fill(`${BASE}/api/v1/healthz`);
  await dlg.locator('#ck-int').fill('300');
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(p.getByText('Checagem criada.')).toBeVisible();
  const check = (await sa.api.json('/superadmin/ops/http-checks')).find((c: any) => c.name === name);
  cleanup.push(() => sa.api.del(`/superadmin/ops/http-checks/${check.id}`));
  const row = p.locator('tr', { hasText: name });
  await row.getByRole('button', { name: 'Executar agora' }).click();
  await expect(row.getByText(/OK 200/)).toBeVisible({ timeout: 30_000 });
  const results = itemsOf(await sa.api.json(`/superadmin/ops/http-checks/${check.id}/results`));
  expect(results[0]?.ok ?? results[0]?.status === 200).toBeTruthy();
});

test('OP-29 regra de alerta: criar pela UI, disparar e silenciar', async () => {
  test.setTimeout(300_000);
  const p = sa.page;
  const name = `E2E30 memória ${uid()}`;
  await p.goto('/superadmin/ops/alerts');
  await expect(p.getByRole('heading', { name: 'Alertas', exact: true })).toBeVisible();
  await p.getByRole('tab', { name: 'Regras' }).click();
  await p.getByRole('button', { name: 'Adicionar regra' }).click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('#ar-name').fill(name);
  await dlg.locator('#ar-metric').selectOption('mem');
  await dlg.locator('#ar-op').selectOption('>');
  await dlg.locator('#ar-th').fill('1');
  await dlg.locator('#ar-for').fill('60');
  await dlg.locator('#ar-target').fill(`e2e30-alerta-${uid()}@e2e.test`);
  await dlg.getByRole('button', { name: 'Salvar' }).click();
  await expect(p.getByText('Regra criada.')).toBeVisible();
  const rule = (await sa.api.json('/superadmin/ops/alert-rules')).find((r: any) => r.name === name);
  cleanup.push(() => sa.api.del(`/superadmin/ops/alert-rules/${rule.id}`));
  await expect(p.locator('tr', { hasText: name })).toBeVisible();
  // memória > 1% dispara após a duração mínima (avaliação a cada minuto)
  await expect
    .poll(async () => (await sa.api.json('/superadmin/ops/alert-rules')).find((r: any) => r.id === rule.id)?.state, { timeout: 240_000, intervals: [10_000] })
    .toBe('FIRING');
  await p.reload();
  await p.getByRole('tab', { name: /Disparados/ }).click();
  const row = p.locator('tr', { hasText: name });
  await row.getByRole('button', { name: 'Silenciar' }).click();
  await p.getByRole('menuitem', { name: 'Por 1 hora' }).click();
  await expect(p.getByText('Alerta silenciado.')).toBeVisible();
  const after = (await sa.api.json('/superadmin/ops/alert-rules')).find((r: any) => r.id === rule.id);
  expect(new Date(after.silencedUntil).getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
});

test('DK-33/34/35 containers: orvya-postgres-1 protegido; parar exige nome + aceite (428); proxy e volume → 423', async () => {
  const p = sa.page;
  await p.goto('/superadmin/ops/docker');
  await expect(p.getByRole('heading', { name: 'Contêineres', exact: true })).toBeVisible();
  const row = p.locator('tr', { hasText: 'orvya-postgres-1' });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row.getByLabel('Protegido')).toBeVisible();
  // UI: modal de confirmação reforçada — o botão só habilita com o nome exato + aceite; cancelamos sem parar
  await row.getByRole('button', { name: 'Parar' }).click();
  const dlg = p.getByRole('dialog');
  await expect(dlg.getByText('orvya-postgres-1 é um contêiner protegido da plataforma.')).toBeVisible();
  const confirm = dlg.getByRole('button', { name: 'Parar' });
  await expect(confirm).toBeDisabled();
  await dlg.locator('#ops-confirm-name').fill('orvya-postgres');
  await dlg.getByLabel('Entendo que isso pode interromper a plataforma').check();
  await expect(confirm).toBeDisabled();
  await dlg.locator('#ops-confirm-name').fill('orvya-postgres-1');
  await expect(confirm).toBeEnabled();
  await dlg.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dlg).toHaveCount(0);
  // a ação de Remover não é oferecida para protegidos
  await row.getByRole('button', { name: 'Mais ações de orvya-postgres-1' }).click();
  await expect(p.getByRole('menuitem', { name: 'Remover' })).toHaveCount(0);
  await p.keyboard.press('Escape');

  const list = await sa.api.json(`${dk()}/containers`);
  const pg = list.find((c: any) => c.name === 'orvya-postgres-1');
  expect(pg.protected).toBe(true);
  const r428 = await sa.api.post(`${dk()}/containers/${pg.id}/stop`, {});
  expect(r428.status()).toBe(428);
  expect(JSON.stringify(await r428.json())).toContain('CONFIRMATION_REQUIRED');
  const wrong = await sa.api.post(`${dk()}/containers/${pg.id}/stop`, { confirmName: 'orvya-postgres', acknowledgeProtected: true });
  expect(wrong.status()).toBe(428);
  expect((await sa.api.del(`${dk()}/containers/${pg.id}`, {})).status()).toBe(423);
  const proxy = list.find((c: any) => c.role === 'docker-proxy' || /docker-socket-proxy/.test(c.name));
  if (proxy) expect((await sa.api.post(`${dk()}/containers/${proxy.id}/stop`, {})).status()).toBe(423);
  expect((await sa.api.del(`${dk()}/volumes/orvya_pgdata`)).status()).toBe(423);
  // o postgres continua rodando
  expect((await sa.api.json(`${dk()}/containers`)).find((c: any) => c.name === 'orvya-postgres-1').state).toBe('running');
});

test('DK-32 especificação inválida: bind de "/" pela UI e privileged pela API são rejeitados com mensagem', async () => {
  const p = sa.page;
  await p.goto('/superadmin/ops/docker');
  await p.getByRole('button', { name: 'Adicionar contêiner' }).click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('#cf-name').fill(`e2e30-bad-${uid()}`);
  await dlg.locator('#cf-image').fill('nginx:1.27-alpine');
  await dlg.getByRole('button', { name: /Adicionar montagem/ }).click();
  await dlg.getByLabel('Tipo').last().selectOption('bind');
  await dlg.getByLabel('Origem').last().fill('/');
  await dlg.getByLabel('Destino').last().fill('/host');
  await dlg.getByRole('button', { name: 'Validar' }).click();
  await expect(dlg.getByText('A especificação contém configurações não permitidas:')).toBeVisible();
  await expect(dlg.locator('li', { hasText: /mounts/ }).first()).toBeVisible();
  await dlg.getByRole('button', { name: 'Criar' }).click();
  await expect(p.getByText('Revise os campos indicados').first()).toBeVisible();
  await dlg.getByRole('button', { name: 'Cancelar' }).click();

  const base = { name: `e2e30-bad-${uid()}`, image: 'nginx:1.27-alpine', pull: false, env: [], ports: [], mounts: [] };
  for (const spec of [{ ...base, privileged: true }, { ...base, mounts: [{ type: 'bind', source: '/', target: '/host', readOnly: true }] }, { ...base, networkMode: 'host' }]) {
    const v = await sa.api.post(`${dk()}/containers/validate`, { spec });
    const body = await v.json();
    expect(body.valid === false || v.status() === 422, JSON.stringify(body)).toBe(true);
    const c = await sa.api.post(`${dk()}/containers`, { spec });
    expect(c.status(), await c.text()).toBe(422);
    const err = await c.json();
    expect(JSON.stringify(err)).toContain('SPEC_INVALID');
    expect((err.error?.details?.violations ?? err.details?.violations ?? []).length).toBeGreaterThan(0);
  }
});

test('DK container descartável: criar (UI) → rodando → logs → parar → remover', async () => {
  test.setTimeout(240_000);
  const p = sa.page;
  const name = `e2e30-nginx-${uid()}`;
  const port = await freePort();
  cleanup.push(async () => {
    const c = (await sa.api.json(`${dk()}/containers`)).find((x: any) => x.name === name);
    if (c) await sa.api.del(`${dk()}/containers/${c.id}`, { force: true });
  });
  await p.goto('/superadmin/ops/docker');
  await p.getByRole('button', { name: 'Adicionar contêiner' }).click();
  const dlg = p.getByRole('dialog');
  await dlg.locator('#cf-name').fill(name);
  await dlg.locator('#cf-image').fill('nginx:1.27-alpine');
  await dlg.getByRole('button', { name: /Adicionar porta/ }).click();
  await dlg.getByLabel('IP do host').last().selectOption('127.0.0.1');
  await dlg.getByLabel('Porta do host').last().fill(String(port));
  await dlg.getByLabel('Porta do contêiner').last().fill('80');
  await dlg.getByRole('button', { name: 'Validar' }).click();
  await expect(p.getByText('Especificação válida.').first()).toBeVisible();
  await dlg.getByRole('button', { name: 'Criar' }).click();
  // O aviso da criação acompanha a operação no agente até o resultado.
  await expect(p.getByText(/em execução…|Operação concluída\./).first()).toBeVisible();
  await expect
    .poll(async () => (await sa.api.json(`${dk()}/containers`)).find((x: any) => x.name === name)?.state, { timeout: 150_000, intervals: [3000] })
    .toBe('running');
  // o nginx responde na porta local
  await expect.poll(async () => (await fetch(`http://127.0.0.1:${port}/`).then((r) => r.status).catch(() => 0)), { timeout: 20_000 }).toBe(200);
  // fecha o modal de operação, se aberto
  const opClose = p.getByRole('dialog').getByRole('button', { name: 'Fechar' });
  if (await opClose.isVisible().catch(() => false)) await opClose.click();
  await p.reload();
  const row = p.locator('tr', { hasText: name });
  await expect(row).toBeVisible();
  await expect(row.getByLabel('Protegido')).toHaveCount(0);
  // logs
  await row.getByRole('button', { name: 'Logs' }).click();
  const drawer = p.getByRole('dialog', { name });
  await expect(drawer.getByText(/nginx|start worker process|Configuration complete/i).first()).toBeVisible({ timeout: 30_000 });
  await drawer.getByRole('button', { name: 'Fechar' }).click();
  // parar (confirmação simples)
  await row.getByRole('button', { name: 'Parar' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Parar' }).click();
  // (o Chromium, rodando no mesmo host do Docker, pode abortar a requisição com ERR_NETWORK_CHANGED quando a
  // interface do container cai — por isso a verificação é feita pelo estado e não pelo toast)
  await expect.poll(async () => (await sa.api.json(`${dk()}/containers`)).find((x: any) => x.name === name)?.state, { timeout: 60_000 }).toBe('exited');
  // remover
  await p.reload();
  await p.locator('tr', { hasText: name }).getByRole('button', { name: `Mais ações de ${name}` }).click();
  await p.getByRole('menuitem', { name: 'Remover' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Remover' }).click();
  await expect.poll(async () => (await sa.api.json(`${dk()}/containers`)).some((x: any) => x.name === name), { timeout: 60_000 }).toBe(false);
  // auditoria/operações registradas
  const ops = itemsOf(await sa.api.json('/superadmin/ops/operations', { pageSize: 50 }));
  const kinds = ops.filter((o: any) => o.target === name).map((o: any) => o.kind);
  for (const k of ['docker.container.create', 'docker.container.stop', 'docker.container.remove']) expect(kinds).toContain(k);
});
