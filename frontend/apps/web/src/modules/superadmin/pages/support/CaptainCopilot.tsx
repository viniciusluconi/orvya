import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Dropdown, Icon, IconButton, Modal, Textarea, useToast } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { CaptainMark } from '@/widget/icons';
import { captainPath } from '../../paths';

/** Operações de reescrita do Copilot do Captain (as do Chatwoot). */
const REWRITE: { key: string; label: string }[] = [
  { key: 'fix_spelling_grammar', label: 'Corrigir ortografia e gramática' },
  { key: 'improve', label: 'Melhorar a escrita' },
  { key: 'professional', label: 'Tom profissional' },
  { key: 'friendly', label: 'Tom amigável' },
  { key: 'casual', label: 'Tom casual' },
  { key: 'straightforward', label: 'Tom direto' },
  { key: 'confident', label: 'Tom confiante' },
];

const BASE = '/superadmin/captain/copilot';

/**
 * Captain na caixa de mensagem do Atendimento: sem texto, "Sugerir resposta" (a partir da conversa e da base de
 * conhecimento); com texto, as reescritas do Copilot. O resultado entra na caixa, para a equipe revisar antes de enviar.
 */
export function CaptainComposerMenu({ conversationId, text, onText }: { conversationId: string; text: string; onText: (text: string) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<{ text: string }>) => {
    setBusy(true);
    try {
      const r = await fn();
      if (r.text.trim()) onText(r.text.trim());
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const hasText = text.trim() !== '';
  return (
    <Dropdown
      items={[
        { icon: <Icon name="sparkles" aria-hidden />, label: 'Sugerir resposta', onClick: () => void run(() => api.post(`${BASE}/conversations/${conversationId}/suggest`, {})) },
        ...(hasText ? REWRITE.map((o) => ({ label: o.label, onClick: () => void run(() => api.post<{ text: string }>(`${BASE}/rewrite`, { operation: o.key, content: text, conversationId })) })) : []),
      ]}
      trigger={({ onClick, ...props }) => (
        <IconButton label="Captain" loading={busy} onClick={onClick} {...props}>
          {busy ? null : <CaptainMark size={18} />}
        </IconButton>
      )}
    />
  );
}

type Turn = { question: string; answer: string };

/**
 * Painel do Captain na conversa (Copilot do Chatwoot): resumo, sugestão de resposta (vai para a caixa de mensagem),
 * perguntas sobre a conversa e FAQs aprendidos dela (entram como pendentes no assistente da caixa).
 */
export function CaptainConversationButton({ conversationId, canReply, onSuggestion }: { conversationId: string; canReply: boolean; onSuggestion: (text: string) => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [faqs, setFaqs] = useState<{ id: string; question: string }[] | null>(null);
  const [busy, setBusy] = useState<'summary' | 'suggest' | 'ask' | 'faqs' | null>(null);
  useEffect(() => {
    setSummary(null);
    setTurns([]);
    setFaqs(null);
    setQuestion('');
  }, [conversationId]);

  const call = async <T,>(key: NonNullable<typeof busy>, fn: () => Promise<T>, done: (r: T) => void) => {
    setBusy(key);
    try {
      done(await fn());
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const ask = () => {
    const q = question.trim();
    if (!q) return;
    void call('ask', () => api.post<{ text: string }>(`${BASE}/conversations/${conversationId}/ask`, { question: q }), (r) => {
      setTurns((t) => [...t, { question: q, answer: r.text }]);
      setQuestion('');
    });
  };

  return (
    <>
      <IconButton label="Captain" onClick={() => setOpen(true)}><CaptainMark size={18} /></IconButton>
      <Modal open={open} onClose={() => setOpen(false)} placement="drawer" size="medium" title={<span className="flex items-center gap-2"><CaptainMark size={18} /> <span className="captain-text">Captain</span></span>}>
        <div className="flex flex-col gap-5">
          <section>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="m-0 text-sm font-semibold">Resumo da conversa</h3>
              <Button size="sm" variant="outline" className="captain-link" loading={busy === 'summary'} onClick={() => void call('summary', () => api.post<{ text: string }>(`${BASE}/conversations/${conversationId}/summary`, {}), (r) => setSummary(r.text))}>
                {summary ? 'Resumir de novo' : 'Resumir'}
              </Button>
            </div>
            {summary ? <p className="m-0 whitespace-pre-wrap text-sm">{summary}</p> : <p className="m-0 text-sm text-muted-foreground">O que a pessoa pediu, o que já foi feito e o que falta.</p>}
          </section>

          {canReply && (
            <section>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="m-0 text-sm font-semibold">Sugerir resposta</h3>
                  <p className="m-0 text-xs text-muted-foreground">Com a conversa e a base de conhecimento; vai para a caixa de mensagem para você revisar.</p>
                </div>
                <Button size="sm" variant="outline" className="captain-link" loading={busy === 'suggest'} onClick={() => void call('suggest', () => api.post<{ text: string }>(`${BASE}/conversations/${conversationId}/suggest`, {}), (r) => { onSuggestion(r.text); setOpen(false); })}>
                  Sugerir
                </Button>
              </div>
            </section>
          )}

          <section>
            <h3 className="m-0 mb-2 text-sm font-semibold">Perguntar ao Captain</h3>
            {turns.length > 0 && (
              <ul className="m-0 mb-3 flex list-none flex-col gap-3 p-0">
                {turns.map((t, i) => (
                  <li key={i} className="text-sm">
                    <p className="m-0 font-medium">{t.question}</p>
                    <p className="m-0 mt-1 whitespace-pre-wrap text-muted-foreground">{t.answer}</p>
                  </li>
                ))}
              </ul>
            )}
            <Textarea aria-label="Pergunta ao Captain" rows={2} value={question} placeholder="Ex.: qual o plano do escritório e o que ele já tentou?" onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }} />
            <div className="mt-2 flex justify-end">
              <Button size="sm" className="captain-button" loading={busy === 'ask'} disabled={!question.trim()} onClick={ask}>Perguntar</Button>
            </div>
          </section>

          {canReply && (
            <section>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="m-0 text-sm font-semibold">FAQs desta conversa</h3>
                  <p className="m-0 text-xs text-muted-foreground">Perguntas respondidas aqui, sem dados pessoais, entram como pendentes no assistente da caixa.</p>
                </div>
                <Button size="sm" variant="outline" className="captain-link" loading={busy === 'faqs'} onClick={() => void call('faqs', () => api.post<{ faqs: { id: string; question: string }[] }>(`${BASE}/conversations/${conversationId}/faqs`, {}), (r) => setFaqs(r.faqs))}>
                  Gerar FAQs
                </Button>
              </div>
              {faqs && (faqs.length ? (
                <>
                  <ul className="m-0 mt-2 list-disc pl-5 text-sm">{faqs.map((f) => <li key={f.id}>{f.question}</li>)}</ul>
                  <Link className="mt-2 inline-block text-sm" to={captainPath('faqs')}>Revisar os FAQs pendentes</Link>
                </>
              ) : <p className="m-0 mt-2 text-sm text-muted-foreground">Nada reaproveitável nesta conversa.</p>)}
            </section>
          )}
        </div>
      </Modal>
    </>
  );
}
