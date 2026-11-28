/**
 * Símbolo do chat do app (28/11/2026, desenho pedido pelo dono): balão redondo com a ponta embaixo à esquerda e um sorriso
 * vazado. O balão usa currentColor (branco no botão azul) e o sorriso, a cor do fundo do botão (`--button-primary`).
 */
export function ChatBubbleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <path fill="currentColor" d="M7.34 18.37A9 9 0 1 0 4.04 14.08Q4.9 18 3.6 20.4Q6 20.4 7.34 18.37Z" />
      <path d="M8 13.2Q12.5 17.4 17 13.2" fill="none" stroke="var(--button-primary)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
