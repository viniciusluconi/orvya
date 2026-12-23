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
import { AccessibilityInfo, ActivityIndicator, Platform, StyleSheet, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, {
  LinearTransition,
  ReduceMotion,
  SlideInDown,
  SlideOutDown,
  useAnimatedStyle,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { useAuth } from '@/lib/auth';
import { errorMessage, isStale } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { colors, radius, space, typography } from '@/theme';
import { Button, IconButton } from './Button';
import { Glass } from './Glass';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

type Tone = 'success' | 'info' | 'warning' | 'error' | 'loading';

interface ToastOptions {
  /** O mesmo `id` troca o aviso anterior (de "Salvando…" para o resultado). */
  id?: number;
  description?: string;
  action?: { label: string; onPress: () => void };
  /** Fica até ser trocado ou fechado, para uma situação que continua (ex.: sem conexão). */
  sticky?: boolean;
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
  /** Sobe todos os avisos enquanto a tela tem uma barra fixa no fim (ex.: a caixa de mensagem). Devolve como desfazer. */
  raise: (height: number) => () => void;
}

const ToastContext = createContext<Toasts | null>(null);

let nextId = 1;

/** Avisos curtos no fim da tela, acima das abas, das folhas e dos formulários. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { locked } = useAuth();
  const [items, setItems] = useState<ToastItem[]>([]);
  const [raised, setRaised] = useState<{ height: number } | null>(null);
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
        if (!options.sticky)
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
      raise: (height) => {
        const mine = { height };
        setRaised(mine);
        return () => setRaised((current) => (current === mine ? null : current));
      },
    };
  }, [dismiss]);

  return (
    <ToastContext.Provider value={toasts}>
      {children}
      {/* Com o app bloqueado, o aviso novo ficaria por cima do bloqueio, com o texto e os botões à mostra. */}
      {items.length > 0 && !locked && (
        <Overlay>
          <ToastList items={items} raised={raised?.height ?? 0} onDismiss={dismiss} />
        </Overlay>
      )}
    </ToastContext.Provider>
  );
}

/**
 * No iPhone, a camada de janela inteira fica acima das folhas nativas. Ela não prende o VoiceOver: o aviso é lido, e a tela
 * de baixo continua ao alcance.
 */
function Overlay({ children }: { children: ReactNode }) {
  return Platform.OS === 'ios' ? (
    <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>{children}</FullWindowOverlay>
  ) : (
    children
  );
}

function ToastList({
  items,
  raised,
  onDismiss,
}: {
  items: ToastItem[];
  raised: number;
  onDismiss: (id: number) => void;
}) {
  const insets = useSafeAreaInsets();
  const keyboard = useReanimatedKeyboardAnimation();
  const above = 64 + raised;
  // O teclado do iPhone cobre qualquer camada do app: com ele aberto, o aviso fica logo acima.
  const lift = useAnimatedStyle(() => ({
    paddingBottom: Math.max(insets.bottom, -keyboard.height.get()) + above,
  }));
  return (
    <Animated.View pointerEvents="box-none" style={[styles.host, lift]}>
      {items.map((item) => {
        const look = item.tone === 'loading' ? null : LOOK[item.tone];
        // Um texto longo fica com a largura toda e o botão vai para baixo: ao lado, ele o espremeria numa coluna estreita.
        const long = !!item.description || item.title.length > 40;
        const action = item.action && (
          <Button
            title={item.action.label}
            variant="link"
            size="sm"
            style={[styles.action, long ? styles.below : styles.beside]}
            onPress={() => {
              item.action?.onPress();
              onDismiss(item.id);
            }}
          />
        );
        return (
          <Animated.View
            key={item.id}
            // Sobe e desce sem esmaecer: o vidro do iOS não se desenha numa camada transparente.
            entering={SlideInDown.springify()
              .dampingRatio(0.86)
              .duration(420)
              .reduceMotion(ReduceMotion.System)}
            exiting={SlideOutDown.duration(260).reduceMotion(ReduceMotion.System)}
            layout={LinearTransition.springify()
              .dampingRatio(0.9)
              .duration(320)
              .reduceMotion(ReduceMotion.System)}
            style={styles.slot}
          >
            <Glass style={styles.toast}>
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
                {long && action}
              </View>
              {!long && action}
              {item.tone !== 'loading' && (
                <IconButton
                  icon="times"
                  label="Fechar aviso"
                  size={28}
                  iconSize={14}
                  color={colors.muted}
                  style={styles.close}
                  onPress={() => onDismiss(item.id)}
                />
              )}
            </Glass>
          </Animated.View>
        );
      })}
    </Animated.View>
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
  slot: { width: '100%', maxWidth: 440 },
  toast: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm + 2,
    padding: 14,
    borderRadius: radius.panel,
    borderCurve: 'continuous',
  },
  icon: { marginTop: 2 },
  text: { flex: 1, gap: 2 },
  title: { fontSize: 13, lineHeight: 20 },
  description: { fontSize: 13, lineHeight: typography.body.lineHeight - 1 },
  action: { backgroundColor: colors.primarySoft },
  // Mais altos que a linha do texto, os botões entram no respiro do aviso, que continua com a mesma altura.
  beside: { marginVertical: -6 },
  below: { alignSelf: 'flex-start', marginTop: space.sm },
  close: { marginVertical: -4, marginRight: -4, backgroundColor: colors.neutral },
});
