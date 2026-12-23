import { View } from 'react-native';
import { SkeletonCards } from '@/components/Loading';
import { EmptyState } from '@/components/States';
import { space } from '@/theme';

export const Waiting = () => (
  <View style={{ padding: space.lg }}>
    <SkeletonCards />
  </View>
);

export const RestrictedCharges = () => (
  <EmptyState
    illustration="lock"
    title="Acesso restrito"
    description="Você não tem permissão para acessar as cobranças. Solicite ao administrador do escritório."
  />
);

/** A ativação de uma conta é feita no computador; aqui só se explica. */
export const NoChargeAccount = () => (
  <EmptyState
    illustration="charges"
    title="Nenhuma conta emite cobranças"
    description="O administrador do escritório pode ativar as cobranças pelo computador."
  />
);
