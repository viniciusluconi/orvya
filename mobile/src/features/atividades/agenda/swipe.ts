import { Gesture } from 'react-native-gesture-handler';

/** Gesto lateral que troca de dia ou de semana, com as mesmas medidas do calendário do mês. */
export const swipeGesture = (testID: string, onStep: (direction: 1 | -1) => void) =>
  Gesture.Pan()
    .runOnJS(true)
    .withTestId(testID)
    .activeOffsetX([-24, 24])
    .failOffsetY([-12, 12])
    .onEnd((event) => {
      if (Math.abs(event.translationX) > 48) onStep(event.translationX < 0 ? 1 : -1);
    });
