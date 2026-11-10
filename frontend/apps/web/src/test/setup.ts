import { afterAll } from 'vitest';

// Um toast do sonner que fecha sozinho agenda a remoção para 200 ms depois (TIME_BEFORE_UNMOUNT).
// Se o arquivo de teste termina nesse intervalo, o timer dispara com o jsdom já desmontado
// ("window is not defined") e o vitest falha a execução. Esperar um pouco mais que isso evita a corrida.
afterAll(() => new Promise((resolve) => setTimeout(resolve, 250)));

// O jsdom não implementa APIs de layout usadas pelas primitivas Radix/cmdk do shadcn/ui.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function scrollIntoView() {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};
window.matchMedia ??= ((query: string) => ({
  // Simula desktop: consultas `min-width` casam (ex.: Sidebar fixo do shell).
  matches: query.includes('min-width'),
  media: query,
  onchange: null,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;
