import { storage } from './storage';

export type LoginMethod = 'password' | 'apple' | 'google';

/** Último acesso neste aparelho, para sugerir o caminho e o e-mail. A senha nunca é guardada. */
export interface LastLogin {
  method: LoginMethod;
  email?: string;
}

const KEY = 'ultimo-acesso';

export const lastLogin = {
  read: () => storage.get<LastLogin>(KEY) ?? null,
  remember: (login: LastLogin) => storage.set(KEY, login),
  forget: () => storage.remove(KEY),
};
