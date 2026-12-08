// Partes da marca do Amicus (grade 556 × 556): o símbolo do Orvya aberto no canto, a faísca e os olhos.
const AMICUS_RING = 'M327 34L194 34A160 160 0 0 0 34 194L34 362A160 160 0 0 0 194 522L362 522A160 160 0 0 0 522 362L522 229A20 20 0 0 0 482 229L482 362A120 120 0 0 1 362 482L194 482A120 120 0 0 1 74 362L74 194A120 120 0 0 1 194 74L327 74A20 20 0 0 0 327 34Z';
const AMICUS_SPARK = 'M452 30C465 66 486 87 522 100C486 113 465 134 452 170C439 134 418 113 382 100C418 87 439 66 452 30Z';
const AMICUS_EYE_LEFT = 'M175 197A22 22 0 0 1 197 219V271A22 22 0 0 1 153 271V219A22 22 0 0 1 175 197Z';
const AMICUS_EYE_RIGHT = 'M247 197A22 22 0 0 1 269 219V271A22 22 0 0 1 225 271V219A22 22 0 0 1 247 197Z';

/** Marca do Amicus, a IA do Orvya: o símbolo do Orvya com os olhos e a faísca (assets/brand/orvya-ia), com traço fino na grade 556 × 556 do Captain. Na cor do Amicus (`captain-mark`, styles/captain.css); `className` troca a cor. */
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
