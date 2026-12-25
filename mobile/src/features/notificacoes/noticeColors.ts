import { colors, type Color } from '@/theme';
import { contrast, READABLE } from '@/theme/legible';

const HEX = /^#[\da-f]{6}$/i;

/** Cores escolhidas no aviso, iguais nos dois temas; ilegíveis ou fora do formato, valem as de informação do app. */
export function noticeColors({
  textColor,
  backgroundColor,
}: {
  textColor: string;
  backgroundColor: string;
}): {
  text: Color;
  background: Color;
} {
  const valid = HEX.test(textColor) && HEX.test(backgroundColor);
  return valid && contrast(textColor, backgroundColor) >= READABLE
    ? { text: textColor, background: backgroundColor }
    : { text: colors.text, background: colors.primary100 };
}
