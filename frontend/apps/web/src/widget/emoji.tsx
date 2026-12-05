import { useEffect, useRef, useState } from 'react';
import { WIcon } from './icons';

// Emojis do chat do site (05/12/2026): uma grade curta dos mais usados na caixa de mensagem e as reações rápidas das
// mensagens. São texto: aparecem com a fonte de emojis do sistema de quem lê.

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

const EMOJIS = ('😀 😃 😄 😁 😆 😅 😂 🙂 😉 😊 😇 🥰 😍 😘 😋 😜 🤗 🤔 😐 🙄 😬 😌 😔 😴 😷 🤒 😎 🤓 😕 😟 😮 😳 🥺 😢 😭 😱 😤 😡 '
  + '👋 👌 ✌️ 🤞 👍 👎 👏 🙌 🤝 🙏 💪 👀 ❤️ 💙 💚 💛 💔 💯 ✨ 🔥 ✅ ❌ ⚠️ ❓ 🎉 🎂 🎁 ☕ 📄 📎 📅 ⏰ 💰 ⚖️').split(' ');

function Panel({ label, items, onPick, onClose, className }: { label: string; items: string[]; onPick: (e: string) => void; onClose: () => void; className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [onClose]);
  return (
    <div ref={ref} role="dialog" aria-label={label} className={`absolute z-20 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md ${className}`}>
      <div className="flex flex-wrap">
        {items.map((e) => (
          <button key={e} type="button" aria-label={e} onClick={() => onPick(e)} className="flex size-8 items-center justify-center rounded-md text-lg leading-none hover:bg-accent focus-visible:bg-accent focus-visible:outline-none">{e}</button>
        ))}
      </div>
    </div>
  );
}

/** Botão de emojis da caixa de mensagem: insere o emoji onde está o cursor. */
export function EmojiButton({ onPick, disabled }: { onPick: (emoji: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative shrink-0">
      <button type="button" aria-label="Emojis" aria-expanded={open} disabled={disabled} onClick={() => setOpen((v) => !v)} className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted disabled:opacity-50"><WIcon name="smile" /></button>
      {open && <Panel label="Emojis" items={EMOJIS} className="bottom-10 right-0 w-[17rem]" onClose={() => setOpen(false)} onPick={(e) => { onPick(e); setOpen(false); }} />}
    </div>
  );
}

/** Reações de uma mensagem: os emojis dados (o do visitante destacado) e o botão para reagir. */
export function Reactions({ reactions, mine, onReact }: { reactions: { visitor?: string; team?: string } | null; mine: boolean; onReact: (emoji: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const given = [reactions?.visitor && { e: reactions.visitor, own: true }, reactions?.team && { e: reactions.team, own: false }].filter(Boolean) as { e: string; own: boolean }[];
  return (
    <div className={`relative -mt-1.5 flex items-center gap-1 ${mine ? 'flex-row-reverse' : ''}`}>
      {given.map((r) => (
        <button key={`${r.own}`} type="button" disabled={!r.own} onClick={() => onReact(null)} aria-label={r.own ? `Sua reação ${r.e}; tirar` : `Reação da equipe ${r.e}`}
          className={`flex h-6 items-center rounded-full border bg-card px-1.5 text-sm leading-none shadow-sm ${r.own ? 'border-ring/60' : 'border-border'}`}>{r.e}</button>
      ))}
      <button type="button" aria-label="Reagir" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className="flex size-6 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:bg-muted focus-visible:opacity-100 group-hover/msg:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"><WIcon name="smile" size={15} /></button>
      {open && <Panel label="Reagir" items={QUICK_REACTIONS} className={`top-7 ${mine ? 'right-0' : 'left-0'}`} onClose={() => setOpen(false)} onPick={(e) => { onReact(e); setOpen(false); }} />}
    </div>
  );
}
