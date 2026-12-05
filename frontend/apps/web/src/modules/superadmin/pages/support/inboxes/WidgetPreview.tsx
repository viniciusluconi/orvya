import { Icon } from '@orvya/ui';
import { REPLY_TIMES, type InboxSettings } from './types';

/**
 * Prévia do widget com os ajustes da tela (como o "Widget Builder" do Chatwoot): a janela aberta com as boas-vindas, o
 * tempo de resposta e a caixa de mensagem, e o botão flutuante no canto escolhido.
 */
export function WidgetPreview({ name, settings }: { name: string; settings: InboxSettings }) {
  const reply = REPLY_TIMES.find((r) => r.value === settings.replyTime)?.label;
  const right = settings.position === 'right';
  return (
    <div aria-label="Prévia do widget" className="relative h-[520px] w-full max-w-[380px] overflow-hidden rounded-xl bg-[repeating-linear-gradient(45deg,var(--sa-alpha-2)_0,var(--sa-alpha-2)_10px,transparent_10px,transparent_20px)] p-3 ring-1 ring-border">
      <div className="flex h-[440px] flex-col overflow-hidden rounded-xl bg-card shadow-lg ring-1 ring-border">
        <div className="px-5 pt-5 pb-6 text-white" style={{ backgroundColor: settings.color }}>
          <p className="m-0 text-xs opacity-80">{name}</p>
          <p className="m-0 mt-3 text-xl font-semibold">{settings.welcomeTitle || 'Olá!'}</p>
          <p className="m-0 mt-1 text-sm opacity-90">{settings.welcomeTagline}</p>
        </div>
        <div className="-mt-3 mx-3 rounded-lg bg-card p-3 shadow-sm ring-1 ring-border">
          <p className="m-0 flex items-center gap-1.5 text-sm font-medium"><span className="size-2 rounded-full bg-success" aria-hidden />Estamos online</p>
          <p className="m-0 mt-0.5 text-xs text-muted-foreground">{reply}</p>
        </div>
        <div className="flex-1 space-y-2 overflow-hidden p-3">
          {settings.greetingEnabled && settings.greetingMessage && (
            <div className="max-w-[80%] rounded-lg rounded-tl-sm bg-muted px-3 py-2 text-sm">{settings.greetingMessage}</div>
          )}
          {settings.preChat.enabled && <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">{settings.preChat.message || 'Formulário inicial'}</div>}
        </div>
        <div className="flex items-center gap-2 border-t border-border p-3">
          <span className="flex-1 truncate text-sm text-muted-foreground">Escreva sua mensagem…</span>
          {settings.attachments && <Icon name="paperclip" size="xs" className="text-muted-foreground" aria-hidden />}
          <span className="flex size-8 items-center justify-center rounded-full text-white" style={{ backgroundColor: settings.color }}><Icon name="paper-plane" size="xs" aria-hidden /></span>
        </div>
      </div>
      <div className={`absolute bottom-3 flex items-center ${right ? 'right-3' : 'left-3'}`}>
        {settings.launcher === 'expanded_bubble'
          ? <span className="inline-flex h-12 items-center gap-2 rounded-full px-4 text-sm font-medium text-white shadow-md" style={{ backgroundColor: settings.color }}><Icon name="comment-dot" size="sm" aria-hidden />{settings.launcherTitle}</span>
          : <span className="flex size-12 items-center justify-center rounded-full text-white shadow-md" style={{ backgroundColor: settings.color }}><Icon name="comment-dot" size="lg" aria-hidden /></span>}
      </div>
    </div>
  );
}
