import type { TextStyle } from 'react-native';
import { Text } from '@/components/Text';
import { colors, fonts } from '@/theme';
import { openAnswerLink } from './links';
import { parseInline, type Inline } from './markdown';

/** Medidas e cor que os trechos herdam do bloco em que estão. */
export interface Base {
  fontSize: number;
  lineHeight: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  /** Cor do negrito: nos cartões de registro, o principal de cada linha sai em azul. */
  accent?: string;
}

interface Run extends Base {
  text: string;
  strike?: boolean;
  code?: boolean;
  href?: string;
}

function runsOf(nodes: Inline[], base: Omit<Run, 'text'>): Run[] {
  return nodes.flatMap((node): Run[] => {
    switch (node.t) {
      case 'text':
        return [{ ...base, text: node.v }];
      case 'br':
        return [{ ...base, text: '\n' }];
      case 'code':
        return [{ ...base, text: node.v, code: true }];
      case 'link':
        return runsOf(node.c, { ...base, href: node.href });
      case 'strong':
        return runsOf(node.c, { ...base, bold: true, color: base.accent ?? base.color });
      case 'em':
        return runsOf(node.c, { ...base, italic: true });
      case 'del':
        return runsOf(node.c, { ...base, strike: true });
      case 'danger':
        return runsOf(node.c, { ...base, bold: true, color: colors.danger });
      case 'success':
        return runsOf(node.c, { ...base, bold: true, color: colors.success });
    }
  });
}

function styleOf(run: Run): TextStyle {
  // Não há arquivo de negrito em itálico: nos dois juntos, o negrito diz mais.
  const italic = run.italic && !run.bold;
  const lines = [run.href && 'underline', run.strike && 'line-through'].filter(Boolean).join(' ');
  return {
    fontFamily: run.bold ? fonts.semibold : italic ? fonts.italic : run.href ? fonts.medium : fonts.regular,
    fontStyle: italic ? 'italic' : 'normal',
    fontSize: run.fontSize,
    lineHeight: run.lineHeight,
    color: run.href ? colors.primary : (run.color ?? colors.text),
    ...(run.code && { backgroundColor: colors.neutral }),
    ...(lines && { textDecorationLine: lines as TextStyle['textDecorationLine'] }),
  };
}

/**
 * Trechos formatados, para dentro de um `Text`. Um `Text` do kit não herda nada do que está em volta: cada trecho leva o
 * estilo completo.
 */
export function Inlines({ nodes, base }: { nodes: Inline[] | string; base: Base }) {
  return runsOf(typeof nodes === 'string' ? parseInline(nodes) : nodes, base).map((run, index) => {
    const { href } = run;
    return (
      <Text
        key={index}
        style={styleOf(run)}
        {...(href && { accessibilityRole: 'link' as const, onPress: () => openAnswerLink(href) })}
      >
        {run.text}
      </Text>
    );
  });
}
