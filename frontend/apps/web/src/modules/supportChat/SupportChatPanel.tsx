import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Button, Icon, IconButton, Logo, LogoSymbol, Spinner, masks } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { time } from '@/lib/format';
import { siteUrl } from '@/lib/siteLinks';
import {
  MAX_TEXT, MESSAGE_QUESTION, QUESTION_DELAY, SUPPORT_CHAT_PANEL_ID, SUPPORT_EMAIL, authorLabel, formatPhone, linkParts,
  greeting, phoneE164, phoneError, phoneQuestion, statusLine, type ChatMessage,
} from './chat';
import { MessengerIcon } from './MessengerIcon';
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

/** Telas do painel, como no Messenger: o Início e as Mensagens (com as abas embaixo) e a conversa. */
type View = 'home' | 'messages' | 'conversation';

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Sombra dos cartões, das respostas rápidas e do campo do Messenger (em cinza puro, como a paleta). Fica em
 * supportChat.css, fora das camadas do Tailwind: a regra global de foco do app (`:focus-within { box-shadow: none }`,
 * styles/global.css) apagava as sombras feitas com utilitários assim que o foco entrava no painel.
 */
const CARD_SHADOW = 'support-chat-raised';
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-outline)';

/**
 * Painel do chat de suporte no formato do Messenger do helpdesk do site do Astrea (mapeado em 26/11/2026), na paleta do
 * Orvya: 400 × 704 px, cantos de 24 px, crescendo do canto do botão. Abre no Início (o cabeçalho azul que se dissolve no
 * branco, a saudação e o cartão "Envie uma mensagem"), com as abas Início e Mensagens embaixo; a conversa (guiada, com o
 * telefone e a mensagem, ou com a equipe e o assistente virtual) ocupa o painel todo, com o voltar. Baixado no primeiro
 * clique no botão do canto e mantido depois de fechado, com o rascunho e a tela. Esc fecha; no celular ocupa a tela.
 */
export default function SupportChatPanel({ chat, open, onClose, name, phone }: SupportChatPanelProps) {
  const titleId = useId();
  const [view, setView] = useState<View>('home');
  // A conversa só é montada na primeira visita e continua montada depois (o rascunho e as etapas ficam).
  const [visited, setVisited] = useState(false);
  if (view === 'conversation' && !visited) setVisited(true);
  const closeRef = useRef<HTMLButtonElement>(null);
  const talking = open && view === 'conversation';
  // Sem campo para escrever (fora da conversa, carregando ou indisponível), o foco fica no fechar.
  useEffect(() => {
    if (open && !talking) closeRef.current?.focus();
  }, [open, talking, chat.phase]);

  return (
    <section
      id={SUPPORT_CHAT_PANEL_ID}
      role="dialog"
      aria-labelledby={titleId}
      aria-hidden={open ? undefined : true}
      inert={!open}
      data-slot="support-chat-panel"
      data-state={open ? 'open' : 'closed'}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onClose();
      }}
      className={cn(
        'support-chat-panel fixed right-5 bottom-[84px] z-45 flex h-[min(704px,calc(100dvh-104px))] min-h-20 w-[400px] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-[24px] bg-background text-foreground',
        // No celular, a tela toda (o botão do canto some enquanto o painel está aberto).
        'max-[520px]:inset-0 max-[520px]:h-auto max-[520px]:w-auto max-[520px]:max-w-none max-[520px]:rounded-none',
      )}
    >
      <h2 id={titleId} className="sr-only">Suporte Orvya</h2>
      {/* Fora da tela dela, a conversa fica montada e oculta; cada tela entra com o fade. */}
      {visited && <div hidden={view !== 'conversation'} className={cn('support-chat-screen min-h-0 flex-1 flex-col', view === 'conversation' ? 'flex' : 'hidden')}>
        <ConversationHeader chat={chat} closeRef={view === 'conversation' ? closeRef : undefined} onBack={() => setView('home')} onClose={onClose} />
        {chat.phase === 'loading' && <div className="flex min-h-0 flex-1 items-center justify-center"><Spinner /></div>}
        {(chat.phase === 'off' || chat.phase === 'failed') && (
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6"><Unavailable failed={chat.phase === 'failed'} hours={chat.status?.hours ?? ''} onRetry={() => void chat.retry()} /></div>
        )}
        {chat.phase === 'guided' && <Guided key={chat.round} chat={chat} open={talking} name={name} phone={phone} />}
        {chat.phase === 'talk' && <Talk chat={chat} open={talking} />}
      </div>}
      {view !== 'conversation' && (
        <>
          <div key={view} className="support-chat-screen flex min-h-0 flex-1 flex-col">
            {view === 'home'
              ? <Home chat={chat} name={name} closeRef={closeRef} onClose={onClose} onTalk={() => setView('conversation')} />
              : <Inbox chat={chat} closeRef={closeRef} onClose={onClose} onTalk={() => setView('conversation')} />}
          </div>
          <Tabs view={view} onChange={setView} />
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- telas

function CloseButton({ closeRef, onClose, light }: { closeRef?: RefObject<HTMLButtonElement | null>; onClose: () => void; light?: boolean }) {
  return (
    <button
      ref={closeRef}
      type="button"
      aria-label="Fechar o chat"
      title="Fechar o chat"
      onClick={onClose}
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-[10px] transition-colors duration-200 motion-reduce:transition-none',
        light ? 'text-(--identity-primary-foreground) hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white' : cn('text-foreground hover:bg-muted', FOCUS),
      )}
    >
      <MessengerIcon name="close" size={16} />
    </button>
  );
}

