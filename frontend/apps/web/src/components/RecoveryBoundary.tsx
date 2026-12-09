import { Component, type ReactNode } from 'react';
import { Button, ErrorState } from '@orvya/ui';

export class RecoveryBoundary extends Component<
  { children: ReactNode; onClose?: () => void },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ErrorState
        title="Não foi possível abrir esta área."
        description="Recarregue para tentar novamente. Alterações não salvas nesta área podem se perder."
        actions={
          <>
            <Button size="sm" onClick={() => window.location.reload()}>
              Recarregar aplicativo
            </Button>
            {this.props.onClose && (
              <Button size="sm" variant="outline" onClick={this.props.onClose}>
                Fechar
              </Button>
            )}
          </>
        }
      />
    );
  }
}
