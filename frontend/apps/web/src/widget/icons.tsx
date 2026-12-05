// Ícones do widget (SVG inline: a página do widget não carrega o catálogo de ícones do app).
const PATHS = {
  close: 'M18.3 5.7a1 1 0 0 0-1.4 0L12 10.6 7.1 5.7a1 1 0 0 0-1.4 1.4l4.9 4.9-4.9 4.9a1 1 0 1 0 1.4 1.4l4.9-4.9 4.9 4.9a1 1 0 0 0 1.4-1.4L13.4 12l4.9-4.9a1 1 0 0 0 0-1.4Z',
  more: 'M6 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z',
  send: 'M3.4 20.4 21.85 12.5a.55.55 0 0 0 0-1L3.4 3.6a.5.5 0 0 0-.7.6L5 11l9 1-9 1-2.3 6.8a.5.5 0 0 0 .7.6Z',
  smile: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 18.2a8.2 8.2 0 1 1 0-16.4 8.2 8.2 0 0 1 0 16.4ZM8.6 10.9a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Zm6.8 0a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Zm-7.3 2.6a.9.9 0 0 0-.8 1.3A6.1 6.1 0 0 0 12 18a6.1 6.1 0 0 0 4.7-3.2.9.9 0 0 0-.8-1.3H8.1Z',
  clip: 'M16.5 6.5v10.25a4.5 4.5 0 0 1-9 0V5.5a3 3 0 0 1 6 0v10.25a1.5 1.5 0 0 1-3 0V6.5H9v9.25a3 3 0 0 0 6 0V5.5a4.5 4.5 0 0 0-9 0v11.25a6 6 0 0 0 12 0V6.5h-1.5Z',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm0 2.5L17.5 8H14V4.5ZM8 13h8v1.5H8V13Zm0 3h8v1.5H8V16Z',
} as const;

export function WIcon({ name, size = 18 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden className="inline-block shrink-0 align-[-2px]">
      <path d={PATHS[name]} />
    </svg>
  );
}

// Partes da marca do Amicus (grade 556 × 556): o símbolo do Orvya aberto no canto, a faísca e os olhos.
const AMICUS_RING = 'M327 34L194 34A160 160 0 0 0 34 194L34 362A160 160 0 0 0 194 522L362 522A160 160 0 0 0 522 362L522 229A20 20 0 0 0 482 229L482 362A120 120 0 0 1 362 482L194 482A120 120 0 0 1 74 362L74 194A120 120 0 0 1 194 74L327 74A20 20 0 0 0 327 34Z';
const AMICUS_SPARK = 'M452 30C465 66 486 87 522 100C486 113 465 134 452 170C439 134 418 113 382 100C418 87 439 66 452 30Z';
const AMICUS_EYE_LEFT = 'M175 197A22 22 0 0 1 197 219V271A22 22 0 0 1 153 271V219A22 22 0 0 1 175 197Z';
const AMICUS_EYE_RIGHT = 'M247 197A22 22 0 0 1 269 219V271A22 22 0 0 1 225 271V219A22 22 0 0 1 247 197Z';

/** Marca do Amicus, a IA do Orvya: o símbolo do Orvya com os olhos e a faísca (assets/brand/orvya-ia), com traço fino na grade 556 × 556 do Captain. */
/** Na cor do Amicus (`captain-mark`, styles/captain.css); `className` troca a cor (ex.: no widget, a cor do tema da caixa). */
export function CaptainMark({ size = 14, className = 'captain-mark' }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 556 556" width={size} height={size} fill="currentColor" aria-hidden className={`inline-block shrink-0 align-[-2px] ${className}`}>
      <path d={AMICUS_RING + AMICUS_SPARK + AMICUS_EYE_LEFT + AMICUS_EYE_RIGHT} />
    </svg>
  );
}

/**
 * Marca do Amicus animada, sem fundo (a saudação do chat): os olhos olham para a faísca, a faísca brilha e gira um
 * quarto de volta (a estrela de quatro pontas volta igual, então o ciclo emenda), os olhos voltam e piscam. Ciclo de 6 s
 * em styles/captain.css (.amicus-anim); parado para quem prefere menos movimento.
 * `mode="working"`: enquanto o Amicus escreve a resposta, os olhos leem de um lado para o outro e a faísca pulsa e gira
 * sem parar, num ritmo mais rápido (.amicus-anim--working).
 * `mode="yawn"`: um bocejo de uma vez só (2,8 s): os olhos se fecham, a boca abre e fecha, e a faísca murcha um pouco
 * (.amicus-anim--yawn); quem usa o componente volta para "idle" depois.
 */
export function AmicusAnimated({ size = 48, className = 'captain-mark', mode = 'idle' }: { size?: number; className?: string; mode?: 'idle' | 'working' | 'yawn' }) {
  const modeClass = mode === 'working' ? 'amicus-anim--working' : mode === 'yawn' ? 'amicus-anim--yawn' : '';
  return (
    <svg viewBox="0 0 556 556" width={size} height={size} fill="currentColor" aria-hidden className={`amicus-anim ${modeClass} inline-block shrink-0 ${className}`}>
      <path d={AMICUS_RING} />
      <path className="amicus-anim-spark" d={AMICUS_SPARK} />
      <g className="amicus-anim-look">
        <path className="amicus-anim-blink" d={AMICUS_EYE_LEFT + AMICUS_EYE_RIGHT} />
      </g>
      {/* Boca do bocejo: escondida, só aparece no modo "yawn". */}
      <ellipse className="amicus-anim-mouth" cx="211" cy="372" rx="30" ry="40" />
    </svg>
  );
}
