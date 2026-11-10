// node --test services/realtime/test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeCommand, frame, preamble, RespReader } from './lib.mjs';

test('codifica comandos RESP com bytes UTF-8', () => {
  assert.equal(encodeCommand(['SUBSCRIBE', 'canal:é']).toString('binary'), '*2\r\n$9\r\nSUBSCRIBE\r\n$8\r\ncanal:\xc3\xa9\r\n');
});

test('lê respostas RESP em pedaços, inclusive mensagens de pub/sub', () => {
  const r = new RespReader();
  const payload = '{"type":"alert.created","payload":{"t":"ação"}}';
  const raw = Buffer.from(`+OK\r\n*3\r\n$9\r\nsubscribe\r\n$5\r\ncanal\r\n:1\r\n*3\r\n$7\r\nmessage\r\n$5\r\ncanal\r\n$${Buffer.byteLength(payload)}\r\n${payload}\r\n-ERR x\r\n`);
  const out = [];
  for (let i = 0; i < raw.length; i += 7) {
    r.push(raw.subarray(i, i + 7));
    for (let m = r.next(); m !== undefined; m = r.next()) out.push(m);
  }
  assert.deepEqual(out, ['OK', ['subscribe', 'canal', 1], ['message', 'canal', payload], { error: 'ERR x' }]);
});

test('quadros SSE iguais aos do EventStream PHP', () => {
  assert.equal(frame('{"type":"alert.read","payload":{}}'), 'event: alert.read\ndata: {"type":"alert.read","payload":{}}\n\n');
  assert.equal(frame('{"payload":1}'), 'event: message\ndata: {"payload":1}\n\n');
  assert.equal(frame('texto'), 'data: texto\n\n');
  assert.equal(frame('[1,2]'), 'data: [1,2]\n\n');
  assert.equal(preamble(new Date('2026-11-10T01:02:03.456Z')), 'retry: 5000\nevent: ready\ndata: {"at":"2026-11-10T01:02:03.456Z"}\n\n');
});
