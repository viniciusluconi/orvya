// Apoio dos testes do site: abre uma página do orvya.net num DOM de mentira (jsdom do frontend), com o módulo que o
// tema carrega. Nada sai para a rede: `fetch` só registra o que seria enviado.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
export const TEMA = `${RAIZ}site/tema-orvya-hs/`;
const { JSDOM } = createRequire(`${RAIZ}frontend/apps/web/package.json`)('jsdom');

export const ler = (caminho) => readFileSync(`${RAIZ}${caminho}`, 'utf8');

/** Nome do arquivo que `functions.php` carrega para um módulo (SitePrivacy, Pricing…). */
export function moduloDoTema(nome) {
  const achado = ler('site/tema-orvya-hs/functions.php').match(new RegExp(`'(${nome}\\.astro[^']+\\.js)'`));
  if (!achado) throw new Error(`functions.php não carrega o módulo ${nome}`);
  return `${TEMA}assets/js/orvya/${achado[1]}`;
}

/** Guarda do navegador que sobrevive entre páginas (localStorage da origem ou sessionStorage da aba). */
export function guarda(inicial = {}) {
  return new Map(Object.entries(inicial));
}

const comoStorage = (mapa) => ({
  getItem: (k) => (mapa.has(k) ? mapa.get(k) : null),
  setItem: (k, v) => void mapa.set(k, String(v)),
  removeItem: (k) => void mapa.delete(k),
});

/** Abre uma página com o aviso de cookies do tema e o corpo pedido. */
export function abrir(url, { corpo = '', local = guarda(), sessao = guarda(), bloqueado = false } = {}) {
  const prefs = ler('site/tema-orvya-hs/parts/cookie-prefs.php')
    .replace(/^<\?php[\s\S]*?\?>\n/, '')
    .replace(/data-production="<\?php[\s\S]*?\?>"/, 'data-production="true"')
    .replace(/<\?php[\s\S]*?\?>/g, '');
  const dom = new JSDOM(`<!doctype html><html lang="pt-BR"><body>${corpo}${prefs}</body></html>`, {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const enviados = [];
  const storage = (mapa) =>
    bloqueado
      ? { get: () => { throw new window.DOMException('bloqueado', 'SecurityError'); } }
      : { value: comoStorage(mapa) };
  Object.defineProperty(window, 'localStorage', { configurable: true, ...storage(local) });
  Object.defineProperty(window, 'sessionStorage', { configurable: true, ...storage(sessao) });
  window.ResizeObserver = class { observe() {} };
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  window.fetch = (destino, opcoes) => {
    enviados.push({ destino: String(destino), corpo: JSON.parse(opcoes?.body ?? 'null') });
    return Promise.resolve({ ok: true });
  };
  return {
    window,
    document: window.document,
    local,
    sessao,
    enviados,
    rodar: (arquivo) => window.eval(readFileSync(arquivo, 'utf8')),
    clicar: (seletor) => window.document.querySelector(seletor).click(),
  };
}
