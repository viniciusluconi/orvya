import { View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { colors, illustrationColors, useScheme, useShade } from '@/theme';
import { useBackdrop } from './Surface';

const LINE = 'fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"';
const DOT = 'fill="none" stroke-width="14" stroke-linecap="round"';

/**
 * Desenhos de linha das telas de acesso, em 240×240, nas cores da marca. `$ink`, `$primary` e `$accent` são os traços;
 * `$page`, a cor do fundo, cobre o que passa por trás.
 */
const SCENES = {
  matters: `
    <path d="M24 74V56a14 14 0 0 1 14-14h44l20 24h100a14 14 0 0 1 14 14v18" ${LINE} stroke="$ink"/>
    <path d="M24 74v112a14 14 0 0 0 14 14h78M24 98h192" ${LINE} stroke="$primary"/>
    <path d="M52 128h52M52 154h34" ${LINE} stroke="$accent"/>
    <circle cx="168" cy="160" r="52" fill="$page"/>
    <path d="M168 212a52 52 0 0 1 0-104" ${LINE} stroke="$ink"/>
    <path d="M168 108a52 52 0 0 1 0 104M146 161l16 16 30-32" ${LINE} stroke="$primary"/>`,
  publications: `
    <path d="M62 60H54a14 14 0 0 0-14 14v124a14 14 0 0 0 14 14h104a14 14 0 0 0 14-14v-6" ${LINE} stroke="$accent"/>
    <path d="M62 44a14 14 0 0 1 14-14h76l44 44v104a14 14 0 0 1-14 14H76a14 14 0 0 1-14-14Z" ${LINE} stroke="$ink"/>
    <path d="M152 30v30a14 14 0 0 0 14 14h30Z" fill="$primary" stroke="$ink" stroke-width="5" stroke-linejoin="round"/>
    <path d="M88 66h34" ${LINE} stroke="$ink"/>
    <rect x="82" y="92" width="94" height="32" rx="8" ${LINE} stroke="$primary"/>
    <path d="M98 108h50" ${LINE} stroke="$primary"/>
    <path d="M88 146h82M88 168h50" ${LINE} stroke="$accent"/>`,
  calendar: `
    <path d="M28 88v98a14 14 0 0 0 14 14h70M70 34v30M146 34v30" ${LINE} stroke="$primary"/>
    <path d="M28 88V64a14 14 0 0 1 14-14h132a14 14 0 0 1 14 14v24Z" ${LINE} stroke="$ink"/>
    <rect x="50" y="110" width="26" height="26" rx="6" fill="$primary"/>
    <rect x="94" y="110" width="26" height="26" rx="6" ${LINE} stroke="$accent"/>
    <rect x="50" y="152" width="26" height="26" rx="6" ${LINE} stroke="$accent"/>
    <circle cx="168" cy="160" r="48" fill="$page"/>
    <path d="M216 160a48 48 0 1 1-48-48" ${LINE} stroke="$primary"/>
    <path d="M168 112a48 48 0 0 1 48 48M168 132v28l20 14" ${LINE} stroke="$ink"/>`,
  assistant: `
    <path d="M22 158v-16a32 32 0 0 1 32-32h56a32 32 0 0 1 32 32v32a32 32 0 0 1-32 32H82" ${LINE} stroke="$primary"/>
    <path d="M22 158v16a32 32 0 0 0 32 32h28M66 146v24M98 146v24" ${LINE} stroke="$ink"/>
    <path d="M104 62V48a20 20 0 0 1 20-20h38" ${LINE} stroke="$ink"/>
    <path d="M162 28h36a20 20 0 0 1 20 20v26a20 20 0 0 1-20 20h-14l-24 22V94h-36a20 20 0 0 1-20-20V62" ${LINE} stroke="$primary"/>
    <path d="M130 52h62M130 72h38" ${LINE} stroke="$accent"/>`,
  email: `
    <rect x="30" y="56" width="180" height="128" rx="20" ${LINE} stroke="$ink"/>
    <path d="M36 70l70 58a22 22 0 0 0 28 0l70-58" ${LINE} stroke="$primary"/>`,
  code: `
    <rect x="22" y="78" width="196" height="84" rx="20" ${LINE} stroke="$ink"/>
    <path d="M52 120h.1M79 120h.1M106 120h.1" ${DOT} stroke="$primary"/>
    <path d="M134 120h.1M161 120h.1M188 120h.1" ${DOT} stroke="$accent"/>`,
  password: `
    <path d="M78 100V74a42 42 0 0 1 84 0v26" ${LINE} stroke="$primary"/>
    <rect x="48" y="100" width="144" height="104" rx="22" ${LINE} stroke="$ink"/>
    <path d="M120 142v20" ${LINE} stroke="$primary"/>`,
} as const;

export type LineArtName = keyof typeof SCENES;

/** Desenho de linha da apresentação e da recuperação de senha. Decorativo: o texto ao lado já diz tudo. */
export function LineArt({ name, size }: { name: LineArtName; size: number }) {
  const shade = useShade();
  const { accent } = illustrationColors[useScheme()];
  const palette: Record<string, string> = {
    ink: shade(colors.strong),
    primary: shade(colors.link),
    accent,
    page: shade(useBackdrop()),
  };
  const lines = SCENES[name].replace(/\$(\w+)/g, (_, role: string) => palette[role]);
  return (
    <View style={{ width: size, height: size }} aria-hidden pointerEvents="none">
      <SvgXml xml={`<svg viewBox="0 0 240 240">${lines}</svg>`} width={size} height={size} />
    </View>
  );
}
