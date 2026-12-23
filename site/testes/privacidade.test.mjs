import assert from 'node:assert/strict';
import { test } from 'node:test';
import { abrir, guarda, ler, moduloDoTema } from './apoio.mjs';

const ORIGEM = 'orvya-origem';
const ESCOLHA = 'orvya-consent-v1';
const LINK = '<a id="cadastro" href="https://app.orvya.net/signup?plan=PROFISSIONAL">Comece grátis</a>';
const ANUNCIO = 'https://orvya.net/?gclid=CLIQUE-DE-TESTE&utm_source=google&utm_campaign=marca';

function pagina(url, opcoes = {}) {
  const p = abrir(url, { corpo: LINK, ...opcoes });
  p.rodar(moduloDoTema('SitePrivacy'));
  p.link = () => p.document.querySelector('#cadastro').href;
  p.endereco = () => p.window.location.href; // o serviço do chat recebe o endereço da página
  return p;
}
const tudo = (...mapas) => mapas.map((m) => [...m.values()].join(' ')).join(' ');

test('antes da escolha, o identificador do anúncio fica só na sessão e acompanha o cadastro', () => {
  const p = pagina(ANUNCIO);
  assert.match(p.link(), /gclid=CLIQUE-DE-TESTE/);
  assert.match(tudo(p.sessao), /CLIQUE-DE-TESTE/);
  assert.equal(p.local.has(ORIGEM), false, 'a Política de Cookies diz que ele fica apenas na sessão');

  const outra = pagina('https://orvya.net/planos/', { local: p.local, sessao: p.sessao });
  assert.match(outra.link(), /gclid=CLIQUE-DE-TESTE/);
  const novaVisita = pagina('https://orvya.net/planos/', { local: p.local });
  assert.doesNotMatch(novaVisita.link(), /gclid/);
});

for (const [nome, recusar] of [
  ['Só essenciais', (p) => p.clicar('aside [data-reject]')],
  ['salvar sem Publicidade', (p) => {
    p.document.querySelector('[name=analytics]').checked = true;
    p.clicar('[data-save]');
  }],
]) {
  test(`depois de ${nome}, o identificador não é guardado nem enviado`, () => {
    const p = pagina(ANUNCIO);
    recusar(p);
    assert.equal(p.link(), 'https://app.orvya.net/signup?plan=PROFISSIONAL');
    assert.doesNotMatch(tudo(p.local, p.sessao), /CLIQUE-DE-TESTE|google/);
    assert.equal(p.endereco(), 'https://orvya.net/');

    // A mesma pessoa clica em outro anúncio depois de recusar.
    const volta = pagina(ANUNCIO, { local: p.local, sessao: p.sessao });
    assert.equal(volta.link(), 'https://app.orvya.net/signup?plan=PROFISSIONAL');
    assert.doesNotMatch(tudo(volta.local, volta.sessao), /CLIQUE-DE-TESTE|google/);
    assert.equal(volta.endereco(), 'https://orvya.net/');
    assert.doesNotMatch(JSON.stringify([...p.enviados, ...volta.enviados]), /CLIQUE-DE-TESTE/);
  });
}

test('a recusa vale mesmo quando o navegador não deixa guardar a escolha', () => {
  const p = pagina(ANUNCIO, { bloqueado: true });
  p.clicar('aside [data-reject]');
  assert.equal(p.link(), 'https://app.orvya.net/signup?plan=PROFISSIONAL');
});

test('a recusa em uma aba vale para as outras abas abertas', () => {
  const p = pagina(ANUNCIO);
  p.local.set(ESCOLHA, JSON.stringify({ analytics: false, ads: false }));
  p.window.dispatchEvent(new p.window.StorageEvent('storage', { key: ESCOLHA }));
  assert.equal(p.link(), 'https://app.orvya.net/signup?plan=PROFISSIONAL');
  assert.doesNotMatch(tudo(p.sessao), /CLIQUE-DE-TESTE/);
});

test('o que a versão anterior deixou no armazenamento permanente é apagado', () => {
  const antigo = JSON.stringify({ gclid: 'CLIQUE-ANTIGO', ts: new Date().toISOString().slice(0, 19) + 'Z' });
  const p = pagina('https://orvya.net/', { local: guarda({ [ORIGEM]: antigo }) });
  assert.equal(p.local.has(ORIGEM), false);
});

test('o cupom do link continua valendo depois da recusa, sem o identificador', () => {
  const p = pagina(`${ANUNCIO}&cupom=TESTE10`);
  p.clicar('aside [data-reject]');
  assert.equal(p.link(), 'https://app.orvya.net/signup?plan=PROFISSIONAL&cupom=TESTE10');
});

test('a recusa tira do endereço só o que é do anúncio', () => {
  const p = pagina('https://orvya.net/planos/?oab=123&gclid=A&gad_source=1&gad_campaignid=2&dclid=B&parceiro=X&cupom=TESTE10#comparar');
  const volta = p.window.history.length;
  p.clicar('aside [data-reject]');
  assert.equal(p.endereco(), 'https://orvya.net/planos/?oab=123&cupom=TESTE10#comparar');
  assert.equal(p.window.history.length, volta, 'o botão Voltar continua levando à página anterior');
});

test('com Publicidade autorizada, o identificador continua acompanhando o cadastro', () => {
  const p = pagina(ANUNCIO);
  assert.equal(p.endereco(), ANUNCIO, 'antes da escolha o endereço não muda');
  p.clicar('[data-accept]');
  assert.equal(p.endereco(), ANUNCIO);
  assert.match(p.link(), /gclid=CLIQUE-DE-TESTE/);
  assert.match(tudo(p.sessao), /CLIQUE-DE-TESTE/);
});

test('o módulo que o tema carrega não usa um nome já publicado com outro conteúdo', () => {
  assert.doesNotMatch(moduloDoTema('SitePrivacy'), /Md14dz0[1-3]\.js$/);
  assert.match(ler('site/tema-orvya-hs/functions.php'), /ORVYA_TR_VERSION', '2\.3\.(?:[7-9]|\d\d)/);
});
