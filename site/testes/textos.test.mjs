import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ler, RAIZ } from './apoio.mjs';

const PASTA = `${RAIZ}site/conteudo/textos/`;
const listas = readdirSync(PASTA).filter((f) => f.endsWith('.json')).map((f) => [f, JSON.parse(readFileSync(PASTA + f, 'utf8'))]);
const textos = listas.flatMap(([, l]) => l);
const depois = textos.flatMap((p) => p.pares.map((x) => x.depois)).join('\n');
const geradores = readdirSync(`${RAIZ}site/conteudo`, { recursive: true })
  .filter((f) => /\.(html|py)$/.test(f)).map((f) => [f, ler(`site/conteudo/${f}`)]);

test('as habilidades do site são as do app', () => {
  const chat = ler('backend/app/Modules/Captain/Office/OfficeChat.php');
  const nomes = [...chat.matchAll(/'label' => '([^']+)', 'group' => /g)].map((m) => m[1]);
  assert.ok(nomes.length > 10);
  assert.match(depois, new RegExp(`Tem ${nomes.length} habilidades prontas`));
  assert.match(depois, new RegExp(`${nomes.length} atalhos prontos`));
  const lista = textos.find((p) => p.caminho.includes('/conheca-o-captain')).pares.map((x) => x.depois).join('\n');
  for (const nome of nomes) assert.ok(lista.includes(nome), `falta ${nome} na lista do artigo`);
});

test('o prazo do exemplo desconta o recesso, o Natal e o Ano-Novo', () => {
  const dia = new Date('2026-12-09T00:00:00Z'); // disponibilização no DJEN
  const iso = () => dia.toISOString().slice(0, 10);
  const avanca = (recesso) => {
    do dia.setUTCDate(dia.getUTCDate() + 1);
    while ([0, 6].includes(dia.getUTCDay()) || /-(12-25|01-01)$/.test(iso())
      || (recesso && (iso().slice(5) >= '12-20' || iso().slice(5) <= '01-20')));
  };
  avanca(false); // publicação: primeiro dia útil seguinte
  for (let i = 0; i < 15; i += 1) avanca(true);
  const [ano, mes, d] = iso().split('-');
  const vencimento = `${d}/${mes}/${ano}`;
  assert.equal(vencimento, '02/02/2027');
  assert.match(depois, new RegExp(`vence em ${vencimento}`));
  assert.doesNotMatch(depois, /16\/12\/2026|3 dias úteis/);
});

test('nenhuma data de exemplo cai no fim de semana', () => {
  for (const [, d, m, a] of depois.matchAll(/(\d\d)\/(\d\d)\/(20\d\d)/g)) {
    assert.ok(![0, 6].includes(new Date(`${a}-${m}-${d}T00:00:00Z`).getUTCDay()), `${d}/${m}/${a}`);
  }
});

test('o site não promete o que o portal e o chat não fazem', () => {
  const tudo = [['textos', depois], ...geradores];
  for (const [f, t] of tudo) {
    assert.doesNotMatch(t, /liberad[oa]s (por você|pelo escritório|para o cliente)|servidor MCP|cria assistentes/, f);
    assert.doesNotMatch(t, /Captain,|o Captain|IA Assistente/, f);
  }
});

test('o que o site diz da orientação do Assistente combina com a pesquisa em sites oficiais', () => {
  assert.match(ler('backend/app/Modules/Captain/Office/OfficeCopilot.php'), /'web_search'/);
  for (const [id, velho] of [[213, 'usar só os dados do Orvya'], [215, 'usar apenas o que está no Orvya']]) {
    const par = textos.find((p) => p.id === id).pares.find((x) => x.antes.includes(velho));
    assert.ok(par, `a página ${id} ainda diz «${velho}»`);
    assert.match(par.depois, /os? (dados|que está) (do|no) Orvya e, para jurisprudência e lei, a pesquisa em sites oficiais/);
  }
  assert.doesNotMatch(depois, /usar (só|apenas) o/);
});

