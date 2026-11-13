import { useEffect, useRef, useState } from 'react';
import { Icon } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

// Emojis da caixa de mensagem, como no WhatsApp: abas por categoria e os usados por último, guardados só neste
// navegador. Os emojis são texto: chegam como a pessoa vê no celular, desenhados pela fonte de emojis do sistema.

const CATEGORIES = [
  { key: 'smileys', label: 'Smileys e pessoas', tab: '😀', emojis: '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😙 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 💀 💩 🤡 👻 👽 🤖 👋 🤚 🖐️ ✋ 🖖 👌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💪 👀 🧠 👶 🧒 👦 👧 🧑 👨 👩 🧓 👴 👵 🙋 🙆 🙅 🤷 🤦 💁 🙇 🧑‍💻 🧑‍💼 🧑‍⚖️' },
  { key: 'nature', label: 'Animais e natureza', tab: '🐻', emojis: '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🐤 🦆 🦅 🦉 🐺 🐴 🦄 🐝 🐛 🦋 🐌 🐞 🐢 🐍 🐙 🐠 🐬 🐳 🦈 🌵 🎄 🌲 🌳 🌴 🌱 🌿 🍀 🍁 🍂 🌷 🌹 🌺 🌸 🌼 🌻 🌞 🌝 🌚 🌙 ⭐ ⚡ ☀️ ⛅ ☁️ 🌧️ ⛈️ 🌈 ❄️ ☃️ 💧 🌊' },
  { key: 'food', label: 'Comidas e bebidas', tab: '🍔', emojis: '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🥑 🥦 🥕 🌽 🌶️ 🥔 🍞 🥐 🧀 🥚 🍳 🥞 🥓 🍗 🍖 🌭 🍔 🍟 🍕 🥪 🌮 🌯 🥗 🍝 🍜 🍣 🍱 🍤 🍙 🍚 🍦 🍩 🍪 🎂 🍰 🧁 🍫 🍬 🍭 🍯 ☕ 🍵 🧉 🥤 🍺 🍻 🥂 🍷 🍸 🍹' },
  { key: 'activities', label: 'Atividades', tab: '⚽', emojis: '⚽ 🏀 🏈 ⚾ 🎾 🏐 🏉 🎱 🏓 🏸 🥅 🏒 ⛳ 🏹 🎣 🥊 🥋 ⛸️ 🎿 🏂 🏋️ 🤸 🚴 🏊 🏄 🏆 🥇 🥈 🥉 🏅 🎖️ 🎗️ 🎫 🎟️ 🎭 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🎷 🎺 🎸 🎻 🎲 🎯 🎳 🎮 🧩 🎉 🎊 🎈 🎁' },
  { key: 'travel', label: 'Viagens e lugares', tab: '🚗', emojis: '🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚐 🚚 🚛 🚜 🛵 🏍️ 🚲 🛴 🚨 🚦 🚧 ⛽ 🚏 🗺️ 🗽 🏰 🏟️ 🎡 🎢 ⛲ 🏖️ 🏝️ 🏔️ ⛰️ 🌋 🏠 🏡 🏢 🏬 🏦 🏥 🏫 🏛️ ⛪ ✈️ 🛫 🛬 🚀 🚁 ⛵ 🚤 🚢 ⚓ 🌍 🌎 🌏 🧭' },
  { key: 'objects', label: 'Objetos', tab: '💡', emojis: '⌚ 📱 💻 ⌨️ 🖥️ 🖨️ 🖱️ 💾 💿 📷 📸 📹 🎥 📞 ☎️ 📺 📻 ⏰ ⏳ ⌛ 🔋 🔌 💡 🔦 💸 💵 💰 💳 💎 ⚖️ 🔧 🔨 🛠️ ⚙️ 🔩 🧰 💊 💉 🔑 🗝️ 🔒 🔓 🔐 📦 📫 📬 📮 ✉️ 📧 📨 📩 📤 📥 📝 ✏️ 🖊️ 🖋️ ✒️ 📎 🖇️ 📏 📐 ✂️ 📁 📂 🗂️ 📅 📆 🗓️ 📇 📈 📉 📊 📋 📄 📃 📑 🔖 🏷️ 📚 📖 📰 🔍 🔎 🧾 💼 🛒 🛎️' },
  { key: 'symbols', label: 'Símbolos', tab: '❤️', emojis: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💯 💢 💥 💫 💦 💨 💬 💭 💤 ✨ 🌟 🔥 ✅ ☑️ ✔️ ❌ ❎ ➕ ➖ ❗ ❓ ⚠️ 🚫 ⛔ 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🔺 🔻 ▶️ ⏸️ ⏹️ 🔁 🔄 🆗 🆕 🆓 🔝 🔜 ℹ️ 📌 📍 🏁 🚩' },
].map((c) => ({ ...c, list: c.emojis.split(' ') }));

const STORE = 'orvya.support.emojis';

function readRecent(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    return Array.isArray(value) ? value.filter((e): e is string => typeof e === 'string').slice(0, 32) : [];
  } catch {
    return [];
  }
}

export function EmojiPicker({ onPick, onClose, className }: { onPick: (emoji: string) => void; onClose: () => void; className?: string }) {
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [active, setActive] = useState(() => (recent.length ? 'recent' : 'smileys'));
  const root = useRef<HTMLDivElement>(null);
  const shown = active === 'recent' ? { label: 'Recentes', list: recent } : (CATEGORIES.find((c) => c.key === active) ?? CATEGORIES[0]);

  // Fecha ao clicar fora (o botão que abre fica de fora: ele mesmo alterna) e com Esc.
  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!root.current?.contains(target) && !target.closest('[data-emoji-toggle]')) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  const pick = (emoji: string) => {
    const next = [emoji, ...recent.filter((e) => e !== emoji)].slice(0, 32);
    setRecent(next);
    try {
      localStorage.setItem(STORE, JSON.stringify(next));
    } catch {
      // sem armazenamento (janela anônima): os recentes valem só até fechar a página
    }
    onPick(emoji);
  };

  return (
    <div ref={root} role="dialog" aria-label="Emojis" className={cn('w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-lg', className)}>
      <div className="flex border-b border-border px-1" role="tablist" aria-label="Categorias de emojis">
        <button type="button" role="tab" aria-selected={active === 'recent'} aria-label="Recentes" title="Recentes" onClick={() => setActive('recent')}
          className={cn('flex h-10 flex-1 items-center justify-center border-b-2', active === 'recent' ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground')}>
          <Icon name="schedule" size="md" aria-hidden />
        </button>
        {CATEGORIES.map((c) => (
          <button key={c.key} type="button" role="tab" aria-selected={active === c.key} aria-label={c.label} title={c.label} onClick={() => setActive(c.key)}
            className={cn('flex h-10 flex-1 items-center justify-center border-b-2 text-lg leading-none', active === c.key ? 'border-primary' : 'border-transparent opacity-60 hover:opacity-100')}>
            {c.tab}
          </button>
        ))}
      </div>
      <p className="m-0 px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">{shown.label}</p>
      <div className="grid h-60 grid-cols-8 content-start gap-0.5 overflow-y-auto px-2 pb-2">
        {shown.list.map((e) => (
          <button key={e} type="button" aria-label={e} onClick={() => pick(e)} className="flex h-9 w-full items-center justify-center rounded-sm text-2xl leading-none hover:bg-muted">{e}</button>
        ))}
        {!shown.list.length && <p className="col-span-8 m-0 py-8 text-center text-sm text-muted-foreground">Os emojis que você usar aparecem aqui.</p>}
      </div>
    </div>
  );
}
