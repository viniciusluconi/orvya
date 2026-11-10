import { Component, type ReactNode } from 'react';
import { Button, ErrorState } from '@orvya/ui';

export class RecoveryBoundary extends Component<{ children: ReactNode; onClose?: () => void }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    if (!this.state.failed) return this.props.children;
    return <div className="stack" role="alert"><ErrorState title="Não foi possível abrir esta área" description="Recarregue para tentar novamente. O endereço será mantido; alterações não salvas nesta área podem precisar ser refeitas." />
      <Button onClick={() => window.location.reload()}>Recarregar aplicativo</Button>
      {this.props.onClose && <Button variant="outline" onClick={this.props.onClose}>Fechar</Button>}
    </div>;
  }
}
