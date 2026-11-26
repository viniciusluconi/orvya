/**
 * Ícones do chat de suporte no estilo dos do Messenger do helpdesk do Astrea (26/11/2026): desenhos próprios do Orvya,
 * com as mesmas formas e proporções (o balão com a ponta embaixo à direita do botão do canto, a seta e o X de traço
 * grosso e cantos redondos, o enviar cheio, a casa e o balão com linhas das abas, cheios na aba atual), sem a marca do
 * Intercom (o sorriso). Em `currentColor`, para seguir a paleta. Os mesmos desenhos estão no chat do site.
 */
export type MessengerIconName = 'launcher' | 'chevron-down' | 'chevron-left' | 'chevron-right' | 'close' | 'send' | 'home' | 'home-filled' | 'messages' | 'messages-filled';

interface Drawing { box: string; fill?: string; stroke?: string; strokeWidth?: number; evenOdd?: boolean }

// Balão das abas (24 × 24): o contorno arredondado com a ponta embaixo à direita e as duas linhas de texto.
const BUBBLE = 'M6 3.5h12A3 3 0 0 1 21 6.5v8a3 3 0 0 1-3 3h-.5v3.2a.6.6 0 0 1-1 .45L12.8 17.5H6a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3Z';
const LINES = 'M7.75 8.25h8.5a1 1 0 0 1 0 2h-8.5a1 1 0 0 1 0-2ZM7.75 11.75h5a1 1 0 0 1 0 2h-5a1 1 0 0 1 0-2Z';
// Casa das abas (24 × 24): telhado em ponta, corpo com cantos redondos e a porta.
const HOUSE = 'M11.1 3.2a1.5 1.5 0 0 1 1.8 0l7.5 5.6c.38.28.6.73.6 1.2V18.5a3 3 0 0 1-3 3h-12a3 3 0 0 1-3-3V10c0-.47.22-.92.6-1.2Z';
const DOOR = 'M10.5 15.5h3a1 1 0 0 1 1 1V21.5h-5v-5a1 1 0 0 1 1-1Z';

export const MESSENGER_ICONS: Record<MessengerIconName, Drawing> = {
  // Botão do canto (28 × 32): balão cheio com a ponta embaixo à direita e três pontinhos vazados.
  launcher: {
    box: '0 0 28 32',
    fill: 'M5 0h18a5 5 0 0 1 5 5v26.2a.8.8 0 0 1-1.37.56L21.9 27H5a5 5 0 0 1-5-5V5a5 5 0 0 1 5-5Zm3.5 11.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm5.5 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm5.5 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
    evenOdd: true,
  },
  'chevron-down': { box: '0 0 24 24', stroke: 'M6.5 9.5 12 15l5.5-5.5', strokeWidth: 2.5 },
  'chevron-left': { box: '0 0 24 24', stroke: 'M14.5 6.5 9 12l5.5 5.5', strokeWidth: 2 },
  'chevron-right': { box: '0 0 24 24', stroke: 'M9.5 6.5 15 12l-5.5 5.5', strokeWidth: 2 },
  close: { box: '0 0 16 16', stroke: 'M3.5 3.5l9 9M12.5 3.5l-9 9', strokeWidth: 2.25 },
  // Enviar (17 × 16): a seta cheia com o recorte no meio do lado de trás.
  send: { box: '0 0 17 16', fill: 'M2.2 1.1 15.9 7.1a1 1 0 0 1 0 1.8L2.2 14.9A1 1 0 0 1 .8 13.98V10.1L8.6 8 .8 5.9V2.02A1 1 0 0 1 2.2 1.1Z' },
  home: { box: '0 0 24 24', stroke: `${HOUSE}${DOOR}`, strokeWidth: 2 },
  'home-filled': { box: '0 0 24 24', fill: `${HOUSE}${DOOR}`, evenOdd: true },
  messages: { box: '0 0 24 24', stroke: BUBBLE, strokeWidth: 2, fill: LINES },
  'messages-filled': { box: '0 0 24 24', fill: `${BUBBLE}${LINES}`, evenOdd: true },
};

/** Um ícone do chat, decorativo (o nome vem do botão), no tamanho pedido em px (padrão: o da grade). */
export function MessengerIcon({ name, size, className }: { name: MessengerIconName; size?: number; className?: string }) {
  const d = MESSENGER_ICONS[name];
  const [, , w, h] = d.box.split(' ').map(Number);
  const scale = size ? size / Math.max(w, h) : 1;
  return (
    <svg
      viewBox={d.box}
      width={Math.round(w * scale * 10) / 10}
      height={Math.round(h * scale * 10) / 10}
      aria-hidden="true"
      focusable="false"
      data-messenger-icon={name}
      className={className}
      style={{ display: 'block', flexShrink: 0 }}
    >
      {d.stroke && <path d={d.stroke} fill="none" stroke="currentColor" strokeWidth={d.strokeWidth} strokeLinecap="round" strokeLinejoin="round" />}
      {d.fill && <path d={d.fill} fill="currentColor" fillRule={d.evenOdd ? 'evenodd' : undefined} />}
    </svg>
  );
}
