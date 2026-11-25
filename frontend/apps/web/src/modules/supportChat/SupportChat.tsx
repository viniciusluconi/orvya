import { Component, lazy, Suspense, type ReactNode } from 'react';
import { useMe } from '@/lib/auth';

const SupportChatHost = lazy(() => import('./SupportChatHost'));

/** Uma falha do chat (o pacote que não baixou, um erro na tela) não derruba o app: o botão do canto some. */
class QuietBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? null : this.props.children; }
}

/**
 * Chat de suporte no canto do app, só quando o `/auth/me` traz `features.supportChat === true` (pessoa de escritório,
 * sessão do app, sem impersonação e o chat no app ligado no Super Admin). Carregado à parte, com a própria espera, para
 * não segurar os demais elementos do AppShell.
 */
export function SupportChat() {
  const me = useMe();
  if (me.features?.supportChat !== true) return null;
  return (
    <QuietBoundary key={me.user.id}>
      <Suspense fallback={null}><SupportChatHost /></Suspense>
    </QuietBoundary>
  );
}
