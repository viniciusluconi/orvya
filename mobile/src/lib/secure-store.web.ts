// Prévia no navegador, só em desenvolvimento: o cookie da sessão fica com o próprio navegador (transport.web.ts).
export const secureStore = {
  get: async (key: string) => window.sessionStorage.getItem(key),
  set: async (key: string, value: string) => window.sessionStorage.setItem(key, value),
  remove: async (key: string) => window.sessionStorage.removeItem(key),
};
