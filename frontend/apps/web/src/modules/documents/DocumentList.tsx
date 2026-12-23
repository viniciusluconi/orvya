import { Link } from 'react-router-dom';
import { BulkTable } from '@/components/BulkTable';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { Badge, COLUMN_WIDTH, Icon, IconButton, Sub, Tooltip } from '@orvya/ui';
import { DOCUMENT_KIND_LABEL } from '@orvya/shared';
import { bytes, date, dateTime } from '@/lib/format';
import type { DocumentItem } from './types';

const KIND_ICON = {
  FILE: <Icon name="file-alt" size="md" />,
  LINK: <Icon name="link" size="md" />,
  STANDARD: <Icon name="file-edit" size="md" />,
};
/** Ícone pela extensão do arquivo, para arquivos e documentos padrão; o padrão em HTML usa o PDF que o download gera. */
function DocumentIcon({ d }: { d: DocumentItem }) {
  const fileName =
    d.kind === 'LINK' ? null : (d.fileName ?? (d.kind === 'STANDARD' ? 'documento.pdf' : null));
  return fileName ? <FileTypeIcon fileName={fileName} /> : KIND_ICON[d.kind];
}

type DocumentListProps = Omit<
  Parameters<typeof BulkTable<DocumentItem>>[0],
  'columns' | 'rowKey' | 'actions' | 'onRowClick'
> & {
  memberName: (id: string) => string;
  onOpen: (document: DocumentItem) => unknown;
  onDownload?: (document: DocumentItem) => unknown;
  onEdit?: (document: DocumentItem) => unknown;
  onDelete?: (document: DocumentItem) => unknown;
  canManage?: (document: DocumentItem) => boolean;
};

/** Lista comum à página de documentos e aos documentos vinculados a um processo. */
export function DocumentList({
  memberName,
  onOpen,
  onDownload = onOpen,
  onEdit,
  onDelete,
  canManage = (d) => d.canEdit,
  ...props
}: DocumentListProps) {
  return (
    <BulkTable<DocumentItem>
      {...props}
      rowKey={(d) => d.id}
      onRowClick={(d) => {
        void onOpen(d);
      }}
      // Descrição e Processo/cliente sem largura fixa: as duas dividem o espaço que sobra conforme o texto de cada uma, e o
      // título do processo não quebra em várias linhas enquanto a descrição sobra (também na aba Documentos do processo,
      // onde a coluna repete o mesmo processo).
      columns={[
        {
          key: 'kind',
          header: 'Tipo',
          width: 60,
          render: (d) => (
            <Tooltip content={DOCUMENT_KIND_LABEL[d.kind]}>
              <span role="img" aria-label={DOCUMENT_KIND_LABEL[d.kind]} style={{ display: 'inline-flex' }}>
                <DocumentIcon d={d} />
              </span>
            </Tooltip>
          ),
        },
        {
          key: 'desc',
          header: 'Descrição',
          render: (d) => (
            <>
              {/* Título em azul, como os nomes clicáveis das listas (a linha abre o documento). */}
              <span className="font-medium text-primary">{d.description}</span>
              <Sub>
                {d.kind === 'FILE'
                  ? `${d.fileName ?? ''}${d.sizeBytes ? ` · ${bytes(d.sizeBytes)}` : ''}`
                  : d.kind === 'LINK'
                    ? d.url
                    : d.template
                      ? `Modelo: ${d.template.title}`
                      : 'Documento padrão'}
              </Sub>
              {d.shareWithClient && (
                <div className="mt-1.5">
                  <Badge tone={d.clientCanView === false ? 'warning' : 'info'} wrap>
                    {d.clientCanView === false
                      ? 'Compartilhado, mas nenhum cliente vê'
                      : 'Compartilhado com o cliente'}
                  </Badge>
                </div>
              )}
            </>
          ),
        },
        {
          key: 'link',
          width: '28%',
          header: 'Processo/cliente',
          render: (d) => (
            <>
              {d.matter ? (
                // Processo no cinza escuro do texto e sem negrito: o destaque azul fica no título do documento (a regra geral
                // das células pinta os links de azul em 600, por isso o `!`).
                <Link
                  to={`/app/matters/${d.matter.id}`}
                  className="font-normal! text-foreground! hover:underline"
                >
                  {d.matter.title}
                </Link>
              ) : (
                (d.consultation?.subject ?? '—')
              )}
              <Sub>{d.contact?.name ?? ''}</Sub>
            </>
          ),
        },
        {
          key: 'resp',
          header: 'Responsável',
          width: COLUMN_WIDTH.person,
          render: (d) => memberName(d.responsibleId),
        },
        {
          key: 'updated',
          header: 'Última edição',
          width: COLUMN_WIDTH.date,
          render: (d) => (
            <Tooltip content={dateTime(d.updatedAt)}>
              <span>{date(d.updatedAt)}</span>
            </Tooltip>
          ),
        },
      ]}
      actions={(d) => (
        <>
          <IconButton
            label={d.kind === 'LINK' ? 'Abrir link' : 'Baixar'}
            variant="ghost"
            onClick={() => {
              void onDownload(d);
            }}
            size="icon-sm"
          >
            <Icon name={d.kind === 'LINK' ? 'external-link' : 'download'} />
          </IconButton>
          {canManage(d) && (
            <>
              {onEdit && (
                <IconButton
                  label="Editar"
                  variant="ghost"
                  onClick={() => {
                    void onEdit(d);
                  }}
                  size="icon-sm"
                >
                  <Icon name="edit" />
                </IconButton>
              )}
              {onDelete && (
                <IconButton
                  label="Excluir"
                  variant="ghost"
                  onClick={() => {
                    void onDelete(d);
                  }}
                  size="icon-sm"
                >
                  <Icon name="trash-alt" />
                </IconButton>
              )}
            </>
          )}
        </>
      )}
    />
  );
}
