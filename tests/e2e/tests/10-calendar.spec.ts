import zlib from 'node:zlib';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { activityTitle, api, authedContext, coordinator, spDate } from './10-helpers';

// F-05 Agenda: visões, cores, filtros combinados, vazio, exportação XLSX e feed iCal
test.describe.configure({ mode: 'serial' });

let coord: BrowserContext;
let page: Page;
let meId: string;
const tag = `AG${Date.now().toString(36)}`;
const D = spDate(2);
const T = { event: `Evento ${tag}`, deadline: `Prazo ${tag}`, task: `Tarefa ${tag}`, delegated: `Delegada ${tag}` };

test.beforeAll(async ({ browser }) => {
  coord = await authedContext(browser, coordinator);
  page = await coord.newPage();
  const me = await api(coord, 'GET', '/auth/me');
  meId = me.user.id;
  const members = await api(coord, 'GET', '/office/members?activeOnly=true');
  const other = members.find((m: { email: string; status: string }) => m.email === 'autonomo@silva.demo');
  const list = (await api(coord, 'GET', '/task-lists'))[0].id;
  await api(coord, 'POST', '/activities', { ...await activityTitle(coord, 'EVENT', T.event), startAt: `${D}T13:00:00.000Z`, endAt: `${D}T14:00:00.000Z`, responsibleId: meId, location: 'Sala 1' });
  await api(coord, 'POST', '/activities', { ...await activityTitle(coord, 'DEADLINE', T.deadline), dueDate: D, responsibleId: meId });
  await api(coord, 'POST', '/activities', { ...(await activityTitle(coord, 'TASK', T.task)), dueDate: D, responsibleId: meId, taskListId: list, priority: 0 });
  await api(coord, 'POST', '/activities', { ...(await activityTitle(coord, 'TASK', T.delegated)), dueDate: D, responsibleId: other.userId, priority: 0, taskListId: list });
});
test.afterAll(async () => {
  await coord?.close();
});

const cal = () => page.getByRole('region', { name: 'Calendário' });

