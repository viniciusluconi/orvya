import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { alpha, colors, useShade } from '@/theme';
import type { ContactKind } from './types';

/*! Material Symbols Rounded (Google), peso 600, preenchidos - https://fonts.google.com/icons - License: Apache 2.0 */
/** Os desenhos da lista do web (apps/web/src/modules/contacts/kindIcons.ts). O teste compara com o arquivo dele. */
export const KIND_DRAWINGS: Record<ContactKind, string> = {
  PERSON:
    'M353.15-541.98q-52.37-52.37-52.37-126.85 0-74.48 52.37-126.56 52.37-52.09 126.85-52.09 74.48 0 126.85 52.09 52.37 52.08 52.37 126.56t-52.37 126.85Q554.48-489.61 480-489.61q-74.48 0-126.85-52.37ZM140.78-237.17v-26.35q0-39.09 20.33-72.11 20.32-33.02 54.41-50.28 63.7-31.57 129.96-47.63 66.26-16.07 134.52-16.07 69.39 0 135.65 15.78 66.26 15.79 128.83 47.35 34.09 17.26 54.41 50 20.33 32.74 20.33 72.96v26.35q0 44.3-30.85 75.15-30.85 30.85-75.15 30.85H246.78q-44.3 0-75.15-30.85-30.85-30.85-30.85-75.15Z',
  COMPANY:
    'M200-94q-44.3 0-75.15-30.85Q94-155.7 94-200v-400q0-44.3 30.85-75.15Q155.7-706 200-706h54v-54q0-44.3 30.85-75.15Q315.7-866 360-866h240q44.3 0 75.15 30.85Q706-804.3 706-760v214h54q44.3 0 75.15 30.85Q866-484.3 866-440v240q0 44.3-30.85 75.15Q804.3-94 760-94H520v-186h-80v186H200Zm0-106h80v-80h-80v80Zm0-160h80v-80h-80v80Zm0-160h80v-80h-80v80Zm160 160h80v-80h-80v80Zm0-160h80v-80h-80v80Zm0-160h80v-80h-80v80Zm160 320h80v-80h-80v80Zm0-160h80v-80h-80v80Zm0-160h80v-80h-80v80Zm160 480h80v-80h-80v80Zm0-160h80v-80h-80v80Z',
};

/** Pessoa física ou jurídica, num círculo do tamanho das fotos das pessoas. Decorativo: o texto ao lado já diz qual é. */
export function KindIcon({ kind, size = 36 }: { kind: ContactKind; size?: number }) {
  const shade = useShade();
  const drawing = Math.round(size * 0.5);
  return (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }]}>
      <Svg width={drawing} height={drawing} viewBox="40 -920 880 880">
        <Path d={KIND_DRAWINGS[kind]} fill={shade(alpha(colors.text, 0.75))} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.neutral },
});
