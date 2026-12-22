import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';
import { compareVersions, createToken, nextRelease, readPrivateKey } from './app-store-connect.mjs';

test('compara versões número a número', () => {
  assert.equal(compareVersions('1.0.14', '1.0.9'), 1);
  assert.equal(compareVersions('2.0', '2.0.0'), 0);
  assert.equal(compareVersions('1.9.9', '2.0.0'), -1);
});

test('usa a versão pedida quando ela é maior que tudo o que já foi enviado', () => {
  const next = nextRelease({ versions: ['1.0.14', '1.0.9'], builds: ['41', '9'], wanted: '2.0.0' });
  assert.deepEqual(next, { version: '2.0.0', build: '42', highestVersion: '1.0.14' });
});

test('sobe a versão quando a pedida já existe, e o build nunca volta', () => {
  const next = nextRelease({ versions: ['2.0.0', '1.0.14'], builds: ['7', '120'], wanted: '2.0.0' });
  assert.deepEqual(next, { version: '2.0.1', build: '121', highestVersion: '2.0.0' });
  assert.equal(nextRelease({ versions: [], builds: [], wanted: '' }).build, '1');
});

test('assina o acesso no formato que a Apple confere', () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const key = readPrivateKey(Buffer.from(pem).toString('base64'));
  const now = Date.UTC(2026, 11, 22);
  const [header, payload, signature] = createToken({
    keyId: 'CHAVE',
    issuerId: 'emissor',
    privateKey: key,
    now,
  }).split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  assert.equal(claims.aud, 'appstoreconnect-v1');
  assert.ok(claims.exp - claims.iat <= 20 * 60);
  assert.ok(
    verify(
      'sha256',
      Buffer.from(`${header}.${payload}`),
      { key: createPublicKey(pem), dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    ),
  );
});
