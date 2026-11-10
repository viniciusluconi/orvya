import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UPLOAD_MAX_FILE_BYTES, UPLOAD_MAX_TOTAL_BYTES, UPLOAD_PROXY_MAX_BYTES } from './uploads';

const nginxDir = join(__dirname, '../../../../infra/nginx');
/** Configurações que encaminham /api/ para a API; o site institucional (1m) não recebe uploads. */
const apiConfigs = readdirSync(nginxDir).filter((name) => name !== 'orvya.net.conf' && readFileSync(join(nginxDir, name), 'utf8').includes('location /api/'));

describe('limites de envio', () => {
  it('cabe ao menos um arquivo no maior tamanho e sobra folga para o multipart', () => {
    expect(UPLOAD_MAX_TOTAL_BYTES).toBeGreaterThanOrEqual(UPLOAD_MAX_FILE_BYTES);
    expect(UPLOAD_PROXY_MAX_BYTES - UPLOAD_MAX_TOTAL_BYTES).toBeGreaterThanOrEqual(1024 * 1024);
  });

  it('acompanha o client_max_body_size do nginx que atende a API', () => {
    expect(apiConfigs.length).toBeGreaterThan(0);
    for (const name of apiConfigs) {
      const match = /client_max_body_size (\d+)m;/.exec(readFileSync(join(nginxDir, name), 'utf8'));
      expect(Number(match?.[1]) * 1024 * 1024, name).toBe(UPLOAD_PROXY_MAX_BYTES);
    }
  });
});
