import { searchRuntime } from './runtime';
export const encryptJson = (value: unknown): string => searchRuntime().crypto.encrypt(JSON.stringify(value));
export const decryptJson = <T>(value: string): T => JSON.parse(searchRuntime().crypto.decrypt(value)) as T;
