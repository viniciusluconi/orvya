import type { ComponentProps } from 'react';
import type { Stack } from 'expo-router';
import { ScreenHeader } from './ScreenHeader';

type Options = Exclude<
  NonNullable<ComponentProps<typeof Stack>['screenOptions']>,
  (...args: never[]) => unknown
>;

/** No Android, a barra das telas é do app: a do sistema não troca de cor com o tema nem põe os botões em pílulas. */
export const nativeBar: Options = {
  header: ({ back, options }) => <ScreenHeader options={options} canGoBack={!!back} />,
};

/** A folha é desenhada pelo app (SheetFrame.android.tsx), por cima da tela de trás. */
export const nativeModal: Options = {
  presentation: 'transparentModal',
  animation: 'fade',
  headerShown: false,
  contentStyle: { backgroundColor: 'transparent' },
};
