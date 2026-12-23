import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// O site público e a central de ajuda ficam fora deste repositório: o nginx do contêiner serve só o app e a API, e o
// modelo do proxy do servidor, só os hosts do app. Mesmo caminho de nginx-logs.test.ts.
const nginxDir = join(__dirname, '../../../../infra/nginx');
const read = (name: string) => readFileSync(join(nginxDir, name), 'utf8');

describe('nginx do app', () => {
  const nginx = read('default.conf');

  it('não tem mais o site: sem mapa de hosts, 404 do site nem seções do site', () => {
    expect(nginx).not.toContain('hosts.conf');
    expect(nginx).not.toContain('$orvya_host_role');
    expect(nginx).not.toContain('error_page 404');
    expect(nginx).not.toContain('app.html');
    expect(nginx).not.toMatch(/location ~ \^\/\(\?:planos\|/);
  });

  it('a raiz abre o app e as áreas do app servem a SPA', () => {
    expect(nginx).toMatch(/location = \/ \{ return 302 \/app; \}/);
    expect(nginx).toMatch(
      /location ~ \^\/\(\?:app\|portal\|superadmin\|login\|[^\n]*\{\n(?: {4}.*\n)*? {4}try_files \/index\.html =404;/,
    );
    expect(nginx).toMatch(
      /location ~ \^\/\(reset-password\|invite\)\/ \{\n {4}error_log \/dev\/null;\n(?: {4}.*\n)*? {4}try_files \/index\.html =404;/,
    );
  });

  it('o endereço fora do app cai na SPA, que o leva ao site', () => {
    expect(nginx).toMatch(/ {2}location \/ \{\n(?: {4}.*\n)*? {4}try_files \$uri \/index\.html;\n {2}\}/);
  });

  it('nada do app é indexável', () => {
    expect(read('security-headers.conf')).toContain('add_header X-Robots-Tag "noindex, nofollow" always;');
    expect(nginx).toMatch(/location = \/robots\.txt \{[^}]*Disallow: \/\\n/);
    // Os blocos com add_header próprio repetem o security-headers.conf, que leva o X-Robots-Tag. O do editor de
    // .docx (/office/) não pode levar a CSP do app, que quebra os scripts do ONLYOFFICE: repete só o X-Robots-Tag.
    for (const block of nginx.split(/\n {2}location /).slice(1)) {
      const body = block.split(/\n {2}\}/)[0];
      if (!/add_header/.test(body)) continue;
      if (block.startsWith('^~ /office/ {') || block.startsWith('= /superadmin/cli {'))
        expect(body, block.split('\n')[0]).toContain('add_header X-Robots-Tag "noindex, nofollow" always;');
      else expect(block, block.split('\n')[0]).toContain('include /etc/nginx/orvya/security-headers.conf;');
    }
  });

  it('a CLI do Console Admin tem política própria, sem código de fora nem moldura', () => {
    const block = nginx.split('location = /superadmin/cli {')[1].split(/\n {2}\}/)[0];
    const policy = /Content-Security-Policy "([^"]*)"/.exec(block)![1];
    expect(policy).toContain("default-src 'none'; script-src 'self' 'wasm-unsafe-eval';");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy.replace('https://$host wss://$host', '')).not.toMatch(/https?:|wss:/);
    expect(block).toContain('no-store, private');
    expect(block).toContain('try_files /index.html =404;');
    expect(block).not.toContain('include');
  });

  it('mantém a API, o Horizon, os assets, o tempo real e o listener interno', () => {
    expect(nginx).toContain('location /api/ {');
    expect(nginx).toContain('location /horizon {');
    expect(nginx).toContain('location /assets/ {');
    expect(nginx).toContain('location = /api/v1/events/stream {');
    expect(nginx).toContain('listen 8090;');
  });
});

describe('modelo do proxy do servidor', () => {
  const host = read('host-orvya.conf');

  it('leva a CLI direto ao serviço do servidor, sem registro nem cookies', () => {
    const block = read('host-proxy.conf').split('location = /superadmin/cli/servidor {')[1].split('\n}')[0];
    expect(block).toContain('proxy_pass http://unix:/run/orvya-cli/gateway.sock;');
    expect(block).toContain('proxy_set_header Cookie "";');
    expect(block).toContain('access_log off;');
  });

  it('atende só os hosts do app, sem o site nem o CORS da sessão', () => {
    expect(host).not.toMatch(/server_name[^;]*\s(?:www\.)?orvya\.net[\s;]/);
    expect(host).toMatch(/server_name app\.orvya\.net;/);
    expect(host).not.toContain('$http_origin');
    expect(host).not.toContain('Access-Control-Allow-Origin');
    expect(read('host-proxy.conf')).not.toContain('Access-Control-Allow-Origin');
  });
});
