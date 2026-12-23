/** Tamanhos, tempos, caminhos e a busca nas listas da CLI. */

const number = (value: number, digits: number) =>
  value.toLocaleString('pt-BR', { maximumFractionDigits: digits });

export function sizeOf(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const level = bytes < 1 ? 0 : Math.min(units.length - 1, Math.floor(Math.log2(bytes) / 10));
  const value = bytes / 1024 ** level;
  return `${number(value, level > 0 && value < 100 ? 1 : 0)} ${units[level]}`;
}

/** Quanto um comando levou: "2,4 s", "1 min 20 s", "2 h 5 min". */
export function timeOf(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 10) return `${number(ms / 1000, 1)} s`;
  if (seconds < 60) return `${seconds} s`;
  const [big, small, one, two] =
    seconds < 3600
      ? [seconds / 60, seconds % 60, 'min', 's']
      : [seconds / 3600, (seconds % 3600) / 60, 'h', 'min'];
  return Math.floor(small)
    ? `${Math.floor(big)} ${one} ${Math.floor(small)} ${two}`
    : `${Math.floor(big)} ${one}`;
}

/** Relógio de contagem: "4:05". */
export const clockOf = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Há quanto tempo o servidor está ligado. */
export function uptimeOf(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  if (!days) return timeOf(seconds * 1000);
  return `${days} ${days === 1 ? 'dia' : 'dias'}${hours ? ` e ${hours} h` : ''}`;
}

/** Minutos por extenso: "30 minutos", "1 hora", "8 horas". */
export const minutesOf = (minutes: number): string =>
  minutes < 60 ? `${minutes} minutos` : minutes === 60 ? '1 hora' : `${minutes / 60} horas`;

export const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Todas as palavras procuradas aparecem, em qualquer ordem, sem contar acento e maiúscula. */
export function matches(text: string, query: string): boolean {
  const target = plain(text);
  return plain(query)
    .split(/\s+/)
    .every((word) => target.includes(word));
}

export const nameOf = (path: string): string => path.split('/').filter(Boolean).pop() ?? '/';
export const parentOf = (path: string): string => path.replace(/\/[^/]*\/?$/, '') || '/';
export const join = (folder: string, name: string): string => `${folder === '/' ? '' : folder}/${name}`;

/** Um caminho como o shell o lê: entre aspas só quando precisa. */
export const quoted = (path: string): string =>
  /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`;

/** Para o nome dos arquivos que saem da CLI: "2026-12-23-1530". */
export function stamp(date = new Date()): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}`;
}

/** O nome, no servidor, de um arquivo colado: sem espaço nem acento, para o caminho valer em qualquer programa sem aspas. */
export function pastedName(name: string, key: string): string {
  const safe = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\w.-]+/g, '-')
    .slice(-80);
  return `colado-${key}-${safe || 'arquivo'}`;
}

/** Entrega um arquivo montado na página. */
export function save(content: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(content);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

const DATE = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const TIME = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
/** "23/12/2026 às 15:30", a partir dos segundos que o servidor informa. */
export const dateAndTime = (seconds: number): string =>
  `${DATE.format(seconds * 1000)} às ${TIME.format(seconds * 1000)}`;
