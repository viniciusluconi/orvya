import { Text as NativeText, type TextProps as NativeTextProps } from 'react-native';
import { colors, typography, type TypographyVariant } from '@/theme';

const TONES = {
  default: colors.text,
  muted: colors.muted,
  subtle: colors.subtle,
  primary: colors.primary,
  inverse: colors.inverse,
  success: colors.successText,
  warning: colors.warningText,
  danger: colors.danger,
} as const;

export type TextTone = keyof typeof TONES;

export interface TextProps extends NativeTextProps {
  variant?: TypographyVariant;
  tone?: TextTone;
  align?: 'left' | 'center' | 'right';
}

/** Texto do app, na Inter e na escala do web. Cresce com o tamanho de letra do iPhone, até 1,4×, sem quebrar as telas. */
export function Text({ variant = 'body', tone = 'default', align, style, ...props }: TextProps) {
  return (
    <NativeText
      maxFontSizeMultiplier={1.4}
      {...props}
      style={[
        typography[variant],
        { color: TONES[tone], fontVariant: ['tabular-nums'] },
        align && { textAlign: align },
        style,
      ]}
    />
  );
}
