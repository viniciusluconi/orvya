import { useState } from 'react';
import { Button, Card } from '@orvya/ui';
import { CaseLawModal } from './CaseLawModal';
import { DraftModal } from './DraftModal';

/** Redação e pesquisa com IA no processo: minuta a partir do processo e jurisprudência com fonte oficial. */
export function MatterAiToolsCard({ matterId, readOnly = false }: { matterId: string; readOnly?: boolean }) {
  const [open, setOpen] = useState<'draft' | 'caseLaw' | null>(null);
  return (
    <Card title="Redação e pesquisa com IA">
      <div className="stack-sm">
        <p className="m-0 text-sm text-muted-foreground">Minuta de peça ou documento a partir do processo e pesquisa de jurisprudência só em sites oficiais, com a fonte de cada julgado.</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={readOnly} onClick={() => setOpen('draft')}>Minuta com IA</Button>
          <Button size="sm" variant="outline" disabled={readOnly} onClick={() => setOpen('caseLaw')}>Pesquisar jurisprudência</Button>
        </div>
      </div>
      {open === 'draft' && <DraftModal matterId={matterId} onClose={() => setOpen(null)} />}
      {open === 'caseLaw' && <CaseLawModal matterId={matterId} onClose={() => setOpen(null)} />}
    </Card>
  );
}
