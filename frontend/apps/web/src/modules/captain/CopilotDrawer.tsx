import { useEffect, useRef, useState } from 'react';
import { Banner, Button, IconButton, Modal, Textarea } from '@orvya/ui';
import { useQuickAdd } from '@/app/quickAdd';
import { api, errorMessage } from '@/lib/api';
import { date } from '@/lib/format';
import { CaptainMark } from '@/widget/icons';
import { useCaptainFeature, type CopilotProposal } from './api';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  proposals?: CopilotProposal[];
}

const SUGGESTIONS = ['Quais prazos vencem nesta semana?', 'Quais publicações chegaram hoje e ainda não foram tratadas?', 'Resuma a situação do processo de um cliente'];

/**
 * "Perguntar ao Captain" (Copilot do escritório) na barra superior: perguntas sobre prazos, processos, publicações,
 * clientes e financeiro, respondidas com as permissões de quem pergunta. O Captain não altera nada: o prazo que ele
 * propõe abre o formulário de sempre, preenchido, para a pessoa conferir e salvar.
 */
export function CaptainCopilotButton({ className }: { className?: string }) {
  const feature = useCaptainFeature('copilot');
  const [open, setOpen] = useState(false);
  if (!feature.visible) return null;
  return (
    <>
      <IconButton size="icon-sm" label="Perguntar ao Captain" aria-haspopup="dialog" aria-expanded={open} className={className} onClick={() => setOpen(true)}>
        <CaptainMark size={20} />
      </IconButton>
      {open && <CopilotDrawer onClose={() => setOpen(false)} />}
    </>
  );
}

function CopilotDrawer({ onClose }: { onClose: () => void }) {
  const feature = useCaptainFeature('copilot');
  const quickAdd = useQuickAdd();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView?.({ block: 'end' }), [turns, busy]);

  const send = async (message = text.trim()) => {
    if (!message || busy) return;
    const history = turns.map(({ role, content }) => ({ role, content }));
    setTurns((t) => [...t, { role: 'user', content: message }]);
    setText('');
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ text: string; proposals: CopilotProposal[] }>('/captain/copilot', { message, history });
      setTurns((t) => [...t, { role: 'assistant', content: r.text || 'Não consegui responder agora.', proposals: r.proposals }]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      placement="drawer"
      size="medium"
      title={<span className="flex items-center gap-2"><CaptainMark size={18} /> Perguntar ao <span className="captain-text">Captain</span></span>}
      headerActions={turns.length > 0 ? <Button variant="ghost" size="sm" className="captain-link" onClick={() => setTurns([])}>Nova conversa</Button> : undefined}
      footer={
        <div className="flex w-full items-end gap-2">
          <Textarea
            aria-label="Pergunta ao Captain"
            rows={2}
            value={text}
            disabled={!feature.usable}
            placeholder={feature.usable ? 'Pergunte sobre prazos, processos, publicações, clientes…' : (feature.reason ?? undefined)}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <Button className="captain-button" onClick={() => void send()} disabled={!feature.usable || busy || !text.trim()}>Enviar</Button>
        </div>
      }
    >
      <div className="flex min-h-full flex-col gap-3" aria-live="polite">
        {turns.length === 0 && (
          <div className="flex flex-col gap-2">
            <p className="m-0 text-sm text-muted-foreground">O Captain consulta os dados do escritório com as suas permissões. Processos em segredo de justiça ficam de fora.</p>
            {feature.usable && SUGGESTIONS.map((s) => (
              <Button key={s} variant="outline" size="sm" className="justify-start text-left" onClick={() => void send(s)}>{s}</Button>
            ))}
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className={t.role === 'user' ? 'ml-auto max-w-[85%] rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground' : 'mr-auto max-w-[90%] rounded-lg bg-muted px-3 py-2 text-sm'}>
            {t.role === 'assistant' && <span className="mb-1 flex items-center gap-1 text-xs text-muted-foreground"><CaptainMark size={11} /> <span className="captain-text">Captain</span></span>}
            <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{t.content}</span>
            {t.proposals?.map((p, n) => (
              <div key={n} className="mt-2 rounded-md border bg-background p-2">
                <p className="m-0 font-medium">Prazo: {p.title}</p>
                <p className="m-0 text-xs text-muted-foreground">Vence em {date(p.dueDate)}{p.matterTitle ? ` · ${p.matterTitle}` : ''}</p>
                <Button
                  size="sm"
                  className="captain-button mt-2"
                  onClick={() => quickAdd('DEADLINE', { title: p.title, date: p.dueDate, matterId: p.matterId ?? undefined, matterLabel: p.matterTitle ?? undefined, description: p.description ?? undefined })}
                >
                  Revisar e criar prazo
                </Button>
              </div>
            ))}
          </div>
        ))}
        {busy && <span className="mr-auto text-sm text-muted-foreground">O Captain está consultando…</span>}
        {error && <Banner tone="danger">{error}</Banner>}
        <div ref={end} />
      </div>
    </Modal>
  );
}
