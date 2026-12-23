import { ReduceMotion } from 'react-native-reanimated';

const reduceMotion = ReduceMotion.System;

/** Molas do app, para tudo se mover do mesmo jeito. Param para quem prefere menos movimento no iPhone. */
export const motion = {
  /** Superfícies inteiras: folhas e menu lateral. */
  surface: { duration: 420, dampingRatio: 0.9, reduceMotion },
  /** Marcas que andam até a escolha atual: abas, seções e controles. */
  slide: { duration: 400, dampingRatio: 0.82, reduceMotion },
  /** Respostas pequenas ao toque: botões, setas e marcações. */
  touch: { duration: 360, dampingRatio: 0.6, reduceMotion },
} as const;
