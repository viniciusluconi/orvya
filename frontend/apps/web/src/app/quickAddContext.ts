import { createContext, useContext } from 'react';
import type { QuickAddContext, QuickAddKind } from './quickAdd';

export const QuickAddCtx = createContext<(kind: QuickAddKind, context?: QuickAddContext) => void>(
  () => undefined,
);

/**
 * Contexto ambiente do "adicionar": a página aberta (hoje, a do processo) publica o contexto dela, e o menu
 * "Adicionar" do cabeçalho o herda nos itens de atividade e de atendimento, para o que se cria de dentro do
 * processo já nascer vinculado a ele, como nascia pelo "+" da aba (removido em 08/12/2026). Fora dessas páginas o
 * contexto é nulo e o cabeçalho cria sem vínculo, como sempre.
 */
export interface AmbientQuickAdd {
  context: QuickAddContext | null;
  publish: (context: QuickAddContext | null) => void;
}

export const AmbientQuickAddCtx = createContext<AmbientQuickAdd>({
  context: null,
  publish: () => undefined,
});

export const useAmbientQuickAdd = () => useContext(AmbientQuickAddCtx);
