import { BulkTable as Table } from '@/components/BulkTable';
import { Link } from 'react-router-dom';
import { ErrorCard } from '@/components/ErrorCard';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { ACTIVITY_TITLE_TYPES, type ActivityTitleItem, type ActivityTitleType } from '@orvya/shared';
import {
  Icon,
  Button,
  EmptyState,
  IconButton,
  SecondarySidebar,
  useConfirm,
  useToast,
  COLUMN_WIDTH,
  type IconName,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { TitleItemModal } from '../activities/TitleItemModal';
import { titleItemsKey, titleItemsPath, useTitleItems } from '../activities/title-items';

const LABELS: Record<ActivityTitleType, string> = {
  TASK: 'Tarefas',
  EVENT: 'Eventos',
  DEADLINE: 'Prazos',
  HEARING: 'Audiências',
};
const TITLE_ICONS: Record<ActivityTitleType, IconName> = {
  TASK: 'tasks',
  EVENT: 'calendar-alt',
  DEADLINE: 'clock',
  HEARING: 'gavel',
};
const SLUGS: Record<ActivityTitleType, string> = {
  TASK: 'tasks',
  EVENT: 'events',
  DEADLINE: 'deadlines',
  HEARING: 'hearings',
};

export default function TablesTab() {
  const params = useParams();
  const type = ACTIVITY_TITLE_TYPES.find((kind) => SLUGS[kind] === params['*']) ?? 'EVENT';
  return (
    <SecondarySidebar<ActivityTitleType>
      value={type}
      renderLink={(item, props, content) => (
        <Link to={`/app/config/tables/${SLUGS[item.key]}`} {...props}>
          {content}
        </Link>
      )}
      ariaLabel="Tabelas de títulos"
      items={ACTIVITY_TITLE_TYPES.map((key) => ({
        key,
        label: LABELS[key],
        icon: <Icon name={TITLE_ICONS[key]} />,
      }))}
    >
      <TitleItemsTable key={type} type={type} />
    </SecondarySidebar>
  );
}

function TitleItemsTable({ type }: { type: ActivityTitleType }) {
  const items = useTitleItems(type);
  const [modal, setModal] = useState<ActivityTitleItem | 'new' | null>(null);
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`${titleItemsPath(type)}/${id}`),
    onMutate: () => toast.loading('Excluindo item…'),
    onSuccess: (_r, _v, toastId) => {
      qc.invalidateQueries({ queryKey: titleItemsKey(type) });
      toast.success('Item excluído.', { id: toastId });
    },
    onError: (error, _v, toastId) => toast.error(errorMessage(error), { id: toastId }),
  });
  return (
    <>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <Button icon={<Icon name="plus" />} onClick={() => setModal('new')}>
          Cadastrar item
        </Button>
      </div>
      {items.isError ? (
        <ErrorCard error={items.error} onRetry={() => items.refetch()} />
      ) : (
        <Table<ActivityTitleItem>
          selectionScope={type}
          onBulkComplete={() => qc.invalidateQueries({ queryKey: titleItemsKey(type) })}
          bulkActions={[
            {
              label: 'Excluir itens',
              one: 'Excluir item',
              danger: true,
              confirmation: 'Os títulos das atividades já salvas serão preservados.',
              run: (row) => api.del(`${titleItemsPath(type)}/${row.id}`),
            },
          ]}
          caption={`Títulos de ${LABELS[type].toLocaleLowerCase('pt-BR')}`}
          rows={items.data ?? []}
          loading={items.isLoading || items.isPlaceholderData}
          rowKey={(item) => item.id}
          onRowClick={setModal}
          columns={[
            {
              key: 'name',
              header: 'Título',
              width: COLUMN_WIDTH.primary,
              render: (item) => <span className="font-medium">{item.name}</span>,
            },
            {
              key: 'defaultDescription',
              header: 'Observação padrão',
              render: (item) => (
                <span className="line-clamp-2 whitespace-pre-line text-muted-foreground">
                  {item.defaultDescription || '—'}
                </span>
              ),
            },
          ]}
          actions={(item) => (
            <>
              <IconButton label="Editar item" variant="ghost" onClick={() => setModal(item)} size="icon-sm">
                <Icon name="edit" />
              </IconButton>
              <IconButton
                label="Excluir item"
                variant="ghost"
                disabled={remove.isPending}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Excluir item',
                      message: `Excluir “${item.name}” da tabela de ${LABELS[type].toLocaleLowerCase('pt-BR')}? Os títulos das atividades já salvas serão preservados.`,
                      confirmLabel: 'Excluir',
                      danger: true,
                    })
                  )
                    remove.mutate(item.id);
                }}
                size="icon-sm"
              >
                <Icon name="trash-alt" />
              </IconButton>
            </>
          )}
          empty={
            <EmptyState
              compact
              illustration="settings"
              title="Nenhum item cadastrado"
              description={`Cadastre os títulos que poderão ser selecionados em ${LABELS[type].toLocaleLowerCase('pt-BR')}.`}
            />
          }
        />
      )}
      {modal && (
        <TitleItemModal
          type={type}
          item={modal === 'new' ? undefined : modal}
          onClose={() => setModal(null)}
        />
      )}
    </>
  );
}
