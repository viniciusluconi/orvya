import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Button, Icon, IconButton, Spinner, masks } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { time } from '@/lib/format';
import { siteUrl } from '@/lib/siteLinks';
import {
  MAX_TEXT, MESSAGE_QUESTION, QUESTION_DELAY, SUPPORT_CHAT_PANEL_ID, SUPPORT_EMAIL, authorLabel, formatPhone, linkParts,
  phoneE164, phoneError, phoneQuestion, statusLine, type ChatMessage,
} from './chat';
import type { SupportChat } from './useSupportChat';
import './supportChat.css';

export interface SupportChatPanelProps {
  chat: SupportChat;
  open: boolean;
  onClose: () => void;
  /** Apelido ou primeiro nome, para a saudação. */
  name: string;
  /** Telefone já conhecido (E.164, só dígitos), oferecido como resposta rápida. */
  phone: string | null;
}

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Painel do chat de suporte (baixado no primeiro clique no botão do canto e mantido depois de fechado, com o rascunho):
 * o cabeçalho com a situação do atendimento, a conversa guiada (uma pergunta por vez: o telefone e a mensagem) e a
 * conversa com a equipe e o assistente virtual. Esc fecha; no celular ocupa a tela.
 */
export default function SupportChatPanel({ chat, open, onClose, name, phone }: SupportChatPanelProps) {
  const titleId = useId();
  const line = statusLine(chat.status);
  const closeRef = useRef<HTMLButtonElement>(null);
  // Sem campo para escrever (carregando ou indisponível), o foco fica no fechar.
  useEffect(() => {
    if (open && (chat.phase === 'loading' || chat.phase === 'off' || chat.phase === 'failed')) closeRef.current?.focus();
  }, [open, chat.phase]);

  return (
    <section
      id={SUPPORT_CHAT_PANEL_ID}
      role="dialog"
      aria-labelledby={titleId}
      data-slot="support-chat-panel"
      hidden={!open}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
      className={cn(
        'fixed right-5 bottom-[5.5rem] z-45 flex h-[min(640px,calc(100vh-120px))] w-[380px] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-2xl border border-border bg-background text-foreground shadow-(--shadow-floating)',
        // No celular, a tela toda (o botão do canto some enquanto o painel está aberto).
        'max-[520px]:inset-0 max-[520px]:h-auto max-[520px]:w-auto max-[520px]:max-w-none max-[520px]:rounded-none max-[520px]:border-0',
        'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-200',
        !open && 'hidden',
      )}
    >
      <header className="flex shrink-0 items-center gap-3 bg-linear-to-br from-(--identity-navy) to-(--identity-deep) px-4 py-3.5 text-(--identity-primary-foreground)">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white/15">
          <Icon name="user-headset" filled size="lg" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="m-0 text-base leading-6 font-medium">Suporte Orvya</h2>
          {line && (
            <p data-slot="support-chat-status" className="m-0 flex min-w-0 items-center gap-1.5 text-xs leading-4 text-(--identity-on-navy-muted)">
              <span aria-hidden className={cn('size-2 shrink-0 rounded-full', line.online ? 'bg-(--identity-green-400)' : 'bg-(--identity-neutral-400)')} />
              <span className="truncate">{line.text}</span>
            </p>
          )}
        </div>
        <button
          ref={closeRef}
          type="button"
          aria-label="Fechar o chat"
          title="Fechar o chat"
          onClick={onClose}
          className="flex size-9 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-reduce:transition-none"
        >
          <Icon name="times" size="md" />
        </button>
      </header>

      {chat.phase === 'loading' && <div className="flex min-h-0 flex-1 items-center justify-center"><Spinner /></div>}
      {(chat.phase === 'off' || chat.phase === 'failed') && <Unavailable failed={chat.phase === 'failed'} hours={chat.status?.hours ?? ''} onRetry={() => void chat.retry()} />}
      {chat.phase === 'guided' && <Guided key={chat.round} chat={chat} open={open} name={name} phone={phone} />}
      {chat.phase === 'talk' && <Talk chat={chat} open={open} />}
    </section>
  );
}

// ---------------------------------------------------------------- conversa guiada

/**
 * Sem atendimento aberto: uma pergunta por vez, com os pontinhos antes de cada uma. Primeiro o telefone (o já
 * conhecido vira uma resposta rápida), depois a mensagem; "Voltar" corrige o telefone. A mensagem começa o atendimento e
 * a conversa segue aqui mesmo.
 */