test('a minuta de cookies diz quando o chat carrega sozinho', () => {
  const minuta = textos.find((p) => p.caminho === '/cookies/').pares.map((x) => x.depois).join('\n');
  assert.match(ler('site/tema-orvya-hs/assets/js/orvya/chat.js'), /document\.cookie\)\) load\(false\)/);
  assert.match(minuta, /quando você clica no botão dele ou, se você já usou o chat neste navegador, nas visitas seguintes/);
});

const temp = mkdtempSync(join(tmpdir(), 'orvya-textos-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const lista = join(temp, 'lista.json');
const banco = join(temp, 'banco.json');
const copia = join(temp, 'copia.json');
const rodar = (...a) => {
  const r = spawnSync('php', [`${RAIZ}site/testes/wordpress-de-mentira.php`, banco, ...a], { encoding: 'utf8' });
  assert.equal(r.stderr, '');
  return { codigo: r.status, saida: r.stdout };
};
const lerBanco = () => JSON.parse(readFileSync(banco, 'utf8'));

test('a troca simula, grava com cópia, não repete e volta ao que era', () => {
  const ld = JSON.stringify([JSON.stringify({ '@type': 'WebPage', name: 'Título velho | "Orvya"', vazio: {} })]);
  const original = {
    7: {
      caminho: '/pagina/', post_title: 'Página', post_excerpt: '', post_content: '<p class="a"><svg viewbox="0"></svg>Texto velho \\ e texto velho</p>',
      meta: { orvya_jsonld: ld, orvya_seo_title: 'Título novo | "Orvya"', outro: 'Título velho | "Orvya"' },
    },
    9: { caminho: '/cookies/', post_title: 'Cookies', post_excerpt: '', post_content: 'Regra.', meta: { orvya_h1: 'Cookies' } },
  };
  writeFileSync(banco, JSON.stringify(original));
  writeFileSync(lista, JSON.stringify([
    { id: 7, caminho: '/pagina/', pares: [
      { antes: 'Texto velho \\', depois: 'Texto novo \\', conteudo: 1 },
      { antes: 'Título velho | "Orvya"', depois: 'Título novo | "Orvya"', conteudo: 0, fora: 1 },
    ] },
    { id: 9, caminho: '/cookies/', juridico: true, pares: [{ antes: 'Regra.', depois: 'Regra. Mais uma.', conteudo: 1 }] },
  ]));

  assert.match(rodar(lista).saida, /Páginas a mudar: 1\. Nada foi gravado/);
  assert.deepEqual(lerBanco(), original);

  assert.equal(rodar(lista, 'aplicar', copia).codigo, 0);
  const novo = lerBanco();
  assert.equal(novo[7].post_content, '<p class="a"><svg viewbox="0"></svg>Texto novo \\ e texto velho</p>');
  assert.equal(novo[7].meta.orvya_seo_title, 'Título novo | "Orvya"');
  assert.equal(novo[7].meta.outro, 'Título velho | "Orvya"');
  assert.deepEqual(JSON.parse(JSON.parse(novo[7].meta.orvya_jsonld)[0]), { '@type': 'WebPage', name: 'Título novo | "Orvya"', vazio: {} });
  assert.equal(novo[9].post_content, 'Regra.', 'texto jurídico só com aprovação');

  assert.match(rodar(lista).saida, /Páginas a mudar: 0/);
  assert.equal(rodar(lista, 'aplicar', join(temp, 'c2.json'), 'juridico').codigo, 0);
  assert.equal(lerBanco()[9].post_content, 'Regra. Mais uma.');
  assert.match(rodar(lista, 'simular', '', 'juridico').saida, /Páginas a mudar: 0/);

  assert.equal(rodar(join(temp, 'c2.json'), 'reverter').codigo, 0);
  assert.equal(rodar(copia, 'reverter').codigo, 0);
  assert.deepEqual(lerBanco(), original);
});

test('se um trecho mudou no site, nada é gravado', () => {
  const original = {
    7: { caminho: '/a/', post_title: '', post_excerpt: '', post_content: 'um', meta: { orvya_h1: '' } },
    8: { caminho: '/b/', post_title: '', post_excerpt: '', post_content: 'outro texto', meta: {} },
  };
  writeFileSync(banco, JSON.stringify(original));
  writeFileSync(lista, JSON.stringify([
    { id: 7, caminho: '/a/', pares: [{ antes: 'um', depois: 'dois', conteudo: 1 }] },
    { id: 8, caminho: '/b/', pares: [{ antes: 'texto antigo', depois: 'texto novo', conteudo: 1 }] },
  ]));
  const destino = join(temp, 'c3.json');
  const r = rodar(lista, 'aplicar', destino);
  assert.equal(r.codigo, 1);
  assert.match(r.saida, /Nada foi gravado/);
  assert.deepEqual(lerBanco(), original);
  assert.equal(existsSync(destino), false);
});

const pares = (caminho) => textos.find((p) => p.caminho === caminho).pares;
const gerado = (id) => ler(`site/conteudo/gerado/recursos-solucoes/${id}.html`);
const app = (caminho) => ler(`frontend/apps/web/src/${caminho}`);

test('a página da assinatura eletrônica descreve a conta ODSign como ela nasce no app', () => {
  assert.match(ler('backend/app/Modules/Odsign/OdsignProvisioningService.php'), /Conta ODSign criada junto com o cadastro do escritório/);
  assert.match(app('modules/odsign/EnvelopesPage.tsx'), /\n\s+Assinatura digital\n/);
  const pagina = gerado(38);
  assert.doesNotMatch(pagina, /integração liberada|integração precisa estar liberada|precisa de uma conta ODSign|área Assinaturas|Conecte sua conta/);
  assert.match(pagina, /criada junto com o cadastro do escritório/);
  assert.match(pagina, /Na tela Assinatura digital, consulte/);
  assert.doesNotMatch(gerado(22), /Conecte sua conta ODSign/);
  assert.ok(pares('/planos/').some((x) => x.antes.includes('exige uma conta ODSign vinculada')));
});

test('a página de publicações indica a ação certa para o que não é do escritório', () => {
  const tela = app('modules/publications/PublicationsPage.tsx');
  assert.match(tela, /label: 'Não é do escritório'/);
  assert.match(tela, /não voltará nas próximas capturas\. Esta ação não pode ser desfeita/);
  assert.match(tela, /label: 'Dispensadas'/);
  const [, resposta] = gerado(51).match(/não pertence à carteira\?<.*?<p>(.*?)<\/p>/);
  assert.match(resposta, /use Não é do escritório: a publicação é excluída do Orvya e não volta nas próximas capturas/);
  assert.match(resposta, /que não pede ação, use Dispensar/);
});

test('nenhum parágrafo solto das páginas de recurso responde a uma pergunta que não está ali', () => {
  for (const [f, t] of geradores.filter(([f]) => f.endsWith('.html'))) assert.doesNotMatch(t, /<\/h2>\s*<p>(Sim|Não)[.,]/, f);
});

test('o financeiro aparece em todos os planos, em todas as páginas', () => {
  assert.match(ler('site/conteudo/gerado/27.html'), /Todos os planos incluem [^<]*financeiro completo/);
  assert.match(gerado(47), /O financeiro está em todos os planos/);
  for (const [f, t] of geradores) assert.doesNotMatch(t, /também depende[m]? do plano/, f);
});

test('os links da central de ajuda usam os endereços atuais', () => {
  const tema = ['404.php', 'inc/hs-nav.php'].map((f) => [f, ler(`site/tema-orvya-hs/${f}`)]);
  for (const [f, t] of [...tema, ...geradores, ['textos', depois]]) assert.doesNotMatch(t, /ajuda\.orvya\.net\/hc\//, f);
  assert.match(tema[1][1], /'https:\/\/ajuda\.orvya\.net\/pt-BR'/);
});
