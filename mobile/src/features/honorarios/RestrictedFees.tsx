import { EmptyState } from '@/components/States';

export const RestrictedFees = () => (
  <EmptyState
    illustration="lock"
    title="Acesso restrito"
    description="Você não tem permissão para acessar honorários e despesas. Solicite ao administrador do escritório."
  />
);
