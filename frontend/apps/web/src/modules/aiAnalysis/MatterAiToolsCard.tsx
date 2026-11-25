import { useState } from 'react';
import { Button, Card } from '@orvya/ui';
import { AiCreditsHint } from './AiParts';
import { CaseLawModal } from './CaseLawModal';
import { DraftModal } from './DraftModal';

/** Redação e pesquisa com IA no processo: minuta a partir do processo e jurisprudência com fonte oficial. */
export function MatterAiToolsCard({ matterId, readOnly = false }: { matterId: string; readOnly?: boolean }) {
  const [open, setOpen] = useState<'draft' | 'caseLaw' | null>(null);
  return (
    <Card title="Redação e pesquisa com IA">
      <div className="stack-sm">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={readOnly} onClick={() => setOpen('draft')}>Minuta com IA</Button>
          <Button size="sm" variant="outline" disabled={readOnly} onClick={() => setOpen('caseLaw')}>Pesquisar jurisprudência</Button>
        </div>
        <AiCreditsHint kinds={['DRAFT', 'CASE_LAW']} />
      </div>
      {open === 'draft' && <DraftModal matterId={matterId} onClose={() => setOpen(null)} />}
      {open === 'caseLaw' && <CaseLawModal matterId={matterId} onClose={() => setOpen(null)} />}
    </Card>
  );
}