function Guided({ chat, open, name, phone }: { chat: SupportChat; open: boolean; name: string; phone: string | null }) {
  const question = phoneQuestion(name);
  const [step, setStep] = useState<'phone' | 'message'>('phone');
  const [answer, setAnswer] = useState<string | null>(null);
  // Perguntas já na tela (0, 1 ou 2): a seguinte aparece depois dos pontinhos.
  const [revealed, setRevealed] = useState(0);
  const [asking, setAsking] = useState(false);
  const [phoneText, setPhoneText] = useState('');
  const [phoneProblem, setPhoneProblem] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [textProblem, setTextProblem] = useState<string | null>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const need = step === 'phone' ? 1 : 2;
  const ready = revealed >= need;
  const sending = chat.pending !== null;

  useEffect(() => {
    if (!open || revealed >= need) return;
    setAsking(true);
    const timer = window.setTimeout(() => {
      setRevealed(need);
      setAsking(false);
    }, reducedMotion() ? 0 : QUESTION_DELAY);
    return () => window.clearTimeout(timer);
  }, [open, need, revealed]);

  // O foco vai para o campo da etapa atual assim que a pergunta aparece.
  useEffect(() => {
    if (open && ready) (step === 'phone' ? phoneRef : textRef).current?.focus();
  }, [open, ready, step]);

  const choose = (e164: string) => {
    setAnswer(e164);
    setPhoneProblem(null);
    setStep('message');
  };
  const submitPhone = () => {
    const problem = phoneError(phoneText);
    const e164 = phoneE164(phoneText);
    if (problem || !e164) {
      setPhoneProblem(problem);
      phoneRef.current?.focus();
      return;
    }
    choose(e164);
  };
  const back = () => {
    setAnswer(null);
    setTextProblem(null);
    setStep('phone');
    setRevealed(1);
  };
  const submitText = async () => {
    if (!answer || sending) return;
    const problem = chat.check(text);
    if (problem) {
      setTextProblem(problem);
      textRef.current?.focus();
      return;
    }
    const value = text;
    setText('');
    setTextProblem(null);
    const result = await chat.start(`+${answer}`, value, [
      { key: 'q-phone', from: 'support', text: question },
      { key: 'a-phone', from: 'visitor', text: formatPhone(answer) },
      { key: 'q-message', from: 'support', text: MESSAGE_QUESTION },
    ]);
    // Sem problema, a conversa já seguiu (este passo sai da tela).
    if (!result) return;
    setText(value);
    if (result.field === 'phone') {
      setPhoneText(formatPhone(answer));
      setPhoneProblem(result.message);
      back();
    } else {
      setTextProblem(result.message);
      textRef.current?.focus();
    }
  };

  return (
    <>
      <Log watch={`${revealed}-${step}-${answer}-${asking}-${chat.pending}-${open}`}>
        {revealed >= 1 && <Bubble from="support">{question}</Bubble>}
        {answer && <Bubble from="visitor">{formatPhone(answer)}</Bubble>}
        {answer && revealed >= 2 && <Bubble from="support">{MESSAGE_QUESTION}</Bubble>}
        {chat.pending !== null && <Bubble from="visitor" meta="Enviando…"><Linked text={chat.pending} /></Bubble>}
        {asking && <Typing />}
      </Log>
      <footer className="shrink-0 border-t border-border bg-background px-3 pt-2.5 pb-3">
        {step === 'phone'
          ? <PhoneForm inputRef={phoneRef} value={phoneText} known={phone} problem={phoneProblem} disabled={!ready}
              onChange={(value) => { setPhoneText(value); setPhoneProblem(null); }} onChoose={choose} onSubmit={submitPhone} />
          : <MessageForm inputRef={textRef} value={text} problem={textProblem} disabled={!ready} busy={sending} onBack={back}
              onChange={(value) => { setText(value); setTextProblem(null); }} onSubmit={() => void submitText()} />}
      </footer>
    </>
  );
}

// ---------------------------------------------------------------- conversa

