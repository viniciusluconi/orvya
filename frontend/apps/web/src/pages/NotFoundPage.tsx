import { Link, useLocation } from 'react-router-dom';
import { Button, EmptyState } from '@orvya/ui';

/** "Voltar ao início" leva ao início da área em que a pessoa está; fora delas, a raiz, que abre o app. */
const AREA_HOME: [prefix: string, home: string][] = [
  ['/superadmin', '/superadmin'],
  ['/portal', '/portal'],
  ['/app', '/app/workspace'],
];

export default function NotFoundPage() {
  const { pathname } = useLocation();
  const home =
    AREA_HOME.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`))?.[1] ?? '/';
  return (
    <EmptyState
      level={1}
      illustration="not-found"
      title="Página não encontrada"
      description="O endereço acessado não existe ou você não tem acesso a ele."
      action={
        <Button variant="link" asChild>
          <Link to={home}>Voltar ao início</Link>
        </Button>
      }
    />
  );
}
