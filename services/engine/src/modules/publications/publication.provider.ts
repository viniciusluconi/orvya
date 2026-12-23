/**
 * Contrato da captura em diários oficiais, implementado por `DjenPublicationProvider`. A importação de CSV e JSON e o
 * provedor manual são do Laravel (`app/Modules/Publications`).
 */
export interface RawPublication {
  publishedAt: Date;
  journal: string | null;
  content: string;
  cnjNumber: string | null;
  /** Tipo da comunicação no DJEN ("Intimação", "Citação", "Edital"…); separa as abas Intimação e Publicação da lista. */
  communicationType?: string | null;
  /** Órgão que expediu a comunicação (vara, câmara, gabinete). */
  courtUnit?: string | null;
  /** Endereço do documento oficial: o caminho para ler a comunicação publicada sem o texto. */
  sourceUrl?: string | null;
  externalId?: string | null;
}

/** Comunicação cancelada na fonte: não é capturada, só marca a que já tinha sido. */
export interface CanceledPublication {
  externalId: string;
  canceledAt: Date | null;
  reason: string | null;
}

/** O que a leitura encontra além das publicações. */
export interface CaptureHooks {
  onCanceled?: (items: CanceledPublication[]) => void;
  /** Comunicações que o provedor não conseguiu ler, por chave estável (a mesma em toda releitura). */
  onUnreadable?: (keys: string[]) => void;
}

export interface PublicationSearchRef {
  personKind?: string;
  id: string;
  kind: string;
  name: string;
  oabNumber: string | null;
  oabUf: string | null;
  scope: string;
  states: string[];
}

export interface PublicationProvider {
  readonly name: string;
  /** Captura automática habilitada? (false = somente importação manual). */
  readonly automatic: boolean;
  fetchNew(search: PublicationSearchRef, since: Date | null, hooks?: CaptureHooks): Promise<RawPublication[]>;
}
