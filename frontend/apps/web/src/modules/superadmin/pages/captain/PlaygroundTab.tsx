import { useState } from 'react';
import { Badge, Button, Card, Textarea, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { CaptainMark } from '@/widget/icons';
import { useSaPerms } from '../../ui';
import { SyncBadge } from './CaptainPage';
import { usd, type AssistantSummary } from './types';

interface Turn {
  role: 'user' | 'captain';
  text: string;
  tools?: string[];
  effects?: Record<string, unknown>;
}

interface PlaygroundReply {
  messages: string[];
  tools: string[];
  effects: Record<string, unknown>;
  costCents: number | null;
}

/**
 * Playground do assistente (como o do Chatwoot): conversa de teste numa sessão própria do agente gerenciado. Passar
 * para a equipe, encerrar, notas e etiquetas só aparecem como o que o Captain faria.
 */
export function PlaygroundTab({ assistant }: { assistant: AssistantSummary }) {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [cost, setCost] = useState<number | null>(null);
  const [fresh, setFresh] = useState(true);

  const send = async () => {
    const message = text.trim();
    if (!message || busy) return;
    setTurns((t) => [...t, { role: 'user', text: message }]);
    setText('');
    setBusy(true);
    try {
      const r = await api.post<PlaygroundReply>(`/superadmin/captain/assistants/${assistant.id}/playground`, { message, reset: fresh });
      setFresh(false);
      setCost(r.costCents);
      setTurns((t) => [...t, ...(r.messages.length ? r.messages : ['(sem resposta)']).map((m, i, all) => ({ role: 'captain' as const, text: m, ...(i === all.length - 1 ? { tools: r.tools, effects: r.effects } : {}) }))]);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!canWrite) return <p className="text-sm text-muted-foreground">O playground é para quem pode editar o Captain.</p>;
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <Card title="Conversa de teste" action={<Button variant="ghost" size="sm" onClick={() => { setTurns([]); setFresh(true); setCost(null); }}>Recomeçar</Button>}>
        <div className="flex min-h-72 flex-col gap-2" aria-live="polite">
          {turns.length === 0 && <p className="text-sm text-muted-foreground">Escreva como se fosse um cliente. O Captain responde com a configuração publicada do assistente.</p>}
          {turns.map((t, i) => (
            <div key={i} className={t.role === 'user' ? 'ml-auto max-w-[80%] rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground' : 'mr-auto max-w-[80%] rounded-lg bg-muted px-3 py-2 text-sm'}>
              {t.role === 'captain' && <span className="mb-1 flex items-center gap-1 text-xs text-muted-foreground"><CaptainMark size={11} /> <span className="captain-text">Captain</span></span>}
              <span className="whitespace-pre-wrap">{t.text}</span>
              {!!t.tools?.length && <span className="mt-1 block text-xs text-muted-foreground">Ferramentas: {t.tools.join(', ')}</span>}
              {t.effects && 'handoff' in t.effects && <span className="mt-1 block text-xs">Passaria para a equipe: {String(t.effects.handoff)}</span>}
              {t.effects && 'resolve' in t.effects && <span className="mt-1 block text-xs">Encerraria a conversa: {String(t.effects.resolve)}</span>}
            </div>
          ))}
          {busy && <span className="mr-auto text-sm text-muted-foreground">Captain está digitando…</span>}
        </div>
        <div className="mt-3 flex items-end gap-2">
          <Textarea aria-label="Mensagem de teste" rows={2} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} placeholder="Teste uma pergunta…" />
          <Button className="captain-button" onClick={() => void send()} disabled={busy || !text.trim()}>Enviar</Button>
        </div>
      </Card>
      <Card title="Sessão de teste">
        <dl className="grid gap-2 text-sm">
          <div><dt className="text-muted-foreground">Assistente</dt><dd className="font-medium">{assistant.name}</dd></div>
          <div><dt className="text-muted-foreground">Versão</dt><dd><SyncBadge sync={assistant.sync} /></dd></div>
          <div><dt className="text-muted-foreground">Gasto desta sessão</dt><dd>{cost == null ? '—' : usd(cost)}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">Cada recomeço abre outra sessão nos Managed Agents. Alterações no assistente valem depois de publicadas.</p>
        <Badge tone="info" className="mt-2">Sem efeito nas conversas reais</Badge>
      </Card>
    </div>
  );
}
