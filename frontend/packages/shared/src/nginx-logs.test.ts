import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const nginxDir = join(__dirname, '../../../infra/nginx');
const CONFIGS = ['app.orvya.net.conf', 'orvya-development.conf', 'orvya-web-hmr.conf'];
const SECRET_PATHS = ['/assinar/', '/reset-password/', '/invite/', '/api/v1/public/signatures/', '/api/v1/ical/', '/api/v1/webhooks/efi/tenant/', '/api/v1/auth/invite/'];

describe.each(CONFIGS)('logs do nginx em %s', (name) => {
  const config = readFileSync(join(nginxDir, name), 'utf8');

  it('declara o access_log em cada server, nunca no nível http', () => {
    expect(config).not.toMatch(/^access_log/m);
    expect(config.match(/^server \{\n {2}access_log \/var\/log\/nginx\/orvya-access\.log orvya_safe;$/gm)?.length).toBe(config.match(/^server \{$/gm)?.length);
  });

  it.each(SECRET_PATHS)('protege %s nos dois logs', (path) => {
    expect(config).toMatch(new RegExp(`~\\^${path}\\S* ${path}\\[REDACTED\\];`));
    expect(config).toContain(`location ${path} { error_log /dev/null; proxy_pass `);
  });
});