/** Atendimento aberto: as mensagens, o envio otimista ("Enviando…") e o erro no próprio campo, mantendo o texto. */
function Talk({ chat, open }: { chat: SupportChat; open: boolean }) {
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const sending = chat.pending !== null;
  useEffect(() => { if (open) textRef.current?.focus(); }, [open]);

  const submit = async () => {
    if (sending) return;
    const issue = chat.check(draft);
    if (issue) {
      setProblem(issue);
      textRef.current?.focus();
      return;
    }
    const value = draft;
    setDraft('');
    setProblem(null);
    const error = await chat.send(value);
    if (error) {
      setDraft(value);
      setProblem(error);
      textRef.current?.focus();
    }
  };

  const last = chat.messages.at(-1);
  return (
    <>
      <Log watch={`${chat.messages.length}-${last?.id}-${chat.pending}-${chat.typing}-${chat.received}-${open}`}>
        {chat.intro?.map((bubble) => <Bubble key={bubble.key} from={bubble.from}>{bubble.text}</Bubble>)}
        {chat.messages.map((message, i) => <Message key={message.id} message={message} previous={chat.messages[i - 1]} />)}
        {chat.received && <Bubble from="support">{chat.received}</Bubble>}
        {chat.pending !== null && <Bubble from="visitor" meta="Enviando…"><Linked text={chat.pending} /></Bubble>}
        {chat.typing && <Typing />}
      </Log>
      <footer className="shrink-0 border-t border-border bg-background px-3 pt-2.5 pb-3">
        {chat.closed && <p className="m-0 mb-2 text-center text-xs text-muted-foreground">Atendimento encerrado. Se precisar, é só escrever.</p>}
        <MessageForm inputRef={textRef} value={draft} problem={problem} busy={sending}
          onChange={(value) => { setDraft(value); setProblem(null); }} onSubmit={() => void submit()} />
      </footer>
    </>
  );
}

function Message({ message: m, previous }: { message: ChatMessage; previous?: ChatMessage }) {
  const label = authorLabel(m.author);
  return (
    <Bubble from={m.author === 'VISITOR' ? 'visitor' : 'support'} label={label && previous?.author !== m.author ? label : null} meta={<time dateTime={m.at}>{time(m.at)}</time>}>
      <Linked text={m.text} />
    </Bubble>
  );
}

// ---------------------------------------------------------------- peças

/** Lista da conversa: acompanha o fim a cada mensagem nova, aos pontinhos e ao abrir o painel. */
function Log({ watch, children }: { watch: string; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [watch]);
  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-muted/40 px-4 py-4">
      <div role="log" aria-live="polite" aria-label="Mensagens da conversa" className="flex flex-col">{children}</div>
    </div>
  );
}

/** Balão: do suporte à esquerda (claro, com borda), da pessoa à direita (na cor da marca), com o rótulo e a hora. */
function Bubble({ from, label, meta, children }: { from: 'support' | 'visitor'; label?: string | null; meta?: ReactNode; children: ReactNode }) {
  const mine = from === 'visitor';
  return (
    <div data-slot="support-chat-message" data-from={from} className={cn('flex flex-col first:mt-0', mine ? 'items-end' : 'items-start', label ? 'mt-3' : 'mt-1.5')}>
      {label && <span className="mb-1 px-1 text-xs leading-4 text-muted-foreground">{label}</span>}
      <div className={cn(
        'max-w-[85%] rounded-2xl px-3.5 py-2 text-sm leading-5 whitespace-pre-wrap [overflow-wrap:anywhere] [&_a]:underline [&_a]:underline-offset-2',
        mine ? 'rounded-br-[4px] bg-button-primary text-(--identity-primary-foreground) [&_a]:text-(--identity-primary-foreground)' : 'rounded-bl-[4px] border border-border bg-card text-foreground [&_a]:text-primary-text',
      )}>
        {children}
      </div>
      {meta && <span className="mt-0.5 px-1 text-[11px] leading-4 text-muted-foreground">{meta}</span>}
    </div>
  );
}

/** Texto da mensagem com os links http e https clicáveis; nunca HTML do servidor. */
function Linked({ text }: { text: string }) {
  return <>{linkParts(text).map((part, i) => part.href
    ? <a key={i} href={part.href} target="_blank" rel="noopener noreferrer nofollow">{part.text}</a>
    : <Fragment key={i}>{part.text}</Fragment>)}</>;
}

/** "Digitando": só os três pontinhos em onda; o texto fica para o leitor de tela. */
function Typing() {
  return (
    <div data-slot="support-chat-typing" className="mt-1.5 flex items-start first:mt-0">
      <div className="flex items-center gap-1 rounded-2xl rounded-bl-[4px] border border-border bg-card px-3.5 py-3">
        <span aria-hidden className="support-chat-dot" />
        <span aria-hidden className="support-chat-dot" />
        <span aria-hidden className="support-chat-dot" />
        <span className="sr-only">Digitando</span>
      </div>
    </div>
  );
}

const PILL = 'flex items-end gap-1 rounded-[22px] border bg-card py-1 pr-1 pl-3 focus-within:ring-2 focus-within:ring-ring/30';
const FIELD = 'min-h-9.5 min-w-0 flex-1 border-0 bg-transparent py-2 text-sm leading-5 text-foreground outline-none! placeholder:text-muted-foreground disabled:cursor-not-allowed';
const ERROR = 'm-0 px-3 text-xs text-destructive';

