/**
 * A conversa da página com o serviço da CLI (scripts/cli/gateway.py) e, por ele, com o agente que roda como root no servidor
 * (scripts/cli/agent.py): textos em JSON, com o tipo em `t`, e dados com o canal (1 byte), o número (4 bytes) e o conteúdo.
 * Mudou uma mensagem aqui, muda nos dois, e a VERSION dos três com o App\Modules\Superadmin\System\CliGateway.
 */
export const PROTOCOL = 'orvya-cli.1';
/** Canais dos dados. */
export const TERMINAL = 1;
export const FILE = 2;
/** Maior pedaço de dados numa mensagem (o serviço aceita até 1 MB). */
export const PIECE = 128 * 1024;

/** Minutos sem uso até pedir a senha de novo, e dos terminais sem nenhuma tela aberta: os que o serviço aceita. */
export const IDLE_MINUTES = [5, 15, 30, 60, 120];
export const KEEP_MINUTES = [10, 60, 480, 1440];

export interface Message {
  t: string;
  [key: string]: unknown;
}

export interface ServerInfo {
  host: string;
  system: string;
  kernel: string;
  arch: string;
  user: string;
  home: string;
}

export interface Attached {
  mark: string;
  layout: unknown;
  terminals: number[];
  server: ServerInfo;
}

/** A saída guardada de um terminal: vem logo depois, do byte `start` ao `end`, e `fresh` pede a tela limpa. */
export interface Replay {
  id: number;
  start: number;
  end: number;
  fresh: boolean;
  modes: string;
  sizes: [number, number, number][];
}

export interface Stats {
  cpu: number | null;
  cores: number;
  load: number[];
  uptime: number;
  /** Bytes por segundo recebidos e enviados pela rede. */
  net: [number, number] | null;
  /** Usado e total, em bytes. */
  memory: [number, number];
  swap: [number, number];
  disk: [number, number];
}

/** Um item de pasta: `d` pasta, `f` arquivo, `l` atalho (com o destino em `to` e o tipo dele em `leads`), `o` outro. */
export interface FileEntry {
  name: string;
  kind: 'd' | 'f' | 'l' | 'o';
  size: number;
  at: number;
  mode: string;
  owner: string;
  to?: string;
  leads?: string;
}

export interface Folder {
  path: string;
  entries: FileEntry[];
  total: number;
}

export interface SavedCommand {
  name: string;
  command: string;
}

export interface PastCommand {
  command: string;
  at: number | null;
}

/** Por que a tela foi solta: daqui em diante, só com a senha do root. */
export type Reason = 'asked' | 'elsewhere' | 'idle' | 'access' | 'ended' | 'expired' | 'restart' | 'lost';

/** Um pedido que o servidor não atendeu, com a frase pronta para a tela; `code` quando a tela decide o que fazer. */
export class Refused extends Error {
  constructor(
    message: string,
    public code: string | null = null,
  ) {
    super(message);
  }
}

const encoder = new TextEncoder();

export function pack(channel: number, id: number, content: Uint8Array | string): ArrayBuffer {
  const bytes = typeof content === 'string' ? encoder.encode(content) : content;
  const frame = new Uint8Array(5 + bytes.length);
  frame[0] = channel;
  new DataView(frame.buffer).setUint32(1, id);
  frame.set(bytes, 5);
  return frame.buffer;
}

export function unpack(frame: ArrayBuffer): { channel: number; id: number; bytes: Uint8Array } {
  const view = new DataView(frame);
  return { channel: view.getUint8(0), id: view.getUint32(1), bytes: new Uint8Array(frame, 5) };
}
