import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { ApiError, errorMessage, isOffline } from '@/lib/errors';
import { alpha, colors, radius, space } from '@/theme';
import { Button, type ButtonVariant } from './Button';
import { Icon, type IconName } from './Icon';
import { Illustration, type IllustrationName } from './Illustration';
import { Text } from './Text';

type BannerTone = 'info' | 'success' | 'warning' | 'danger' | 'gray';

const BANNER: Record<BannerTone, { background: string; border: string; icon: IconName; color: string }> = {
  info: {
    background: alpha(colors.primary, 0.09),
    border: alpha(colors.primary, 0.3),
    icon: 'info-circle',
    color: colors.primary,
  },
  success: {
    background: alpha(colors.success, 0.09),
    border: alpha(colors.success, 0.35),
    icon: 'check-circle',
    color: colors.success,
  },
  warning: {
    background: alpha(colors.warningSoft, 0.8),
    border: alpha(colors.warning, 0.4),
    icon: 'exclamation-triangle',
    color: colors.warning,
  },
  danger: {
    background: alpha(colors.danger, 0.08),
    border: alpha(colors.danger, 0.35),
    icon: 'exclamation-circle',
    color: colors.danger,
  },
  gray: { background: colors.neutral, border: colors.border, icon: 'info-circle', color: colors.muted },
};

/** Aviso dentro da tela, com ação opcional. */
export function Banner({
  tone = 'info',
  title,
  children,
  action,
}: {
  tone?: BannerTone;
  title?: string;
  children?: ReactNode;
  action?: { label: string; onPress: () => void; loading?: boolean; variant?: ButtonVariant };
}) {
  const look = BANNER[tone];
  return (
    <View
      accessibilityRole={tone === 'danger' ? 'alert' : undefined}
      style={[styles.banner, { backgroundColor: look.background, borderColor: look.border }]}
    >
      <Icon name={look.icon} size={20} color={look.color} />
      <View style={styles.bannerText}>
        {!!title && (
          <Text variant="strong" tone={tone === 'danger' ? 'danger' : 'default'}>
            {title}
          </Text>
        )}
        {typeof children === 'string' ? <Text>{children}</Text> : children}
        {action && (
          <Button
            title={action.label}
            size="sm"
            variant={action.variant ?? 'neutral'}
            loading={action.loading}
            onPress={action.onPress}
            style={styles.bannerAction}
          />
        )}
      </View>
    </View>
  );
}

export interface EmptyStateProps {
  title: string;
  description?: string;
  illustration?: IllustrationName;
  action?: { label: string; onPress: () => void };
  /** Dentro de um cartão: desenho e respiros menores. */
  compact?: boolean;
}

export function EmptyState({ title, description, illustration = 'empty', action, compact }: EmptyStateProps) {
  return (
    <View style={[styles.state, compact && styles.stateCompact]}>
      <Illustration name={illustration} size={compact ? 'compact' : 'full'} />
      <View style={styles.stateText}>
        <Text variant="headingMedium" align="center" accessibilityRole="header">
          {title}
        </Text>
        {!!description && (
          <Text variant="support" tone="muted" align="center">
            {description}
          </Text>
        )}
      </View>
      {action && <Button title={action.label} onPress={action.onPress} />}
    </View>
  );
}

/**
 * Falha ao carregar: sem internet, sem acesso, registro que não existe mais ou erro do servidor. Cada caso com o próprio
 * texto e, quando adianta, o "Tentar novamente".
 */
export function ErrorState({
  error,
  onRetry,
  title = 'Não foi possível carregar os dados.',
  compact,
}: {
  error: unknown;
  onRetry?: () => void;
  title?: string;
  compact?: boolean;
}) {
  const retry = onRetry && { label: 'Tentar novamente', onPress: onRetry };
  if (isOffline(error))
    return (
      <EmptyState
        compact={compact}
        illustration="error"
        title="Você está sem conexão"
        description="Verifique sua internet e tente novamente."
        action={retry}
      />
    );
  if (error instanceof ApiError && error.status === 404)
    return (
      <EmptyState
        compact={compact}
        illustration="not-found"
        title="Registro não encontrado"
        description="Ele pode ter sido excluído ou não estar disponível para você."
      />
    );
  if (error instanceof ApiError && error.status === 403)
    return (
      <EmptyState
        compact={compact}
        illustration="lock"
        title="Sem acesso"
        description={errorMessage(error)}
      />
    );
  return (
    <View style={[styles.state, compact && styles.stateCompact]}>
      <Illustration name="error" size={compact ? 'compact' : 'full'} />
      <View style={styles.stateText}>
        <Text variant="headingMedium" align="center" accessibilityRole="header">
          {title}
        </Text>
        <Text variant="support" tone="muted" align="center">
          {errorMessage(error)}
        </Text>
        {error instanceof ApiError && !!error.requestId && (
          <Text variant="small" tone="subtle" align="center" selectable>
            {`Código para o suporte: ${error.requestId}`}
          </Text>
        )}
      </View>
      {retry && <Button title={retry.label} variant="neutral" onPress={retry.onPress} />}
    </View>
  );
}

/**
 * Estados de uma consulta num lugar só: carregando, erro (com tentar de novo), vazio e pronto. Uma falha ao atualizar
 * mantém os dados que já estavam na tela.
 */
export function QueryView<T>({
  query,
  loading,
  empty,
  isEmpty,
  compact,
  children,
}: {
  query: Pick<UseQueryResult<T>, 'data' | 'error' | 'isPending' | 'refetch'>;
  loading: ReactNode;
  /** Estado vazio, mostrado quando `isEmpty` diz que não há o que listar. */
  empty?: ReactNode;
  isEmpty?: (data: T) => boolean;
  compact?: boolean;
  children: (data: T) => ReactNode;
}) {
  if (query.data === undefined) {
    if (query.isPending && !query.error) return loading;
    return <ErrorState error={query.error} compact={compact} onRetry={() => void query.refetch()} />;
  }
  if (empty !== undefined && isEmpty?.(query.data)) return empty;
  return children(query.data);
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderWidth: 1,
    borderRadius: radius.card,
    borderCurve: 'continuous',
  },
  bannerText: { flex: 1, gap: space.xs },
  bannerAction: { alignSelf: 'flex-start', marginTop: space.xs },
  state: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
    padding: space.xxl,
    paddingBottom: 56,
  },
  stateCompact: { flexGrow: 0, gap: space.md, padding: space.lg, paddingBottom: space.lg },
  stateText: { gap: space.xs, maxWidth: 340 },
});
