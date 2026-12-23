import { colors } from '@/theme';

const HEX = /^#[\da-f]{6}$/i;
/** Contraste mínimo de texto comum nas regras de acessibilidade. */
const READABLE = 4.5;

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contraste entre duas cores `#rrggbb`, de 1 (iguais) a 21 (preto no branco). */
export function contrast(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

/** Cores escolhidas no aviso; ilegíveis ou fora do formato, valem as de informação do app. */
export function noticeColors({ textColor, backgroundColor }: { textColor: string; backgroundColor: string }) {
  const valid = HEX.test(textColor) && HEX.test(backgroundColor);
  return valid && contrast(textColor, backgroundColor) >= READABLE
    ? { text: textColor, background: backgroundColor }
    : { text: colors.text, background: colors.primary100 };
}