/** Avatar quadrado do suporte (o símbolo do Orvya no azul), como o do Messenger. */
function SupportAvatar({ size = 32 }: { size?: number }) {
  return (
    <span aria-hidden className="flex shrink-0 items-center justify-center rounded-[16.7%] bg-button-primary" style={{ width: size, height: size }}>
      <LogoSymbol size={Math.round(size * 0.6)} tone="white" />
    </span>
  );
}

/**
 * Início: o cabeçalho azul de 360 px que se dissolve no branco nos últimos 140, o logotipo, o fechar, a saudação em
 * duas linhas e o cartão da conversa (com a situação do atendimento) sobreposto ao fim do degradê.
 */
function Home({ chat, name, closeRef, onClose, onTalk }: { chat: SupportChat; name: string; closeRef: RefObject<HTMLButtonElement | null>; onClose: () => void; onTalk: () => void }) {
  const line = statusLine(chat.status);
  const unavailable = chat.phase === 'off' || chat.phase === 'failed';
  const last = chat.phase === 'talk' ? chat.messages.at(-1) : undefined;
  return (
    <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div aria-hidden className="absolute inset-x-0 top-0 h-[360px] bg-button-primary">
        <div className="absolute inset-x-0 bottom-0 h-[140px] bg-linear-to-b from-transparent to-background" />
      </div>
      <div className="relative px-5 pb-5">
        <div className="absolute top-8 right-5"><CloseButton closeRef={closeRef} onClose={onClose} light /></div>
        <div className="px-5 pt-8">
          <div className="flex h-10 items-center"><Logo width={82} tone="white" /></div>
          <p className="m-0 mt-[70px] text-[28px] leading-[34px] font-semibold text-(--identity-primary-foreground)">
            Olá{name ? `, ${name}` : ''}
            <br />
            Como podemos ajudar?
          </p>
        </div>
        <div className="mt-[25px]">
          {unavailable
            ? (
              <div data-slot="support-chat-card" className={cn('rounded-xl border border-border bg-card px-5 py-4', CARD_SHADOW)}>
                <p className="m-0 text-sm leading-5 font-semibold">Fale com a equipe</p>
                {line && <p data-slot="support-chat-status" className="m-0 text-sm leading-[21px] text-muted-foreground">{line.text}</p>}
                <div className="mt-4"><Unavailable failed={chat.phase === 'failed'} hours={chat.status?.hours ?? ''} onRetry={() => void chat.retry()} /></div>
              </div>
            )
            : (
              <button
                type="button"
                data-slot="support-chat-card"
                onClick={onTalk}
                className={cn('flex w-full items-center gap-3 rounded-xl border border-border bg-card px-5 py-4 text-left', CARD_SHADOW)}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm leading-5 font-semibold text-foreground">{last ? 'Continuar a conversa' : 'Envie uma mensagem'}</span>
                  {chat.phase === 'loading'
                    ? <span className="block text-sm leading-[21px] text-muted-foreground">Carregando…</span>
                    : last
                      ? <span className="line-clamp-2 block text-sm leading-[21px] text-muted-foreground">{last.text}</span>
                      : line && <span data-slot="support-chat-status" className="block text-sm leading-[21px] text-muted-foreground">{line.text}</span>}
                </span>
                <span aria-hidden className="shrink-0 text-primary-text"><MessengerIcon name="send" size={17} /></span>
              </button>
            )}
        </div>
      </div>
    </div>
  );
}

