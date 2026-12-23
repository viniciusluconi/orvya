import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

// Numa máquina lenta, o simulador às vezes perde ou cancela o toque que o roteiro mandou, e a tela fica como estava. Isso
// aparece nos registros do aparelho. Um toque entregue a que o app não respondeu é erro do app e nunca conta aqui.

const MOMENT = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+/;

async function* lines(file) {
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    const moment = MOMENT.exec(line)?.[0];
    if (moment) yield { moment, line };
  }
}

const unescape = (text) =>
  text.replace(
    /&(lt|gt|quot|apos|amp);/g,
    (_, name) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[name],
  );

/** Roteiros que falharam, pelo relatório do Maestro. */
export function failedFlows(report) {
  return [...report.matchAll(/<testcase\b([^>]*?)(\/?)>/g)]
    .map(([, attributes]) =>
      Object.fromEntries(
        [...attributes.matchAll(/(\w+)="([^"]*)"/g)].map(([, key, value]) => [key, unescape(value)]),
      ),
    )
    .filter((flow) => flow.status !== 'SUCCESS')
    .map(({ name, file }) => ({ name, file }));
}

/** O último toque do roteiro não chegou inteiro ao app? */
export async function lostLastTouch(logs) {
  const driver = join(logs, 'device-xctest.log');
  const device = join(logs, 'device-simulator.log');
  if (!existsSync(driver) || !existsSync(device)) return false;
  let tapped = '';
  for await (const { moment, line } of lines(driver)) if (/ Tapping \d/.test(line)) tapped = moment;
  if (!tapped) return false;
  let delivered = false;
  for await (const { moment, line } of lines(device)) {
    if (moment < tapped) continue;
    if (line.includes('canceling paths contacts: [pathIndex')) return true;
    if (line.includes(' Orvya[') && line.includes('Sending UIEvent type: 0;')) delivered = true;
  }
  return !delivered;
}

/** Arquivos dos roteiros a refazer; nenhum quando ao menos uma falha não foi toque perdido. */
export async function flowsToRepeat(output, reportName) {
  const failed = failedFlows(readFileSync(join(output, reportName), 'utf8'));
  const runs = readdirSync(output, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(output, entry.name))
    .sort()
    .reverse();
  for (const { name, file } of failed) {
    const run = runs.find((folder) => existsSync(join(folder, name, 'logs')));
    if (!file || !run || !(await lostLastTouch(join(run, name, 'logs')))) return [];
  }
  return failed.map(({ file }) => file);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  for (const file of await flowsToRepeat(process.argv[2], process.argv[3])) console.log(file);
}
