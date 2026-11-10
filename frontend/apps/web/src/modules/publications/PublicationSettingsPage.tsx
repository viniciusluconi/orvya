import { BulkTable as Table } from '@/components/BulkTable';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { PUBLICATION_SCOPE_LABEL } from '@orvya/shared';
import { Icon, Badge, Banner, Button, EmptyState, IconButton, PageHeader, SecondarySidebar, useConfirm, useToast, COLUMN_WIDTH } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { useMembers } from '@/lib/lookups';
import { SearchFormModal } from './SearchFormModal';
import type { PublicationSearch } from './types';

type Tab = 'DIARIO' | 'INTIMACAO';

/** Configuração de publicações (engrenagem em Publicações): Publicações Orvya | Intimações eletrônicas. */
export default function PublicationSettingsPage() {
  const navigate = useNavigate();
  const perms = usePerms();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const { name } = useMembers();
  const [tab, setTab] = useState<Tab>('DIARIO');
  const [form, setForm] = useState<{ initial: PublicationSearch | null } | null>(null);
  const q = useQuery({
    queryKey: ['publication-searches', tab],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<{ items: PublicationSearch[]; limit: number; used: number; provider: { name: string; automatic: boolean } }>('/publication-searches', { kind: tab }, { signal }),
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

  return (
    <>
      <PageHeader
        title="Configurar publicações"
        actions={
          <Button onClick={() => setForm({ initial: null })} disabled={perms.readOnly || (tab === 'DIARIO' && full)}>
            {tab === 'DIARIO' ? 'Cadastrar nome' : 'Adicionar acesso'}
          </Button>
        }
      />
      <SecondarySidebar<Tab> value={tab} onChange={setTab} ariaLabel="Tipos de publicação" items={[{ key: 'DIARIO', label: 'Publicações Orvya' }, { key: 'INTIMACAO', label: 'Intimações eletrônicas' }]}>
        {data && (
          <p className="muted" style={{ margin: 0 }}>
            Você utiliza <strong>{data.used}</strong> de <strong>{data.limit}</strong> nomes de pesquisa disponíveis no seu plano.
          </p>
        )}
        {data && data.limit === 0 && (
          <Banner action={<Button onClick={() => navigate('/app/plan')}>Conhecer planos</Button>}>Seu plano não inclui nomes para pesquisa de publicações. Faça o upgrade para receber publicações automaticamente.</Banner>
        )}
        {data && !data.provider.automatic && (
          <Banner tone="gray">
            A captura automática nos diários oficiais depende de um provedor de publicações contratado pela plataforma. Enquanto isso, use <strong>Importar</strong> na tela de
            Publicações para trazer arquivos CSV/JSON.
          </Banner>
        )}
        {q.isLoading ? null : !data?.items.length ? (
          <EmptyState
            illustration="publications"
            title={tab === 'DIARIO' ? 'Você ainda não cadastrou nomes para receber publicações' : 'Você ainda não cadastrou acessos para intimações eletrônicas'}
            description={tab === 'DIARIO' ? 'Cadastre o nome e a OAB que deseja acompanhar nos diários oficiais.' : 'Informe o nome de pesquisa e os tribunais em que você recebe intimações eletrônicas.'}
            action={
              <Button onClick={() => setForm({ initial: null })} disabled={perms.readOnly || (tab === 'DIARIO' && full)}>
                {tab === 'DIARIO' ? 'Cadastrar nome' : 'Adicionar acesso'}
              </Button>
            }
          />
        ) : (
          <>
            <Table<PublicationSearch>
              selectionScope={tab}
              onBulkComplete={() => qc.invalidateQueries({ queryKey: ['publication-searches'] })}
              bulkActions={perms.readOnly ? [] : [{ label: 'Excluir pesquisas', danger: true, run: row => api.del(`/publication-searches/${row.id}`) }]}
              rowKey={(r) => r.id}
              rows={data.items}
              columns={[
                { key: 'name', header: 'Nome', render: (r) => <><strong>{r.name}</strong><div className="muted" >{r.personKind === 'PF' ? 'Pessoa física' : 'Pessoa jurídica'}{r.homonymRisk ? ' · possui homônimos' : ''}</div></> },
                { key: 'oab', header: 'OAB', width: COLUMN_WIDTH.code, render: (r) => (r.oabNumber ? `${r.oabNumber}/${r.oabUf}` : '—') },
                { key: 'scope', header: tab === 'DIARIO' ? 'Abrangência' : 'Tribunais', render: (r) => (tab === 'DIARIO' ? `${PUBLICATION_SCOPE_LABEL[r.scope]}${r.states.length ? `: ${r.states.join(', ')}` : ''}` : r.courtCodes.join(', ')) },
                { key: 'rec', header: 'Quem recebe', width: COLUMN_WIDTH.person, render: (r) => r.recipientIds.map((id) => name(id)).join(', ') },
                {
                  key: 'status',
                  header: 'Situação', width: COLUMN_WIDTH.status,
                  render: (r) =>
                    !r.isActive ? <Badge>Inativa</Badge> : new Date(r.activeFrom) > new Date() ? <Badge tone="warning">Ativa a partir de {dateTime(r.activeFrom)}</Badge> : <Badge tone="success">Ativa</Badge>,
                },
              ]}
              actions={(r) => (
                <>
                  <IconButton label="Editar" variant="ghost" onClick={() => setForm({ initial: r })} disabled={perms.readOnly} size="icon-sm">
                    <Icon name="edit" size={16} />
                  </IconButton>
                  <IconButton
                    label="Excluir"
                    variant="ghost"
                    disabled={perms.readOnly}
                    onClick={async () => {
                      if (await confirm({ title: 'Excluir pesquisa?', message: 'Você deixará de receber publicações para este nome.', confirmLabel: 'Excluir mesmo assim', danger: true })) del.mutate(r.id);
                    }} size="icon-sm"
                  >
                    <Icon name="delete" size={16} />
                  </IconButton>
                </>
              )}
            />
          </>
        )}
      </SecondarySidebar>
      {form && (
        <SearchFormModal
          kind={tab}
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