/** Mensagens: o título centralizado, a conversa (quando há atendimento) ou o vazio com o botão para escrever. */
function Inbox({ chat, closeRef, onClose, onTalk }: { chat: SupportChat; closeRef: RefObject<HTMLButtonElement | null>; onClose: () => void; onTalk: () => void }) {
  const last = chat.phase === 'talk' ? chat.messages.at(-1) : undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="relative flex h-[54px] shrink-0 items-center justify-center border-b border-border px-[13px]">
        <p className="m-0 text-lg leading-[18px] font-semibold">Mensagens</p>
        <div className="absolute top-2 right-[13px]"><CloseButton closeRef={closeRef} onClose={onClose} /></div>
      </header>
      {last
        ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <button type="button" onClick={onTalk} className={cn('flex w-full items-center gap-3 border-b border-border px-5 py-4 text-left transition-colors duration-200 hover:bg-muted/60 motion-reduce:transition-none', FOCUS)}>
              <SupportAvatar size={40} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm leading-5 text-foreground">{last.text}</span>
                <span className="block text-xs leading-5 text-muted-foreground">Suporte Orvya · <time dateTime={last.at}>{time(last.at)}</time></span>
              </span>
              <span aria-hidden className="shrink-0 text-muted-foreground"><MessengerIcon name="chevron-right" size={20} /></span>
            </button>
          </div>
        )
        : (
          <div className="flex min-h-0 flex-1 flex-col items-center px-5 pb-5">
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
              <span aria-hidden className="mb-2 text-foreground"><MessengerIcon name="messages-filled" size={32} /></span>
              <p className="m-0 text-lg leading-[18px] font-semibold">Nenhuma mensagem</p>
              <p className="m-0 text-sm leading-[19.6px] text-muted-foreground">As mensagens da equipe serão exibidas aqui</p>
            </div>
            <button
              type="button"
              onClick={onTalk}
              className={cn('inline-flex items-center gap-3 rounded-[10px] bg-button-primary px-4 py-2.5 text-sm leading-5 font-semibold text-(--identity-primary-foreground) transition-colors duration-200 hover:bg-button-primary-hover motion-reduce:transition-none', FOCUS)}
            >
              Envie uma mensagem
              <MessengerIcon name="send" size={17} />
            </button>
          </div>
        )}
    </div>
  );
}

