import { Link } from 'react-router-dom';
import { SearchXIcon } from '@orvya/ui/icons';
import { Button } from '@orvya/ui/shadcn/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@orvya/ui/shadcn/empty';

export default function NotFoundPage() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon"><SearchXIcon /></EmptyMedia>
        <EmptyTitle><h1 data-slot="empty-heading" className="m-0 font-heading text-lg font-semibold outline-none">Página não encontrada</h1></EmptyTitle>
        <EmptyDescription>O endereço acessado não existe ou você não tem acesso a ele.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="link" asChild><Link to="/">Voltar ao início</Link></Button>
      </EmptyContent>
    </Empty>
  );
}