function SendButton({ label, disabled }: { label: string; disabled?: boolean }) {
  return <IconButton type="submit" label={label} variant="default" className="shrink-0 rounded-full" disabled={disabled}><Icon name="paper-plane" /></IconButton>;
}

function PhoneForm({ inputRef, value, known, problem, disabled, onChange, onChoose, onSubmit }: {
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  known: string | null;
  problem: string | null;
  disabled?: boolean;
  onChange: (value: string) => void;
  onChoose: (e164: string) => void;
  onSubmit: () => void;
}) {
  const errorId = useId();
  return (
    <form noValidate className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
      {known && (
        <div className="flex justify-end">
          <button
            type="button"
            data-slot="support-chat-quick-reply"
            disabled={disabled}
            onClick={() => onChoose(known)}
            className="rounded-full border border-primary-soft-border bg-primary-soft px-3.5 py-1.5 text-sm text-primary-soft-foreground tabular-nums transition-colors hover:bg-primary-soft-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-outline) disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
          >
            {formatPhone(known)}
          </button>
        </div>
      )}
      <div className={cn(PILL, problem ? 'border-destructive' : 'border-input')}>
        <input
          ref={inputRef}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          maxLength={30}
          aria-label="Telefone"
          placeholder={known ? 'Ou digite outro telefone' : '(00) 00000-0000'}
          value={value}
          disabled={disabled}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? errorId : undefined}
          onChange={(event) => onChange(masks.phoneWithDdi(event.target.value))}
          className={FIELD}
        />
        <SendButton label="Enviar telefone" disabled={disabled} />
      </div>
      {problem && <p id={errorId} role="alert" className={ERROR}>{problem}</p>}
    </form>
  );
}

function MessageForm({ inputRef, value, problem, disabled, busy, onBack, onChange, onSubmit }: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  problem: string | null;
  disabled?: boolean;
  /** Enviando: o campo continua editável, o botão espera. */
  busy?: boolean;
  onBack?: () => void;
  onChange: (value: string) => void;
  onSubmit: () => void;
}) {
  const errorId = useId();
  // Cresce com o texto até 128 px (com o painel oculto não há medida: fica com a altura de uma linha).
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight) el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [inputRef, value]);
  return (
    <form noValidate className="flex flex-col gap-1.5" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
      {onBack && <div><Button variant="ghost" size="xs" disabled={busy} onClick={onBack}>Voltar</Button></div>}
      <div className={cn(PILL, problem ? 'border-destructive' : 'border-input')}>
        <textarea
          ref={inputRef}
          rows={1}
          maxLength={MAX_TEXT}
          aria-label="Mensagem"
          placeholder="Escreva sua mensagem"
          value={value}
          disabled={disabled}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? errorId : undefined}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            // Enter envia; Shift + Enter quebra a linha.
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            onSubmit();
          }}
          className={cn(FIELD, 'max-h-32 resize-none overflow-y-auto')}
        />
        <SendButton label="Enviar mensagem" disabled={disabled || busy} />
      </div>
      {problem && <p id={errorId} role="alert" className={ERROR}>{problem}</p>}
    </form>
  );
}

// ---------------------------------------------------------------- indisponível

/** Chat desligado (ou a situação que não veio): o e-mail do suporte e a central de ajuda. */
function Unavailable({ failed, hours, onRetry }: { failed: boolean; hours: string; onRetry: () => void }) {
  const link = 'inline-flex items-center gap-1.5 text-sm text-primary-text underline-offset-2 hover:underline';
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-6 py-8 text-center">
      <p className="m-0 text-sm">
        {failed ? 'Não foi possível abrir o chat agora.' : 'O chat está indisponível agora.'} Fale com a equipe pelo e-mail ou consulte a central de ajuda.
      </p>
      <ul className="m-0 flex list-none flex-col items-center gap-2 p-0">
        <li><a href={`mailto:${SUPPORT_EMAIL}`} className={link}><Icon name="envelope" size="sm" />{SUPPORT_EMAIL}</a></li>
        <li><a href={siteUrl('/ajuda')} target="_blank" rel="noopener noreferrer" className={link}><Icon name="book-open" size="sm" />Central de ajuda</a></li>
      </ul>
      {hours && <p className="m-0 text-xs text-muted-foreground">Atendimento em {hours}.</p>}
      {failed && <Button variant="outline" size="sm" onClick={onRetry}>Tentar de novo</Button>}
    </div>
  );
}