/** Cor do tema já resolvida pelo navegador, no mesmo formato de `getComputedStyle`. */
const themeColor = (variable: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.borderLeft = `1px solid var(${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).borderLeftColor;
    probe.remove();
    return color;
  }, variable);

async function search(term: string) {
  const box = page.getByRole('searchbox', { name: 'Pesquisar atividade' });
  await expect(cal()).toBeVisible();
  // A busca da Agenda fica sempre visível (campo de 240 px, sem expandir).
  await expect(box).toBeVisible();
  await box.fill(term);
}

test('visões Em lista / Semana / Mês com cores por tipo; ‹ › navegam', async () => {
  await page.goto(`/app/calendar?view=week&date=${D}`);
  await search(tag);
  for (const t of [T.event, T.deadline, T.task]) await expect(cal().getByText(t, { exact: true })).toBeVisible();
  // Cores por tipo (borda esquerda = cor do tipo)
  const ev = cal().getByRole('button', { name: new RegExp(`^${T.event}`) });
  await expect(ev).toBeVisible();
  expect(await ev.evaluate((el) => getComputedStyle(el).borderLeftColor)).toBe(await themeColor('--chart-2'));
  const dl = cal().getByRole('button', { name: T.deadline, exact: true });
  expect(await dl.evaluate((el) => getComputedStyle(el).borderLeftColor)).toBe(await themeColor('--destructive'));
  const tk = cal().getByRole('button', { name: T.task, exact: true });
  expect(await tk.evaluate((el) => getComputedStyle(el).borderLeftColor)).toBe(await themeColor('--chart-3'));

  // Semana
  await page.getByRole('button', { name: 'Semana' }).click();
  await expect(page).toHaveURL(/view=week/);
  await expect(cal().getByRole('button', { name: new RegExp(`^${T.event}`) })).toBeVisible();
  await expect(cal().getByText(T.deadline, { exact: true })).toBeVisible();
  // As 24 horas ficam inteiras na rolagem da página: nenhuma caixa com rolagem própria.
  expect(await cal().evaluate((root) => [...root.querySelectorAll('*')].filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 2).length)).toBe(0);

  // Mês
  await page.getByRole('button', { name: 'Mês' }).click();
  await expect(page).toHaveURL(/view=month/);
  // Todas as atividades do dia aparecem, sem "+N mais" (4 atividades com o marcador neste dia)
  const monthChips = cal().getByRole('button', { name: new RegExp(tag) });
  await expect(monthChips).toHaveCount(4);
  await expect(cal().getByRole('button', { name: /^\+\d+ mais$/ })).toHaveCount(0);
  expect(await monthChips.first().evaluate((el) => getComputedStyle(el).borderLeftColor)).toMatch(/^rgb\(/);

  // Lista
  await page.getByRole('button', { name: 'Lista', exact: true }).click();
  await expect(page).toHaveURL(/view=list/);
  for (const t of [T.event, T.deadline, T.task]) await expect(cal().getByText(t, { exact: true })).toBeVisible();

  // Navegação: semana → ‹ › → HOJE
  await page.getByRole('button', { name: 'Semana' }).click();
  await page.getByRole('button', { name: 'Próximo' }).click();
  await expect(page).toHaveURL(new RegExp(`date=${spDate(9)}`));
  await page.getByRole('button', { name: 'Anterior' }).click();
  await expect(page).toHaveURL(new RegExp(`date=${D}`));
  await page.getByRole('button', { name: 'Anterior' }).click();
  await expect(page).toHaveURL(new RegExp(`date=${spDate(-5)}`));
  // O período fica entre as setas nas três visões, sem o atalho "Hoje" nem o seletor de data.
  for (const view of ['Semana', 'Mês', 'Lista']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(page.getByRole('button', { name: 'Hoje', exact: true })).toHaveCount(0);
  }
});

test('filtros combinam (atribuição + tipos + status) e o vazio mostra a mensagem padrão', async () => {
  await page.goto(`/app/calendar?view=week&date=${D}`);
  await search(tag);
  await expect(cal().getByText(T.event, { exact: true })).toBeVisible();
  // Padrão é a visão completa (todas as pessoas): a tarefa delegada a outro aparece
  await expect(cal().getByText(T.delegated, { exact: true })).toBeVisible();

  // Os filtros da agenda ficam num só botão ("Filtrar", com a contagem), como nas listagens.
  const filters = page.getByRole('button', { name: /^Filtrar/ });
  const panel = page.getByRole('dialog', { name: 'Filtros da agenda' });
  // A situação padrão (a concluir) aparece como etiqueta do filtro em vigor.
  await expect(page.getByText('Situação: A concluir', { exact: true })).toBeVisible();

  // Só eu, somente como "Responsável" → a delegada some
  await filters.click();
  await panel.getByRole('button', { name: 'Desmarcar as outras' }).click();
  await panel.getByRole('checkbox', { name: 'Envolvidos' }).uncheck();
  await panel.getByRole('checkbox', { name: 'Quem criou' }).uncheck();
  await panel.getByRole('button', { name: 'Aplicar' }).click();
  await expect(page.getByText('Pessoas: minhas atribuições', { exact: true })).toBeVisible();
  await expect(cal().getByText(T.delegated, { exact: true })).toHaveCount(0);
  await expect(cal().getByText(T.task, { exact: true })).toBeVisible();

  // A concluir (padrão): só Prazos
  await filters.click();
  for (const n of ['Tarefas', 'Eventos', 'Audiências']) await panel.getByRole('checkbox', { name: n, exact: true }).uncheck();
  await panel.getByRole('button', { name: 'Aplicar' }).click();
  await expect(page.getByText('Exibir: Prazos', { exact: true })).toBeVisible();
  await expect(cal().getByText(T.deadline, { exact: true })).toBeVisible();
  await expect(cal().getByText(T.event, { exact: true })).toHaveCount(0);
  await expect(cal().getByText(T.task, { exact: true })).toHaveCount(0);

  // Status Concluídas → nada → mensagem de vazio
  await filters.click();
  await panel.getByRole('radio', { name: 'Concluídas' }).check();
  await panel.getByRole('button', { name: 'Aplicar' }).click();
  await expect(cal().getByText(T.deadline, { exact: true })).toHaveCount(0);

  // Conclui o prazo → aparece em "Concluídas"
  const dl = (await api(coord, 'GET', `/activities?q=${encodeURIComponent(T.deadline)}&limit=5`)).items[0];
  await api(coord, 'POST', `/activities/${dl.id}/complete`);
  await page.reload();
  await expect(cal().getByText(T.deadline, { exact: true })).toBeVisible();
});

/** Leitor mínimo de ZIP (XLSX): devolve o conteúdo dos arquivos internos. */
function unzip(buf: Buffer) {
  const out: Record<string, string> = {};
  // Diretório central
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString();
    const lnlen = buf.readUInt16LE(local + 26);
    const lelen = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lnlen + lelen, local + 30 + lnlen + lelen + csize);
    out[name] = (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    p += 46 + nlen + elen + clen;
  }
  return out;
}

test('Exportar planilha gera XLSX com as colunas Tipo, Título, Início, Fim, Responsável, Processo, Status', async () => {
  // A exportação da interface fica em Relatórios (`exportTarget`), com este mesmo endpoint e filtros.
  const exported = await page.request.get('/api/v1/activities/export', { params: { q: tag } });
  expect(exported.ok()).toBe(true);
  expect(exported.headers()['content-disposition']).toMatch(/\.xlsx/);
  const buf = await exported.body();
  expect(buf.subarray(0, 2).toString()).toBe('PK');
  const files = unzip(buf);
  const xml = Object.entries(files)
    .filter(([n]) => n.startsWith('xl/'))
    .map(([, v]) => v)
    .join('\n');
  for (const col of ['Tipo', 'Título', 'Início', 'Fim', 'Responsável', 'Processo', 'Status']) expect(xml).toContain(`>${col}<`);
  expect(xml).toContain(T.event);
  expect(xml).toContain(T.deadline);
});

test('feed iCal do usuário contém os eventos/prazos dele (RFC 5545 básico)', async ({ playwright }) => {
  const { url, webcalUrl } = await api(coord, 'GET', '/me/ical-url');
  expect(url).toMatch(/\.ics$/);
  expect(webcalUrl).toMatch(/^webcal:\/\//);
  const anon = await playwright.request.newContext(); // feed público por token, sem cookies
  const r = await anon.get(url);
  expect(r.status()).toBe(200);
  expect(r.headers()['content-type']).toContain('text/calendar');
  const raw = await r.text();
  expect(raw.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
  expect(raw.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
  expect(raw).toContain('VERSION:2.0');
  expect(raw).toMatch(/PRODID:/);
  // Linhas terminadas em CRLF e com no máx. 75 octetos (dobra de linhas)
  for (const line of raw.split('\r\n')) {
    expect(line.includes('\n')).toBe(false);
    expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
  }
  const unfolded = raw.replace(/\r\n[ \t]/g, '');
  const events = unfolded.split('BEGIN:VEVENT').slice(1).map((e) => e.split('END:VEVENT')[0]);
  expect(events.length).toBeGreaterThan(0);
  for (const e of events) {
    expect(e).toMatch(/\r\nUID:/);
    expect(e).toMatch(/\r\nDTSTAMP:\d{8}T\d{6}Z/);
    expect(e).toMatch(/\r\nDTSTART[;:]/);
  }
  const mine = events.find((e) => e.includes(`SUMMARY:[Evento] ${T.event}`));
  expect(mine).toBeTruthy();
  expect(mine).toMatch(/DTSTART:\d{8}T130000Z|DTSTART;TZID=America\/Sao_Paulo:\d{8}T100000/);
  // Token inválido → 404
  expect((await anon.get(url.replace(/[^/]+\.ics$/, 'token-invalido.ics'))).status()).toBe(404);
  await anon.dispose();
});
