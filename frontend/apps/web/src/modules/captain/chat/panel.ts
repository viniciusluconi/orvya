import { createContext, useContext } from 'react';
import type { DocumentProposal, FileProposal } from './api';
import type { Source } from './sources';

export type DocumentLike = DocumentProposal | FileProposal;

/** O que o painel ao lado do chat mostra: um documento pronto (PDF, Word ou o texto da minuta) ou as fontes. */
export type PanelContent =
  | { kind: 'document'; key: string; proposal: DocumentLike }
  | { kind: 'sources'; key: string; sources: Source[] };

/** Nome estável do documento: a resposta troca de id quando termina, o documento não. */
export const documentKey = (p: DocumentLike): string =>
  p.type === 'FILE' ? `file:${p.files.map((f) => f.id).join(',')}` : `draft:${p.title}:${p.content.length}`;

export const documentContent = (proposal: DocumentLike): PanelContent => ({
  kind: 'document',
  key: documentKey(proposal),
  proposal,
});

interface PanelState {
  openKey: string | null;
  open: (content: PanelContent) => void;
  /** Documento do Orvya em que cada arquivo (pelo id) ou minuta (pela chave) foi salvo nesta tela. */
  saved: Record<string, string>;
}

export const PanelContext = createContext<PanelState>({ openKey: null, open: () => undefined, saved: {} });
export const usePanel = () => useContext(PanelContext);
