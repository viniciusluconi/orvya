import { File, Paths } from 'expo-file-system';

/**
 * Preferências do aparelho (último acesso, visão da agenda, avisos dispensados), num arquivo do próprio app. Nada
 * sigiloso entra aqui: a sessão fica no Keychain (secure-store.ts).
 */
type Values = Record<string, unknown>;

let cache: Values | null = null;
const file = () => new File(Paths.document, 'preferencias.json');

function load(): Values {
  if (cache) return cache;
  try {
    const source = file();
    const parsed: unknown = source.exists ? JSON.parse(source.textSync()) : {};
    cache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Values) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function save() {
  try {
    const target = file();
    if (!target.exists) target.create();
    target.writeSync(JSON.stringify(cache ?? {}));
  } catch {
    // Preferência é conveniência: sem espaço ou sem acesso, o app segue com o valor em memória.
  }
}

export const storage = {
  get: <T>(key: string): T | undefined => load()[key] as T | undefined,
  set(key: string, value: unknown) {
    load()[key] = value;
    save();
  },
  remove(key: string) {
    delete load()[key];
    save();
  },
};
