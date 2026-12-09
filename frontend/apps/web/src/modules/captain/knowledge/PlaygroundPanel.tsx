import { useState } from 'react';
import { Badge, Banner, Button, Card, EmptyState, Textarea, useToast } from '@orvya/ui';
import { errorMessage } from '@/lib/api';
import { knowledgeApi, type PendingCall, type RunResult } from './api';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  tools?: string[];
}

/** As ações que esperam confirmação, com o que cada uma vai fazer e com que dados. */
function Approval({
  pending,
  busy,
  onDecide,
}: {
  pending: PendingCall[];
  busy: boolean;
  onDecide: (decisions: { callId: string; approved: boolean }[]) => void;
}) {
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const decided = pending.every((c) => chosen[c.callId] !== undefined);

  return (
    <Card title="O Captain quer fazer uma alteração">
      <div className="flex flex-col gap-4">
        <p className="m-0 text-sm text-muted-foreground">
          Nada foi alterado ainda. Confira cada ação e decida: o Captain só continua depois.
        </p>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {pending.map((call) => (
            <li key={call.callId} className="flex flex-col gap-2 rounded-lg border border-border p-3">
              <span className="flex items-center gap-2 font-medium">
                {call.title}
                <Badge tone="warning">Altera dados</Badge>
              </span>
              <p className="m-0 text-sm">{call.summary}</p>
              {Object.keys(call.arguments).length > 0 && (
                <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  {Object.entries(call.arguments).map(([k, v]) => (
                    <div key={k} className="col-span-2 grid grid-cols-subgrid">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd className="m-0 [overflow-wrap:anywhere]">
                        {typeof v === 'string' ? v : JSON.stringify(v)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant={chosen[call.callId] === true ? 'default' : 'outline'}
                  onClick={() => setChosen((c) => ({ ...c, [call.callId]: true }))}
                >
                  Pode fazer
                </Button>
                <Button
                  size="sm"
                  variant={chosen[call.callId] === false ? 'destructive' : 'outline'}
                  onClick={() => setChosen((c) => ({ ...c, [call.callId]: false }))}
                >
                  Não fazer
                </Button>
              </div>
            </li>
          ))}
        </ul>
        <Button
          className="self-start"
          loading={busy}
          disabled={!decided}
          onClick={() =>
            onDecide(pending.map((c) => ({ callId: c.callId, approved: chosen[c.callId] === true })))
          }
        >
          Confirmar e continuar
        </Button>
      </div>
    </Card>
  );
}

/**
 * Playground: experimentar o assistente antes de a equipe usar. É o mesmo caminho do Captain de verdade, com a base
 * de conhecimento, os cenários e as ferramentas — inclusive a pausa para confirmar o que altera dados.
 */
export default function PlaygroundPanel({ assistantId }: { assistantId: string }) {
  const toast = useToast();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<RunResult | null>(null);

  const land = (r: RunResult) => {
    setRun(r.status === 'AWAITING_APPROVAL' ? r : null);
    if (r.text.trim() !== '') {
      setTurns((t) => [...t, { role: 'assistant', content: r.text, tools: r.tools }]);
    } else if (r.status !== 'AWAITING_APPROVAL') {
      setTurns((t) => [...t, { role: 'assistant', content: 'Sem resposta.', tools: r.tools }]);
    }
  };

  const ask = async () => {
    const text = message.trim();
    if (text === '') return;
    const history = turns.map((t) => ({ role: t.role, content: t.content }));
    setTurns((t) => [...t, { role: 'user', content: text }]);
    setMessage('');
    setBusy(true);
    try {
      land(await knowledgeApi.play({ message: text, assistantId, history }));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const decide = async (decisions: { callId: string; approved: boolean }[]) => {
    if (!run) return;
    setBusy(true);
    try {
      land(await knowledgeApi.resumeRun(run.runId, decisions));
    } catch (e) {
      toast.error(errorMessage(e));
      setRun(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <Banner tone="info">
        O que você perguntar aqui conta no uso do mês do escritório, como qualquer pergunta ao Captain.
      </Banner>

      <Card
        title="Conversa de teste"
        action={
          turns.length > 0 && (
            <Button
              variant="outline"
              onClick={() => {
                setTurns([]);
                setRun(null);
              }}
            >
              Começar de novo
            </Button>
          )
        }
      >
        <div className="flex flex-col gap-4">
          {turns.length === 0 ? (
            <EmptyState
              compact
              illustration="comments"
              title="Pergunte algo ao assistente"
              description="A resposta vem com a base de conhecimento, os cenários e as ferramentas que este assistente tem."
            />
          ) : (
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {turns.map((t, i) => (
                <li
                  key={i}
                  className={
                    t.role === 'user'
                      ? 'self-end rounded-lg bg-muted px-3 py-2 text-sm'
                      : 'rounded-lg border border-border px-3 py-2 text-sm'
                  }
                >
                  <p className="m-0 whitespace-pre-wrap">{t.content}</p>
                  {t.tools && t.tools.length > 0 && (
                    <p className="m-0 mt-1 text-xs text-muted-foreground">Consultou: {t.tools.join(', ')}</p>
                  )}
                </li>
              ))}
            </ul>
          )}

          {run?.pending.length ? (
            <Approval pending={run.pending} busy={busy} onDecide={(d) => void decide(d)} />
          ) : (
            <div className="flex flex-col gap-2">
              <Textarea
                aria-label="Pergunta de teste"
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void ask();
                }}
                placeholder="Quais prazos vencem esta semana?"
              />
              <Button
                className="self-start"
                loading={busy}
                disabled={message.trim() === ''}
                onClick={() => void ask()}
              >
                Perguntar
              </Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
