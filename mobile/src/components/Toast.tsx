import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown, LinearTransition, ReduceMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { errorMessage, isStale } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { colors, floatingShadow, radius, space, typography } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

type Tone = 'success' | 'info' | 'warning' | 'error' | 'loading';

interface ToastOptions {
  /** O mesmo `id` troca o aviso anterior (de "Salvando…" para o resultado). */
  id?: number;
  description?: string;
  action?: { label: string; onPress: () => void };
}

interface ToastItem extends ToastOptions {
  id: number;
  tone: Tone;
  title: string;
}

const LOOK: Record<Exclude<Tone, 'loading'>, { icon: IconName; color: string; duration: number }> = {
  success: { icon: 'check-circle', color: colors.success, duration: 4000 },
  info: { icon: 'info-circle', color: colors.primary, duration: 5000 },
  warning: { icon: 'exclamation-triangle', color: colors.warning, duration: 7000 },
  error: { icon: 'times-circle', color: colors.danger, duration: 8000 },
};

export interface Toasts {
  success: (title: string, options?: ToastOptions) => number;
  info: (title: string, options?: ToastOptions) => number;
  warning: (title: string, options?: ToastOptions) => number;
  /** Texto pronto ou qualquer erro, já traduzido para a pessoa. */
  error: (error: unknown, options?: ToastOptions) => number;
  loading: (title: string, options?: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<Toasts | null>(null);

let nextId = 1;

/** Avisos curtos no fim da tela, acima das abas, das folhas e dos formulários. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((timer) => clearTimeout(timer));
  }, []);

  const toasts = useMemo<Toasts>(() => {
    const show = (tone: Tone, title: string, options: ToastOptions = {}) => {
      const id = options.id ?? nextId++;
      const item: ToastItem = { ...options, id, tone, title };
      setItems((current) =>
        current.some((other) => other.id === id)
          ? current.map((other) => (other.id === id ? item : other))
          : [...current.slice(-2), item],
      );
      clearTimeout(timers.current.get(id));
      if (tone !== 'loading') {
        const duration = Math.max(LOOK[tone].duration, options.action ? 10_000 : 0);
        timers.current.set(
          id,
          setTimeout(() => dismiss(id), duration),
        );
        AccessibilityInfo.announceForAccessibility(
          options.description ? `${title}. ${options.description}` : title,
        );
      }
      if (tone === 'success') haptics.success();
      if (tone === 'warning') haptics.warning();
      if (tone === 'error') haptics.error();
      return id;
    };
    return {
      success: (title, options) => show('success', title, options),
      info: (title, options) => show('info', title, options),
      warning: (title, options) => show('warning', title, options),
      loading: (title, options) => show('loading', title, options),
      error: (error, options) => {
        // A troca de escritório descarta o que estava em andamento; não há o que contar à pessoa.
        if (isStale(error)) {
          if (options?.id) dismiss(options.id);
          return options?.id ?? 0;
        }
        return show('error', typeof error === 'string' ? error : errorMessage(error), options);
      },
      dismiss,
    };
  }, [dismiss]);

  return (
    <ToastContext.Provider value={toasts}>
      {children}
      {items.length > 0 && (
        <Overlay>
          <ToastList items={items} onDismiss={dismiss} />
        </Overlay>
      )}
    </ToastContext.Provider>
  );
}

/** No iPhone, a camada de janela inteira fica acima das folhas nativas. */
function Overlay({ children }: { children: ReactNode }) {
  return Platform.OS === 'ios' ? <FullWindowOverlay>{children}</FullWindowOverlay> : children;
}

function ToastList({ items, onDismiss }: { items: ToastItem[]; onDismiss: (id: number) => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={[styles.host, { paddingBottom: insets.bottom + 64 }]}>
      {items.map((item) => {
        const look = item.tone === 'loading' ? null : LOOK[item.tone];
        return (
          <Animated.View
            key={item.id}
            entering={FadeInDown.duration(200).reduceMotion(ReduceMotion.System)}
            exiting={FadeOutDown.duration(180).reduceMotion(ReduceMotion.System)}
            layout={LinearTransition.duration(180).reduceMotion(ReduceMotion.System)}
            style={styles.toast}
          >
            {look ? (
              <Icon name={look.icon} size={16} color={look.color} style={styles.icon} />
            ) : (
              <ActivityIndicator size="small" color={colors.muted} />
            )}
            <View style={styles.text}>
              <Text variant="medium" style={styles.title}>
                {item.title}
              </Text>
              {!!item.description && (
                <Text tone="muted" style={styles.description}>
                  {item.description}
                </Text>
              )}
            </View>
            {item.action && (
              <Pressable
                accessibilityRole="button"
                hitSlop={10}
                onPress={() => {
                  item.action?.onPress();
                  onDismiss(item.id);
                }}
              >
                <Text variant="strong" tone="primary">
                  {item.action.label}
                </Text>
              </Pressable>
            )}
            {item.tone !== 'loading' && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Fechar aviso"
                hitSlop={12}
                onPress={() => onDismiss(item.id)}
              >
                <Icon name="times" size={14} color={colors.muted} style={styles.icon} />
              </Pressable>
            )}
          </Animated.View>
        );
      })}
    </View>
  );
}

export function useToast(): Toasts {
  const toasts = useContext(ToastContext);
  if (!toasts) throw new Error('useToast fora do ToastProvider');
  return toasts;
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    inset: 0,
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm + 2,
    width: '100%',
    maxWidth: 440,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    backgroundColor: colors.background,
    ...floatingShadow,
  },
  icon: { marginTop: 2 },
  text: { flex: 1, gap: 2 },
  title: { fontSize: 13, lineHeight: 20 },
  description: { fontSize: 13, lineHeight: typography.body.lineHeight - 1 },
});
