import type { ServerResponse } from 'node:http';
import { HttpError } from './errors';

export interface EngineRequest {
  path: string;
  body: any;
  /** Dispara quando o cliente abandona a conexão antes da resposta terminar. */
  signal: AbortSignal;
  res: ServerResponse;
}

export type Dispatch = (request: EngineRequest) => Promise<unknown> | unknown;

export const MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  webp: 'image/webp',
};

/** Resposta binária com o tipo informado. */
export class Binary {
  constructor(
    readonly data: Uint8Array,
    readonly contentType: string,
    /** Cabeçalhos extras da resposta (ex.: nome do documento do tribunal). */
    readonly headers: Record<string, string> = {},
  ) {}
}

/** A rota já escreveu a resposta (NDJSON). */
export const STREAMED = Symbol('streamed');

/** Tabela de rotas por caminho exato. */
export function table(routes: Record<string, Dispatch>): Dispatch {
  return (request) => {
    if (!Object.hasOwn(routes, request.path)) throw new HttpError(404, 'NOT_FOUND', 'Rota não encontrada.');
    return routes[request.path](request);
  };
}
