import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { canonical, canonicalPath, NonceCache, sign, verifyRequest } from '../src/hmac';

const secret = 'x'.repeat(40);
const opts = (nonces = new NonceCache(130_000), now = Date.now()) => ({ secret, keyId: 'primary', clockSkewSeconds: 60, nonces, now });

function headers(o: { method?: string; path: string; body?: string; ts?: number; nonce?: string; secret?: string; keyId?: string; actor?: string }) {
  const timestamp = String(o.ts ?? Date.now());
  const nonce = o.nonce ?? randomBytes(16).toString('hex');
  const sig = sign(o.secret ?? secret, { method: o.method ?? 'GET', path: o.path, timestamp, nonce, actor: o.actor ?? 'u1', operationId: '', body: o.body ?? '' });
  return { 'x-orvya-key-id': o.keyId ?? 'primary', 'x-orvya-timestamp': timestamp, 'x-orvya-nonce': nonce, 'x-orvya-actor': o.actor ?? 'u1', 'x-orvya-operation-id': '', 'x-orvya-signature': sig };
}

test('query é ordenada no caminho canônico', () => {
  assert.equal(canonicalPath('/v1/logs?source=a&limit=10&q=x%20y'), '/v1/logs?limit=10&q=x%20y&source=a');
  assert.equal(canonicalPath('/v1/info'), '/v1/info');
  assert.equal(canonical({ method: 'get', path: '/a?b=2&a=1', timestamp: '1', nonce: 'n', actor: 'x', operationId: 'o', body: '' }).split('\n')[1], '/a?a=1&b=2');
});

test('assinatura válida é aceita (inclusive com query em outra ordem)', () => {
  const h = headers({ path: '/v1/logs?b=2&a=1' });
  const r = verifyRequest('GET', '/v1/logs?a=1&b=2', h, '', opts());
  assert.deepEqual(r, { ok: true, actor: 'u1', operationId: '' });
});

test('sem cabeçalhos → AUTH_MISSING', () => {
  const r = verifyRequest('GET', '/v1/info', {}, '', opts());
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.code, 'AUTH_MISSING');
});

test('timestamp de 2 minutos atrás → AUTH_TIMESTAMP_SKEW', () => {
  const h = headers({ path: '/v1/info', ts: Date.now() - 120_000 });
  const r = verifyRequest('GET', '/v1/info', h, '', opts());
  assert.equal(!r.ok && r.code, 'AUTH_TIMESTAMP_SKEW');
});

test('nonce repetido → AUTH_REPLAY', () => {
  const nonces = new NonceCache(130_000);
  const h = headers({ path: '/v1/info' });
  assert.equal(verifyRequest('GET', '/v1/info', h, '', opts(nonces)).ok, true);
  const r = verifyRequest('GET', '/v1/info', h, '', opts(nonces));
  assert.equal(!r.ok && r.code, 'AUTH_REPLAY');
});

test('chave errada → AUTH_INVALID_SIGNATURE; key id desconhecido → AUTH_UNKNOWN_KEY', () => {
  const r = verifyRequest('GET', '/v1/info', headers({ path: '/v1/info', secret: 'y'.repeat(40) }), '', opts());
  assert.equal(!r.ok && r.code, 'AUTH_INVALID_SIGNATURE');
  const r2 = verifyRequest('GET', '/v1/info', headers({ path: '/v1/info', keyId: 'other' }), '', opts());
  assert.equal(!r2.ok && r2.code, 'AUTH_UNKNOWN_KEY');
});

test('corpo adulterado, método ou caminho trocados → AUTH_INVALID_SIGNATURE', () => {
  const h = headers({ method: 'POST', path: '/v1/docker/containers/x/stop', body: '{"confirm":"a"}' });
  assert.equal((verifyRequest('POST', '/v1/docker/containers/x/stop', h, '{"confirm":"b"}', opts()) as any).code, 'AUTH_INVALID_SIGNATURE');
  assert.equal((verifyRequest('DELETE', '/v1/docker/containers/x/stop', h, '{"confirm":"a"}', opts()) as any).code, 'AUTH_INVALID_SIGNATURE');
  assert.equal((verifyRequest('POST', '/v1/docker/containers/y/stop', h, '{"confirm":"a"}', opts()) as any).code, 'AUTH_INVALID_SIGNATURE');
});

test('nonce não é consumido por assinatura inválida', () => {
  const nonces = new NonceCache(130_000);
  const nonce = randomBytes(16).toString('hex');
  verifyRequest('GET', '/v1/info', headers({ path: '/v1/info', nonce, secret: 'z'.repeat(40) }), '', opts(nonces));
  assert.equal(verifyRequest('GET', '/v1/info', headers({ path: '/v1/info', nonce }), '', opts(nonces)).ok, true);
});

test('NonceCache expira entradas antigas', () => {
  const c = new NonceCache(1000);
  assert.equal(c.check('a', 0), true);
  assert.equal(c.check('a', 500), false);
  assert.equal(c.check('a', 1500), true);
});
