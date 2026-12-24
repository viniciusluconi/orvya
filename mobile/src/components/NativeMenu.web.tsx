import { useRef, useState, type ComponentRef } from 'react';
// @ts-expect-error Só na prévia do navegador, sem os tipos: o app não usa o react-dom.
import { createPortal } from 'react-dom';
import { Pressable, StyleSheet, View } from 'react-native';
import { colors, floatingShadow, hairline, space } from '@/theme';
import { Icon } from './Icon';
import { menuGroups } from './menuContent';
import type { NativeMenuProps } from './NativeMenu';
import { Text } from './Text';

export type { NativeMenuProps };

const WIDTH = 250;

/** Prévia no navegador, só para desenvolvimento: um menu com a cara do iPhone, preso ao botão. O app usa o do sistema. */
export function NativeMenu({
  title,
  actions,
  hold,
  slop: _slop,
  children,
  style,
  ...props
}: NativeMenuProps) {
  const anchor = useRef<ComponentRef<typeof View>>(null);
  const [place, setPlace] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const open = () => {
    const box = (anchor.current as unknown as HTMLElement).getBoundingClientRect();
    const { innerWidth: width, innerHeight: height } = window;
    setPlace({
      ...(box.bottom > height * 0.6 ? { bottom: height - box.top + 8 } : { top: box.bottom + 8 }),
      left: Math.min(Math.max(8, box.left), width - WIDTH - 8),
    });
  };
  const events = hold
    ? { onContextMenu: (event: { preventDefault: () => void }) => (event.preventDefault(), open()) }
    : {
        onClick: (event: { stopPropagation: () => void }) => {
          event.stopPropagation();
          if (!place) open();
        },
      };
  return (
    <View ref={anchor} {...props} {...events} style={style}>
      {children}
      {place &&
        createPortal(
          <View style={[StyleSheet.absoluteFill, styles.layer]}>
            <Pressable
              aria-label="Fechar o menu"
              onPress={() => setPlace(null)}
              style={StyleSheet.absoluteFill}
            />
            <View role="menu" style={[styles.menu, place]}>
              {!!title && (
                <Text variant="small" tone="muted" style={styles.title}>
                  {title}
                </Text>
              )}
              {menuGroups(actions).map((group, index) => (
                <View key={index} style={index > 0 && styles.divided}>
                  {group.map((action, position) => (
                    <Pressable
                      key={`${position} ${action.label}`}
                      role="menuitem"
                      aria-label={action.label}
                      disabled={action.disabled}
                      onPress={() => {
                        setPlace(null);
                        action.onPress();
                      }}
                      style={[styles.item, action.disabled && styles.disabled]}
                    >
                      {actions.some(({ selected }) => selected) && (
                        <View style={styles.mark}>
                          {action.selected && <Icon name="check" size="small" />}
                        </View>
                      )}
                      {action.icon && (
                        <Icon name={action.icon} color={action.destructive ? colors.danger : colors.action} />
                      )}
                      <View style={styles.text}>
                        <Text variant="input" tone={action.destructive ? 'danger' : 'default'}>
                          {action.label}
                        </Text>
                        {!!action.description && (
                          <Text variant="small" tone="muted">
                            {action.description}
                          </Text>
                        )}
                      </View>
                    </Pressable>
                  ))}
                </View>
              ))}
            </View>
          </View>,
          document.body,
        )}
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { zIndex: 9999 },
  menu: {
    position: 'absolute',
    width: WIDTH,
    maxHeight: '60%',
    overflow: 'scroll',
    paddingVertical: space.sm,
    borderRadius: 26,
    backgroundColor: colors.background,
    borderWidth: hairline,
    borderColor: colors.glassEdge,
    ...floatingShadow,
  },
  title: { paddingHorizontal: space.xl, paddingVertical: space.xs },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 44,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
  },
  divided: { marginTop: 6, paddingTop: 6, borderTopWidth: hairline, borderTopColor: colors.border },
  mark: { width: 16 },
  text: { flex: 1 },
  disabled: { opacity: 0.4 },
});
