import { Link } from 'react-router-dom';
import { Button, EmptyState } from '@orvya/ui';

export default function NotFoundPage() {
  return (
    <EmptyState
      level={1}
      illustration="not-found"
      title="Página não encontrada"
      description="O endereço acessado não existe ou você não tem acesso a ele."
      action={<Button variant="link" asChild><Link to="/">Voltar ao início</Link></Button>}
    />
  );
}
