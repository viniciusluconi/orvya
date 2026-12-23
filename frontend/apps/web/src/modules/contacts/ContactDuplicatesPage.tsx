import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, Icon, PageHeader, Skeleton } from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api } from '@/lib/api';
import { date } from '@/lib/format';
import { formatCpfCnpj } from '@orvya/shared';

interface PairContact {
  id: string;
  name: string;
  kind: 'PERSON' | 'COMPANY';
  isClient: boolean;
  document: string | null;
  email: string | null;
  phone: string | null;
  createdAt: string;
}
interface Pair {
  a: PairContact;
  b: PairContact;
  matches: ('document' | 'email' | 'phone' | 'name')[];
}

const MATCH_LABEL: Record<Pair['matches'][number], string> = {
  document: 'Mesmo CPF/CNPJ',
  email: 'Mesmo e-mail',
  phone: 'Mesmo telefone',
  name: 'Mesmo nome',
};

function Side({ c }: { c: PairContact }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <Link to={`/app/contacts/${c.id}/data`} className="font-medium">
        {c.name}
      </Link>
      <span className="text-sm text-muted-foreground">
        {[c.document ? formatCpfCnpj(c.document) : null, c.email, c.phone].filter(Boolean).join(' · ') || '—'}
      </span>
      <span className="text-xs text-muted-foreground">
        {c.isClient ? 'Cliente' : 'Contato'} · cadastrado em {date(c.createdAt)}
      </span>
    </div>
  );
}

/** "Possíveis duplicados": pares de contatos parecidos, cada um com o atalho para a mesclagem. */
export default function ContactDuplicatesPage() {
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ['contacts', 'duplicate-pairs'],
    queryFn: ({ signal }) =>
      api.get<{ items: Pair[]; total?: number }>('/contacts/duplicate-pairs', undefined, { signal }),
  });
  return (
    <>
      <PageHeader
        title="Possíveis duplicados"
        subtitle="Contatos com o mesmo CPF/CNPJ, e-mail, telefone ou nome. Confira e mescle os que forem a mesma pessoa."
      />
      {q.isLoading ? (
        <Skeleton height={88} count={4} />
      ) : q.isError ? (
        <ErrorCard error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.items.length ? (
        <EmptyState illustration="contacts" title="Nenhum contato parecido encontrado." />
      ) : (
        <>
          {(q.data.total ?? 0) > q.data.items.length && (
            <p className="muted mb-3">
              Mostrando os {q.data.items.length} pares mais parecidos, de{' '}
              {q.data.total?.toLocaleString('pt-BR')}. Mescle estes para ver os próximos.
            </p>
          )}
          <ul className="m-0 flex list-none flex-col gap-3 p-0" aria-label="Pares de contatos parecidos">
            {q.data.items.map((pair) => (
              <li key={`${pair.a.id}-${pair.b.id}`}>
                <Card>
                  <div className="flex flex-wrap items-center gap-2">
                    {pair.matches.map((m) => (
                      <Badge key={m} tone={m === 'name' ? 'neutral' : 'warning'}>
                        {MATCH_LABEL[m]}
                      </Badge>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap items-start gap-4">
                    <Side c={pair.a} />
                    <Side c={pair.b} />
                    <Button
                      variant="outline"
                      size="sm"
                      icon={<Icon name="code-merge" />}
                      onClick={() => navigate(`/app/contacts/merge?ids=${pair.a.id},${pair.b.id}`)}
                    >
                      Mesclar
                    </Button>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
