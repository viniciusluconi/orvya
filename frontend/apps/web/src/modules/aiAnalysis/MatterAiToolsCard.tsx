import { useState } from 'react';
import { AiDraftingButtons } from './AiToolButtons';
import { CaseLawModal } from './CaseLawModal';
import { DraftModal } from './DraftModal';

/**
 * Redação e pesquisa com IA no processo: minuta a partir do processo e jurisprudência com fonte oficial. Desde 28/11/2026
 * sem cartão: cada ação é um bloco próprio na coluna lateral, com os créditos que vai gastar dentro do botão.
 */
export function MatterAiToolsCard({ matterId, readOnly = false }: { matterId: string; readOnly?: boolean }) {
  const [open, setOpen] = useState<'draft' | 'caseLaw' | null>(null);
  return (
    <>
      <AiDraftingButtons disabled={readOnly} onDraft={() => setOpen('draft')} onCaseLaw={() => setOpen('caseLaw')} />
      {open === 'draft' && <DraftModal matterId={matterId} onClose={() => setOpen(null)} />}
      {open === 'caseLaw' && <CaseLawModal matterId={matterId} onClose={() => setOpen(null)} />}
    </>
  );
}
