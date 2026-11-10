import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { config } from './config';
import { CryptoService } from './crypto.service';

const crypto = new CryptoService();
const truncateTag = (payload: string, size: number) => {
  const parts = payload.split(':');
  parts[2] = Buffer.from(parts[2], 'base64').subarray(0, size).toString('base64');
  return parts.join(':');
};
describe('integridade AES-GCM de segredos', () => {
  it('preserva o formato existente', () => {
    const value = 'synthetic-secret';
    expect(crypto.decrypt(crypto.encrypt(value))).toBe(value);
    expect(crypto.encrypt(value).split(':')[0]).toBe('v1');
  });
  it('lê o formato v1 gravado por outro processo com a mesma chave', () => {
    const key = createHash('sha256').update(Buffer.from(config().ENCRYPTION_KEY, 'base64')).digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update('segredo-de-outro-processo', 'utf8'), cipher.final()]);
    const stored = ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
    expect(crypto.decrypt(stored)).toBe('segredo-de-outro-processo');
  });
  it.each([4, 8, 12, 15])('recusa tags de autenticação truncadas para %i bytes', (size) => {
    expect(() => crypto.decrypt(truncateTag(crypto.encrypt('synthetic-secret'), size))).toThrow();
  });
});