/** Abas embaixo do Início e das Mensagens: ícone de 24 px e o nome, na cor da marca a atual. */
function Tabs({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  const tab = (id: View, label: string, icon: 'home' | 'messages') => {
    const current = view === id;
    return (
      <button
        type="button"
        aria-current={current ? 'page' : undefined}
        onClick={() => onChange(id)}
        className={cn(
          'flex flex-1 flex-col items-center justify-center gap-2 px-[3px] py-[18px] text-sm leading-5 transition-colors duration-200 motion-reduce:transition-none',
          current ? 'font-semibold text-primary-text' : 'text-muted-foreground hover:text-foreground',
          FOCUS, 'focus-visible:-outline-offset-2',
        )}
      >
        <MessengerIcon name={current ? `${icon}-filled` : icon} size={24} />
        {label}
      </button>
    );
  };
  return (
    <nav aria-label="Telas do chat" data-slot="support-chat-tabs" className="support-chat-tabs flex shrink-0 border-t border-border bg-background">
      {tab('home', 'Início', 'home')}
      {tab('messages', 'Mensagens', 'messages')}
    </nav>
  );
}

/** Cabeçalho da conversa: voltar, o avatar quadrado, "Suporte Orvya" com a situação do atendimento e o fechar. */
function ConversationHeader({ chat, closeRef, onBack, onClose }: { chat: SupportChat; closeRef?: RefObject<HTMLButtonElement | null>; onBack: () => void; onClose: () => void }) {
  const line = statusLine(chat.status);
  return (
    <header className="flex h-16 shrink-0 items-start bg-background">
      <nav aria-label="Conversa" className="flex w-full items-center gap-2 px-[13px] py-2">
        <button
          type="button"
          aria-label="Voltar ao início"
          title="Voltar ao início"
          onClick={onBack}
          className={cn('flex size-[38px] shrink-0 items-center justify-center rounded-[10px] text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground motion-reduce:transition-none', FOCUS)}
        >
          <MessengerIcon name="chevron-left" size={24} />
        </button>
        <SupportAvatar />
        <div className="min-w-0 flex-1 pl-1">
          <p className="m-0 truncate text-sm leading-[15.4px] font-semibold">Suporte Orvya</p>
          {line && <p data-slot="support-chat-status" className="m-0 truncate text-[12.68px] leading-[18.5px] text-muted-foreground">{line.text}</p>}
        </div>
        <CloseButton closeRef={closeRef} onClose={onClose} />
      </nav>
    </header>
  );
}

// ---------------------------------------------------------------- conversa guiada

/**
 * Sem atendimento aberto: uma pergunta por vez, com os pontinhos antes de cada uma. Primeiro a saudação, sem pedir nada,
 * depois o telefone (o já
 * conhecido vira uma resposta rápida), depois a mensagem; "Voltar" corrige o telefone. A mensagem começa o atendimento e
 * a conversa segue aqui mesmo.
 */
function Guided({ chat, open, name, phone }: { chat: SupportChat; open: boolean; name: string; phone: string | null }) {
  const hello = greeting(name);
  const question = phoneQuestion();
  const [step, setStep] = useState<'phone' | 'message'>('phone');
  const [answer, setAnswer] = useState<string | null>(null);
  // Mensagens do suporte já na tela (0 a 3: a saudação, a pergunta do telefone e a da mensagem): cada uma aparece
  // depois dos pontinhos.
  const [revealed, setRevealed] = useState(0);
  const [asking, setAsking] = useState(false);
  const [phoneText, setPhoneText] = useState('');
  const [phoneProblem, setPhoneProblem] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [textProblem, setTextProblem] = useState<string | null>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const need = step === 'phone' ? 2 : 3;
  const ready = revealed >= need;
  const sending = chat.pending !== null;

  useEffect(() => {
    if (!open || revealed >= need) return;
    setAsking(true);
    // Uma mensagem por vez: a saudação e, depois de novos pontinhos, a pergunta.
    const timer = window.setTimeout(() => {
      setRevealed((n) => n + 1);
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
    setRevealed(2);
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
      { key: 'greeting', from: 'support', text: hello },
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
        {revealed >= 1 && <Bubble from="support">{hello}</Bubble>}
        {revealed >= 2 && <Bubble from="support">{question}</Bubble>}
        {answer && <Bubble from="visitor">{formatPhone(answer)}</Bubble>}
        {answer && revealed >= 3 && <Bubble from="support">{MESSAGE_QUESTION}</Bubble>}
        {chat.pending !== null && <Bubble from="visitor" meta="Enviando…"><Linked text={chat.pending} /></Bubble>}
        {asking && <Typing />}
      </Log>
      <footer className="shrink-0 bg-background px-4 pt-2 pb-4">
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
      <footer className="shrink-0 bg-background px-4 pt-2 pb-4">
        {chat.closed && <p className="m-0 mb-2 text-center text-xs text-muted-foreground">Atendimento encerrado. Se precisar, é só escrever.</p>}
        <MessageForm inputRef={textRef} value={draft} problem={problem} busy={sending}
          onChange={(value) => { setDraft(value); setProblem(null); }} onSubmit={() => void submit()} />
      </footer>
    </>
  );
}

function Message({ message: m, previous }: { message: ChatMessage; previous?: ChatMessage }) {
  const label = authorLabel(m.author);
  // Como no Messenger, quem escreveu fica na linha de baixo do balão, junto com a hora ("Equipe Orvya • 10:05").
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
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-background px-4 pt-6 pb-4">
      <div role="log" aria-live="polite" aria-label="Mensagens da conversa" className="support-chat-log flex flex-col">{children}</div>
    </div>
  );
}

/**
 * Balão do Messenger: do suporte à esquerda (cinza, cantos de 20 px), da pessoa à direita (na cor da marca), e embaixo a
 * linha de quem escreveu e da hora. O espaço entre os balões (8 px no mesmo lado, 24 px na troca) fica em supportChat.css.
 */
function Bubble({ from, label, meta, children }: { from: 'support' | 'visitor'; label?: string | null; meta?: ReactNode; children: ReactNode }) {
  const mine = from === 'visitor';
  return (
    <div data-slot="support-chat-message" data-from={from} className={cn('flex flex-col', mine ? 'items-end' : 'items-start')}>
      <div className={cn(
        'max-w-[85%] rounded-[20px] px-4 py-3 text-sm leading-[19.6px] whitespace-pre-wrap [overflow-wrap:anywhere] [&_a]:underline [&_a]:underline-offset-2',
        mine ? 'bg-button-primary text-(--identity-primary-foreground) [&_a]:text-(--identity-primary-foreground)' : 'bg-muted text-foreground [&_a]:text-primary-text',
      )}>
        {children}
      </div>
      {(label || meta) && (
        <span className="mt-2 px-0.5 text-xs leading-3 text-muted-foreground">
          {label && <span>{label}</span>}
          {label && meta && ' • '}
          {meta}
        </span>
      )}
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
    <div data-slot="support-chat-typing" data-from="support" className="flex items-start">
      <div className="flex items-center gap-1 rounded-[20px] bg-muted px-4 py-[18px]">
        <span aria-hidden className="support-chat-dot" />
        <span aria-hidden className="support-chat-dot" />
        <span aria-hidden className="support-chat-dot" />
        <span className="sr-only">Digitando</span>
      </div>
    </div>
  );
}

/** Campo de escrever: a caixa branca com a sombra dos cartões do Messenger e o enviar redondo dentro dela. */
const PILL = `support-chat-composer flex items-end gap-2 rounded-[20px] border bg-card py-1.5 pr-1.5 pl-4 ${CARD_SHADOW}`;
/** Campo sem moldura própria: a caixa (PILL) é a moldura, sem a borda nem o anel de foco globais (supportChat.css). */
const FIELD = 'support-chat-field min-h-9 min-w-0 flex-1 appearance-none rounded-none border-0 bg-transparent p-0 py-2 text-sm leading-5 text-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed';
const ERROR = 'm-0 px-3 text-xs text-destructive';

function SendButton({ label, disabled }: { label: string; disabled?: boolean }) {
  return <IconButton type="submit" label={label} variant="default" className="size-9 shrink-0 rounded-full" disabled={disabled}><MessengerIcon name="send" size={17} /></IconButton>;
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
    <form noValidate className="flex flex-col gap-2.5" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
      {known && (
        <div className="flex justify-end">
          <button
            type="button"
            data-slot="support-chat-quick-reply"
            disabled={disabled}
            onClick={() => onChoose(known)}
            className={cn('rounded-[40px] border border-border bg-card px-3.5 py-2.5 text-sm leading-[18px] text-primary-text tabular-nums transition-colors duration-[250ms] ease-in-out hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none', CARD_SHADOW, FOCUS)}
          >
            {formatPhone(known)}
          </button>
        </div>
      )}
      <div className={cn(PILL, problem ? 'border-destructive' : 'border-border')}>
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
      <div className={cn(PILL, problem ? 'border-destructive' : 'border-border')}>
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

/** Chat desligado (ou a situação que não veio): o e-mail do suporte e a central de ajuda, no cartão do Início. */
function Unavailable({ failed, hours, onRetry }: { failed: boolean; hours: string; onRetry: () => void }) {
  const link = 'inline-flex items-center gap-1.5 text-sm text-primary-text underline-offset-2 hover:underline';
  return (
    <div className="flex flex-col items-start gap-3 text-left">
      <p className="m-0 text-sm">
        {failed ? 'Não foi possível abrir o chat agora.' : 'O chat está indisponível agora.'} Fale com a equipe pelo e-mail ou consulte a central de ajuda.
      </p>
      <ul className="m-0 flex list-none flex-col items-start gap-2 p-0">
        <li><a href={`mailto:${SUPPORT_EMAIL}`} className={link}><Icon name="envelope" size="sm" />{SUPPORT_EMAIL}</a></li>
        <li><a href={siteUrl('/ajuda')} target="_blank" rel="noopener noreferrer" className={link}><Icon name="book-open" size="sm" />Central de ajuda</a></li>
      </ul>
      {hours && <p className="m-0 text-xs text-muted-foreground">Atendimento em {hours}.</p>}
      {failed && <Button variant="outline" size="sm" onClick={onRetry}>Tentar de novo</Button>}
    </div>
  );
}
