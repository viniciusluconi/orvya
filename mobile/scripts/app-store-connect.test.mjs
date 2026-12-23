import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  compareVersions,
  createToken,
  currentProfile,
  describeCredentials,
  nextRelease,
  readPrivateKey,
} from './app-store-connect.mjs';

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

test('uma chave individual vai sem o emissor', () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const claims = (issuerId) =>
    JSON.parse(
      Buffer.from(
        createToken({ keyId: 'CHAVE', issuerId, privateKey }).split('.')[1],
        'base64url',
      ).toString(),
    );
  assert.deepEqual([claims('emissor').iss, claims('emissor').sub], ['emissor', undefined]);
  assert.deepEqual([claims().iss, claims().sub], [undefined, 'user']);
});

test('com a chave recusada, diz o que conferir sem mostrar os valores', () => {
  const issuerId = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0';
  const right = describeCredentials({ keyId: 'ABC123DEFG', issuerId });
  assert.equal(right, 'ASC_KEY_ID: 10 letras, formato certo. ASC_ISSUER_ID: 36 letras, formato certo.');
  const swapped = describeCredentials({ keyId: issuerId, issuerId: 'ABC123DEFG' });
  assert.match(swapped, /36 letras, formato estranho.*10 letras, formato estranho/);
  assert.ok(![right, swapped].some((text) => text.includes(issuerId) || text.includes('ABC123')));
});

test('lê a chave em qualquer formato em que ela costuma chegar, e nunca a mostra', () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const folder = mkdtempSync(join(tmpdir(), 'chave-'));
  writeFileSync(join(folder, 'AuthKey.p8'), pem);
  process.env.CHAVE_DE_TESTE = pem;
  const formats = {
    texto: pem,
    'quebras escritas': pem.replaceAll('\n', '\\n'),
    'espaços no lugar das quebras': pem.replaceAll('\n', ' '),
    'só o miolo': pem.replace(/-----[^-]+-----/g, '').trim(),
    'base64 do arquivo': Buffer.from(pem).toString('base64'),
    arquivo: `@file:${join(folder, 'AuthKey.p8')}`,
    variável: '@env:CHAVE_DE_TESTE',
    'entre aspas': `"${pem.trim()}"`,
  };
  try {
    for (const [name, value] of Object.entries(formats))
      assert.ok(readPrivateKey(value).equals(privateKey), name);
  } finally {
    rmSync(folder, { recursive: true });
    delete process.env.CHAVE_DE_TESTE;
  }
  const broken = pem.replace(/[A-Za-z0-9]{40}/, 'segredo');
  assert.throws(
    () => readPrivateKey(broken),
    (error) => /formato conhecido/.test(error.message) && !error.message.includes('segredo'),
  );
});

test('usa o perfil da App Store em vigor que vale por mais tempo', () => {
  const profile = (name, changes = {}) => ({
    attributes: {
      name,
      profileType: 'IOS_APP_STORE',
      profileState: 'ACTIVE',
      expirationDate: '2027-06-01T00:00:00.000+00:00',
      ...changes,
    },
  });
  const now = Date.UTC(2026, 11, 23);
  const profiles = [
    profile('vencido', { expirationDate: '2026-12-01T00:00:00.000+00:00' }),
    profile('primeiro'),
    profile('mais longo', { expirationDate: '2027-12-09T00:00:00.000+00:00' }),
    profile('invalidado', { profileState: 'INVALID', expirationDate: '2028-01-01T00:00:00.000+00:00' }),
    profile('de desenvolvimento', {
      profileType: 'IOS_APP_DEVELOPMENT',
      expirationDate: '2028-01-01T00:00:00Z',
    }),
  ];
  assert.equal(currentProfile(profiles, now).name, 'mais longo');
  assert.equal(currentProfile(profiles.slice(0, 1), now), null);
});
