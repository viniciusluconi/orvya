// Referência do `new Date(string)` do V8 para `tests/Unit/V8DateParserTest.php`.
// Uso (na raiz do orvya-php, com o Node do original): TZ=UTC node scripts/tools/v8-date/generate.mjs
// O fuso é UTC porque o servidor do original roda em UTC; a saída é determinística (gerador com semente fixa).
import { writeFileSync } from 'node:fs';

let seed = 20261110;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (a) => a[Math.floor(rnd() * a.length)];

const fixed = [
  // divergências antigas da paridade (tests/Fixtures/zod-parity/accepted.json)
  '0', '1', '2', '00000000000', '10/03/2026', 'Etc/GMT+3',
  // ISO
  '2026-03-10', '2026-03', '2026', '2026-03-10T10:00', '2026-03-10T10:00Z', '2026-03-10T10:00:00.1234-03:00',
  '2026-03-10T10:00+0530', '2026-02-30', '2026-02-31T00:00Z', '2026-13-01', '2026-03-10T24:00:00Z', '2026-03-10T24:00:01Z',
  '+002026-03-10', '-000000-01-01', '+275760-09-13T00:00:00Z', '+275760-09-13T00:00:00.001Z', '-271821-04-20T00:00:00Z',
  '-271821-04-19T23:59:59.999Z', '2026-03-10T10:00:00\n',
  // legado
  'Mar 5', '5 Mar', 'Mar 5 2026', '2026 Mar 5', '5 Mar 26', 'Tuesday, March 10, 2026', 'March 10, 2026 10:00 AM',
  'Tue Mar 10 2026 10:00:00 GMT-0300 (Horário Padrão de Brasília)', 'Sat, 01 Jan 2000 00:00:00 GMT', '2026-03-10 10:00',
  '2026/3/10 25:00', '2026/3/10 24:00', 'Jan 1 2000 GMT+0530', 'Jan 1 2000 GMT-8', 'Jan 1 2000 UTC+05:30',
  'Jan 1 2000 10:00 +0300', '1/1/1 1:1:1.1', '12:00', '1 12:00 am', '1 12:00 pm', '13 pm 1', '1 1 2000 12 pm', '1 EST',
  '1 Z', '1 T', 'T 1', 'abc 1', 'abc1', '1 abc', '(c) 2026', '1 2 3 4', '31 31 31', '1:2:3:4:5', '1::', '1:: 2::',
  '10 de março de 2026', '20260310', '2026.03.10', '10.03.2026', '1.5', '10:00.5', '1 +3', '1 10:00 +3', '1 10:00 +123456',
  '1 UTC+', 'Jan 32', 'Feb 29 2001', 'Feb 29 2000', '-1', '+1', '1-2-3', '2026-3-10', '99', '50', '49', '100', 'Jan 1 50',
  'Jan 1 0', 'Jan 1 1000000', 'Jan 1 999999', '\u00002026', '2026\u0000xyz', ' 2026-03-10', '1 2', '1 2', '',
  ' ', 'Invalid Date', 'null', 'undefined', 'NaN', 'true', '1e3', '0x10', '2026-03-10T10:00:00Z ', '10/03/2026 14:30',
];

const vocab = ['0', '1', '2', '3', '9', '10', '12', '13', '24', '25', '29', '30', '31', '32', '49', '50', '59', '60', '99', '100',
  '999', '1000', '2026', '0000', '00', '01', '000000', '123456', '-', '+', ':', '.', '/', ',', ' ', '\t', '\n', 'T', 'Z',
  'GMT', 'UTC', 'EST', 'pst', 'Jan', 'March', 'dec', 'am', 'PM', 'Etc', '(', ')', '(x)', 'Mon', 'x', ' ', ' ',
  'é', '2026-03-10', 'T10:00', '10:00:00', '.123', '.5', '-03:00', '+0530', '24:00', '::', '12345678901'];
const valid = [];
const invalid = [];
for (let i = 0; i < 200000 && (valid.length < 1200 || invalid.length < 800); i++) {
  const n = 1 + Math.floor(rnd() * 6);
  let s = '';
  for (let j = 0; j < n; j++) s += pick(vocab);
  const ms = new Date(s).getTime();
  const bucket = Number.isNaN(ms) ? invalid : valid;
  if (bucket.length < (bucket === valid ? 1200 : 800) && !fixed.includes(s)) bucket.push(s);
}

const cases = [...new Set([...fixed, ...valid, ...invalid])].map((s) => {
  const ms = new Date(s).getTime();
  return [s, Number.isNaN(ms) ? null : ms];
});
writeFileSync(new URL('../../../backend/tests/Fixtures/v8-date/cases.json', import.meta.url), JSON.stringify({ node: process.version, tz: 'UTC', cases }));
console.log(`${cases.length} casos (${process.version})`);
