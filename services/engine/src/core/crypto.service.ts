import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from './config';

// AES-256-GCM para segredos em repouso (chaves Asaas, senha SMTP, certificados). Formato: v1:<iv>:<tag>:<cipher> (base64).
@Injectable()
export class CryptoService {
  private key(raw: string) {
    return createHash('sha256').update(Buffer.from(raw, 'base64')).digest();
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(config().ENCRYPTION_KEY), iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
  }

  decrypt(payload: string): string {
    const keys = [config().ENCRYPTION_KEY, config().ENCRYPTION_KEY_PREVIOUS].filter(Boolean) as string[];
    const [, iv, tag, data] = payload.split(':');
    for (const k of keys) {
      try {
        const d = createDecipheriv('aes-256-gcm', this.key(k), Buffer.from(iv, 'base64'), { authTagLength: 16 });
        d.setAuthTag(Buffer.from(tag, 'base64'));
        return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
      } catch {
        /* tenta a chave anterior */
      }
    }
    throw new Error('Falha ao decifrar segredo');
  }

  encryptBuffer(buf: Buffer): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(config().ENCRYPTION_KEY), iv);
    const enc = Buffer.concat([cipher.update(buf), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), enc]);
  }

  sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
  token = (bytes = 32) => randomBytes(bytes).toString('base64url');
  hmac = (secret: string, v: string) => createHmac('sha256', secret).update(v).digest('hex');

  safeEqual(a: string, b: string): boolean {
    const x = Buffer.from(a), y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  }

  /** Máscara de segredo para exibição: ••••ab12 */
  mask = (v?: string | null) => (v ? `••••${v.slice(-4)}` : null);
}
