// Prévia no navegador, só em desenvolvimento.
const PREFIX = 'orvya:';

export const storage = {
  get<T>(key: string): T | undefined {
    const raw = window.localStorage.getItem(PREFIX + key);
    return raw === null ? undefined : (JSON.parse(raw) as T);
  },
  set: (key: string, value: unknown) => window.localStorage.setItem(PREFIX + key, JSON.stringify(value)),
  remove: (key: string) => window.localStorage.removeItem(PREFIX + key),
};
