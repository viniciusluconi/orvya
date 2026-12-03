import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button, Card, Field, Select, Skeleton, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { CaptainMark } from '@/widget/icons';
import { captainAssistantPath, captainPath } from '../../paths';
import type { AssistantSummary } from './types';

/** Aba Captain da caixa de entrada (como a "Bot configuration" da caixa no Chatwoot): o assistente que responde. */
export function CaptainInboxCard({ inboxId, assistantId, onSaved }: { inboxId: string; assistantId: string | null | undefined; onSaved: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['sa', 'captain', 'assistants'],
    queryFn: ({ signal }) => api.get<{ assistants: AssistantSummary[]; configured: boolean }>('/superadmin/captain/assistants', undefined, { signal }),
  });
  const choose = async (value: string) => {
    try {
      await api.put(`/superadmin/support/inboxes/${inboxId}`, { captainAssistantId: value || null });
      void qc.invalidateQueries({ queryKey: ['sa', 'captain'] });
      void qc.invalidateQueries({ queryKey: ['sa', 'support', 'inboxes'] });
      onSaved();
      toast.success(value ? 'O Captain passa a responder nesta caixa.' : 'Captain desligado nesta caixa.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  if (list.isLoading) return <Skeleton height={120} />;
  const assistants = list.data?.assistants ?? [];
  return (
    <Card className="captain-card" title={<span className="inline-flex items-center gap-2"><CaptainMark size={18} /> <span className="captain-text">Captain</span></span>}>
      <p className="mb-3 text-sm text-muted-foreground">Com um assistente, as mensagens novas desta caixa passam primeiro pelo Captain. Quando a pessoa pede a equipe ou o Captain não consegue ajudar, a conversa vai para “Aguardando a equipe”.</p>
      {list.data && !list.data.configured && <p className="mb-3 text-sm text-warning">O motor do Captain ainda não tem chave: <Link className="underline" to={captainPath('engine')}>configurar</Link>.</p>}
      {assistants.length ? (
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Assistente" htmlFor="inbox-captain" className="min-w-64">
            <Select id="inbox-captain" value={assistantId ?? ''} onChange={(e) => void choose(e.target.value)} options={[{ value: '', label: 'Nenhum (direto para a equipe)' }, ...assistants.map((a) => ({ value: a.id, label: a.name }))]} />
          </Field>
          {assistantId && <Link to={captainAssistantPath(assistantId)} className="text-sm underline">Abrir o assistente</Link>}
        </div>
      ) : (
        <Link to={captainAssistantPath('new')}><Button>Criar um assistente</Button></Link>
      )}
    </Card>
  );
}
