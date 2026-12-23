import { BulkTable as Table } from '@/components/BulkTable';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { PUBLICATION_SCOPE_LABEL } from '@orvya/shared';
import {
  Icon,
  Badge,
  Banner,
  Button,
  EmptyState,
  IconButton,
  PageHeader,
  useConfirm,
  useToast,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { useMembers } from '@/lib/lookups';
import { SearchFormModal } from './SearchFormModal';
import type { PublicationSearch } from './types';

/** Configuração de publicações (engrenagem em Publicações): nomes pesquisados nos diários oficiais. */
export default function PublicationSettingsPage() {
  const navigate = useNavigate();
  const perms = usePerms();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const { name, data: members } = useMembers();
  // Quem saiu ou foi desativado segue na lista e não recebe nada. Sem os membros carregados, não dá para afirmar.
  const unattended = (r: PublicationSearch) =>
    !r.recipientIds.length ||
    (!!members && !members.some((m) => m.status === 'ACTIVE' && r.recipientIds.includes(m.userId)));
  const [form, setForm] = useState<{ initial: PublicationSearch | null } | null>(null);
  const q = useQuery({
    queryKey: ['publication-searches'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<{
        items: PublicationSearch[];
        limit: number;
        used: number;
        provider: { name: string; automatic: boolean };
      }>('/publication-searches', undefined, { signal }),
    enabled: perms.can('publications.access'),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.del(`/publication-searches/${id}`),
    onMutate: () => toast.loading('Excluindo pesquisa…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Pesquisa excluída.', { id });
      qc.invalidateQueries({ queryKey: ['publication-searches'] });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const data = q.data;
  const full = !!data && data.used >= data.limit;
  const captureFailures = (data?.items ?? []).filter((r) => r.isActive && !!r.lastError).length;
  const add = (
    <Button onClick={() => setForm({ initial: null })} disabled={perms.readOnly || full}>
      Cadastrar nome
    </Button>
  );

  return (
    <>
      {/* Sem nomes, o botão fica só no estado vazio. */}
      <PageHeader title="Configurar publicações" actions={data?.items.length ? add : undefined} />
      <div className="flex flex-col gap-5">
        {data && (
          <p className="muted" style={{ margin: 0 }}>
            <strong>{data.used}</strong> de <strong>{data.limit}</strong> nomes do plano em uso.
          </p>
        )}
        {data && data.limit === 0 && (
          <Banner action={<Button onClick={() => navigate('/app/plan')}>Conhecer planos</Button>}>
            Seu plano não inclui nomes para pesquisa de publicações.
          </Banner>
        )}
        {data && !data.provider.automatic && (
          <Banner tone="gray">
            A captura automática ainda não está disponível. Use <strong>Importar</strong> em Publicações (CSV
            ou JSON).
          </Banner>
        )}
        {captureFailures > 0 && (
          <Banner
            tone="warning"
            title={
              captureFailures === 1
                ? 'A última captura de publicações falhou para 1 nome'
                : `A última captura de publicações falhou para ${captureFailures} nomes`
            }
          >
            O diário oficial não respondeu. A próxima captura relê o período, sem perder publicações.
          </Banner>
        )}
        {q.isLoading ? null : !data?.items.length ? (
          <EmptyState
            illustration="publications"
            title="Você ainda não cadastrou nomes para receber publicações"
            description="Cadastre o nome e a OAB a acompanhar nos diários oficiais."
            action={add}
          />
        ) : (
          <>
            <Table<PublicationSearch>
              selectionScope="publication-searches"
              onBulkComplete={() => qc.invalidateQueries({ queryKey: ['publication-searches'] })}
              bulkActions={
                perms.readOnly
                  ? []
                  : [
                      {
                        label: 'Excluir pesquisas',
                        one: 'Excluir pesquisa',
                        danger: true,
                        run: (row) => api.del(`/publication-searches/${row.id}`),
                      },
                    ]
              }
              rowKey={(r) => r.id}
              rows={data.items}
              columns={[
                {
                  key: 'name',
                  header: 'Nome',
                  render: (r) => (
                    <>
                      <strong>{r.name}</strong>
                      <div className="muted">
                        {r.personKind === 'PF' ? 'Pessoa física' : 'Pessoa jurídica'}
                        {r.homonymRisk ? ' · possui homônimos' : ''}
                      </div>
                    </>
                  ),
                },
                {
                  key: 'oab',
                  header: 'OAB',
                  width: COLUMN_WIDTH.code,
                  render: (r) => (r.oabNumber ? `${r.oabNumber}/${r.oabUf}` : '—'),
                },
                {
                  key: 'scope',
                  width: '17%',
                  header: 'Abrangência',
                  render: (r) =>
                    `${PUBLICATION_SCOPE_LABEL[r.scope]}${r.states.length ? `: ${r.states.join(', ')}` : ''}`,
                },
                {
                  key: 'rec',
                  header: 'Quem recebe',
                  width: '17%',
                  render: (r) => (
                    <>
                      {r.recipientIds.map((id) => name(id)).join(', ')}
                      {unattended(r) && (
                        <div>
                          <Badge tone="danger">Ninguém recebe os avisos</Badge>
                        </div>
                      )}
                    </>
                  ),
                },
                {
                  key: 'status',
                  header: 'Situação',
                  width: COLUMN_WIDTH.status,
                  render: (r) =>
                    !r.isActive ? (
                      <Badge>Inativa</Badge>
                    ) : new Date(r.activeFrom) > new Date() ? (
                      <Badge tone="warning">Ativa a partir de {dateTime(r.activeFrom)}</Badge>
                    ) : r.lastError ? (
                      <span
                        title={r.lastErrorAt ? `${r.lastError} (${dateTime(r.lastErrorAt)})` : r.lastError}
                      >
                        <Badge tone="danger">Falha na captura</Badge>
                      </span>
                    ) : (
                      <Badge tone="success">Ativa</Badge>
                    ),
                },
              ]}
              actions={(r) => (
                <>
                  <IconButton
                    label="Editar"
                    variant="ghost"
                    onClick={() => setForm({ initial: r })}
                    disabled={perms.readOnly}
                    size="icon-sm"
                  >
                    <Icon name="edit" />
                  </IconButton>
                  <IconButton
                    label="Excluir"
                    variant="ghost"
                    disabled={perms.readOnly}
                    onClick={async () => {
                      if (
                        await confirm({
                          title: 'Excluir pesquisa?',
                          message: 'Você deixará de receber publicações para este nome.',
                          confirmLabel: 'Excluir mesmo assim',
                          danger: true,
                        })
                      )
                        del.mutate(r.id);
                    }}
                    size="icon-sm"
                  >
                    <Icon name="trash-alt" />
                  </IconButton>
                </>
              )}
            />
          </>
        )}
      </div>
      {form && (
        <SearchFormModal
          initial={form.initial}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            qc.invalidateQueries({ queryKey: ['publication-searches'] });
            qc.invalidateQueries({ queryKey: ['auth', 'me'] });
          }}
        />
      )}
    </>
  );
}
