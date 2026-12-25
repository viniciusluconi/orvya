import { useState, type ComponentRef, type ReactNode } from 'react';
import { findNodeHandle, Pressable, View, type ViewProps } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { orvya } from '@/android/native';
import { haptics } from '@/lib/haptics';
import { alpha, colors, iconStroke, useShade } from '@/theme';
import { drawingOf } from './Icon';
import { menuGroups, type MenuAction } from './menuContent';

export interface NativeMenuProps extends Omit<ViewProps, 'hitSlop'> {
  title?: string;
  /** Só as que aparecem. */
  actions: MenuAction[];
  hold: boolean;
  slop: number;
  children: ReactNode;
}

/** A lista suspensa do Android, que sai do botão, com os mesmos ícones das telas. Só `Menu` usa este arquivo. */
export function NativeMenu({ title, actions, hold, slop, children, ...props }: NativeMenuProps) {
  const [anchor, setAnchor] = useState<ComponentRef<typeof View> | null>(null);
  const shade = useShade();
  const open = async () => {
    const view = findNodeHandle(anchor);
    if (!view) return;
    if (hold) haptics.tap();
    const first = new Set(menuGroups(actions).map(([action]) => action));
    const chosen = await orvya.showMenu(view, {
      title,
      stroke: iconStroke.text,
      colors: {
        background: shade(colors.raised),
        text: shade(colors.text),
        muted: shade(colors.muted),
        action: shade(colors.action),
        danger: shade(colors.alert),
        // O sistema lê as cores sem transparência como nas telas, e as outras em oito algarismos.
        border: hexOf(shade(colors.border)),
        pressed: hexOf(shade(alpha(colors.action, 0.1))),
      },
      items: actions.map((action) => {
        const drawing = action.icon && drawingOf(action.icon);
        return {
          label: action.label,
          description: action.description,
          icon: drawing?.d,
          filled: !!drawing && !drawing.stroke,
          danger: !!action.destructive,
          disabled: !!action.disabled,
          selected: !!action.selected,
          divided: first.has(action),
        };
      }),
    });
    actions[chosen]?.onPress();
  };
  if (!hold)
    return (
      <Pressable
        {...props}
        ref={setAnchor}
        android_ripple={undefined}
        hitSlop={slop}
        onPress={() => void open()}
        style={({ pressed }) => [props.style, pressed && { opacity: 0.6 }]}
      >
        {children}
      </Pressable>
    );
  // Quando segurar vale, o sistema cancela o toque da linha: ao soltar o dedo, ela não abre o registro.
  const press = Gesture.LongPress()
    .minDuration(420)
    .runOnJS(true)
    .onStart(() => void open());
  return (
    <GestureDetector gesture={press}>
      <View {...props} ref={setAnchor} collapsable={false}>
        {children}
      </View>
    </GestureDetector>
  );
}

/** `rgba(…)` do tema como o Android escreve uma cor: `#AARRGGBB`. */
function hexOf(color: string): string {
  const [r, g, b, part = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return `#${[part * 255, r, g, b].map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`;
}
