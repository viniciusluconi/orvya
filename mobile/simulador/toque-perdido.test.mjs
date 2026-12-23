import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { flowsToRepeat } from './toque-perdido.mjs';

const at = (time) => `2026-01-10 10:00:${time}+0000`;
const tap = (time) => `${at(time)} maestro-driver[1:2] Tapping 57.0, 100.0`;
const received = (time) =>
  `${at(time)}  localhost Orvya[9]: (UIKitCore) Sending UIEvent type: 0; subtype: 0; to windows: 1`;
const cancelled = (time) =>
  `${at(time)}  localhost backboardd[3]: canceling paths contacts: [pathIndex: 2; touching]`;

/** Monta a pasta que o Maestro deixa e devolve os roteiros a refazer. */
async function repeat(t, flows) {
  const output = mkdtempSync(join(tmpdir(), 'roteiros-'));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  const cases = flows.map(({ name, file, passed, driver, device }) => {
    const logs = join(output, '2026-01-10_100000', name, 'logs');
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, 'device-xctest.log'), driver.join('\n'));
    writeFileSync(join(logs, 'device-simulator.log'), device.join('\n'));
    const start = `<testcase id="${name}" name="${name}" file="${file}" status="${passed ? 'SUCCESS' : 'ERROR'}"`;
    return passed ? `${start}/>` : `${start}><failure>Assertion is false</failure></testcase>`;
  });
  writeFileSync(
    join(output, 'resultado.xml'),
    `<testsuites><testsuite>${cases.join('')}</testsuite></testsuites>`,
  );
  return flowsToRepeat(output, 'resultado.xml');
}

const agenda = {
  name: 'Agenda',
  file: 'agenda.yaml',
  passed: true,
  driver: [tap('01.0')],
  device: [received('01.1')],
};
const neverArrived = {
  name: 'Painéis',
  file: 'paineis.yaml',
  driver: [tap('01.0'), tap('05.0')],
  device: [received('01.1')],
};
const cut = {
  name: 'Nova tarefa',
  file: 'tarefa.yaml',
  driver: [tap('05.0')],
  device: [received('05.1'), cancelled('05.3')],
};
const ignored = { name: 'Pessoas', file: 'pessoas.yaml', driver: [tap('05.0')], device: [received('05.1')] };

test('refaz só os roteiros em que o toque não chegou ao app ou foi cancelado pelo simulador', async (t) => {
  assert.deepEqual(await repeat(t, [agenda, neverArrived, cut]), ['paineis.yaml', 'tarefa.yaml']);
});

test('toque entregue a que o app não respondeu é falha: nada é refeito', async (t) => {
  assert.deepEqual(await repeat(t, [ignored]), []);
  assert.deepEqual(await repeat(t, [neverArrived, ignored]), []);
});

test('um toque cancelado antes do último não desculpa a falha', async (t) => {
  const earlier = {
    ...ignored,
    driver: [tap('01.0'), tap('05.0')],
    device: [cancelled('01.2'), received('05.1')],
  };
  assert.deepEqual(await repeat(t, [earlier]), []);
});

test('sem toque nem registros, nada é refeito', async (t) => {
  assert.deepEqual(await repeat(t, [{ ...ignored, driver: [], device: [] }]), []);
});
