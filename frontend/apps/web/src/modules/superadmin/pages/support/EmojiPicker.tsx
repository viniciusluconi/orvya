import { useEffect, useId, useRef, useState } from 'react';
import { Button, EmptyState, FloatingPanel, Icon, TabPanel, Segmented } from '@orvya/ui';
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

const tabs = [{ value: 'recent', label: <span title="Recentes"><Icon name="schedule" aria-hidden /><span className="sr-only">Recentes</span></span> },
  ...CATEGORIES.map((c) => ({ value: c.key, label: <span title={c.label}><span aria-hidden>{c.tab}</span><span className="sr-only">{c.label}</span></span> }))];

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
  const id = useId();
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
    <FloatingPanel className={cn('w-[min(22rem,calc(100vw-2rem))] overflow-hidden', className)}>
      <div ref={root} role="dialog" aria-label="Emojis">
        <Segmented ariaLabel="Categorias de emojis" idPrefix={id} options={tabs} value={active} onChange={setActive} />
        <TabPanel idPrefix={id} value={active}>
          <p className="m-0 px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">{shown.label}</p>
          <div className="grid h-60 grid-cols-8 content-start gap-0.5 overflow-y-auto px-2 pb-2">
            {shown.list.map((e) => (
              <Button key={e} variant="ghost" size="icon-sm" onClick={() => pick(e)} className="w-auto min-w-0 px-0 text-2xl leading-none">{e}</Button>
            ))}
            {!shown.list.length && <div className="col-span-8"><EmptyState compact hideIllustration title="Nenhum emoji recente" description="Os emojis que você usar aparecem aqui." /></div>}
          </div>
        </TabPanel>
      </div>
    </FloatingPanel>
  );
}
