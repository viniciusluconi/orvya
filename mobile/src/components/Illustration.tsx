import { View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { illustrationColors, useScheme } from '@/theme';
import { ILLUSTRATIONS, type IllustrationName } from './illustrations.generated';

export type { IllustrationName };

const SIZES = {
  full: { width: 180, height: 120 },
  compact: { width: 120, height: 80 },
} as const;

export interface IllustrationProps {
  name: IllustrationName;
  /** `full` (180×120) nas telas; `compact` (120×80) dentro de cartões e folhas. */
  size?: keyof typeof SIZES;
}

/** Cena dos estados vazios e dos avisos, igual à do web. Decorativa: o texto ao lado já diz tudo a quem usa o VoiceOver. */
export function Illustration({ name, size = 'full' }: IllustrationProps) {
  const palette: Record<string, string> = illustrationColors[useScheme()];
  const xml = ILLUSTRATIONS[name].replace(/\$([\w-]+)/g, (_, role: string) => palette[role]);
  return (
    <View style={SIZES[size]} aria-hidden pointerEvents="none">
      <SvgXml xml={xml} {...SIZES[size]} />
    </View>
  );
}
