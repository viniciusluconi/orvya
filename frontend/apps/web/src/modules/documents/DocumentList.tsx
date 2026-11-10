import { Link } from 'react-router-dom';
import { BulkTable } from '@/components/BulkTable';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { COLUMN_WIDTH, Icon, IconButton, Sub, Tooltip } from '@orvya/ui';
import { DOCUMENT_KIND_LABEL } from '@orvya/shared';
import { bytes, date, dateTime } from '@/lib/format';
import type { DocumentItem } from './types';

const KIND_ICON = { FILE: <Icon name="description" size={18} />, LINK: <Icon name="link" size={18} />, STANDARD: <Icon name="edit_document" size={18} /> };
/** Ícone pela extensão do arquivo, para arquivos e documentos padrão; o padrão em HTML usa o PDF que o download gera. */
function DocumentIcon({ d }: { d: DocumentItem }) {
  const fileName = d.kind === 'LINK' ? null : d.fileName ?? (d.kind === 'STANDARD' ? 'documento.pdf' : null);
  return fileName ? <FileTypeIcon fileName={fileName} /> : KIND_ICON[d.kind];
}

type DocumentListProps = Omit<Parameters<typeof BulkTable<DocumentItem>>[0], 'columns' | 'rowKey' | 'actions' | 'onRowClick'> & {
  memberName: (id: string) => string;
  onOpen: (document: DocumentItem) => unknown;
  onDownload?: (document: DocumentItem) => unknown;
  onEdit?: (document: DocumentItem) => unknown;
  onSignature?: (document: DocumentItem) => unknown;
  onDelete?: (document: DocumentItem) => unknown;
  canManage?: (document: DocumentItem) => boolean;
};

/** Lista comum à página de documentos e aos documentos vinculados a um processo. */
export function DocumentList({ memberName, onOpen, onDownload = onOpen, onEdit, onSignature, onDelete, canManage = d => d.canEdit, ...props }: DocumentListProps) {
  return (
    <BulkTable<DocumentItem>
      {...props}
      rowKey={d => d.id}
      onRowClick={d => { void onOpen(d); }}
      columns={[
        { key: 'kind', header: 'Tipo', width: 60, render: (d) => <Tooltip content={DOCUMENT_KIND_LABEL[d.kind]}><span role="img" aria-label={DOCUMENT_KIND_LABEL[d.kind]} style={{ display: 'inline-flex' }}><DocumentIcon d={d} /></span></Tooltip> },
        {
          key: 'desc',
          header: 'Descrição', width: COLUMN_WIDTH.primary,
          render: (d) => (
            <>
              <span>{d.description}</span>
              <Sub>{d.kind === 'FILE' ? `${d.fileName ?? ''}${d.sizeBytes ? ` · ${bytes(d.sizeBytes)}` : ''}` : d.kind === 'LINK' ? d.url : d.template ? `Modelo: ${d.template.title}` : 'Documento padrão'}</Sub>
            </>
          ),
        },
        { key: 'link', header: 'Processo/Cliente', render: (d) => <>{d.matter ? <Link to={`/app/matters/${d.matter.id}`} className="text-primary-text hover:underline">{d.matter.title}</Link> : d.consultation?.subject ?? '—'}<Sub>{d.contact?.name ?? ''}</Sub></> },
        { key: 'resp', header: 'Responsável', width: COLUMN_WIDTH.person, render: (d) => memberName(d.responsibleId) },
        { key: 'updated', header: 'Última edição', width: COLUMN_WIDTH.dateTime, render: (d) => <Tooltip content={dateTime(d.updatedAt)}><span>{date(d.updatedAt)}</span></Tooltip> },
      ]}
      actions={d => (
        <>
          <IconButton label={d.kind === 'LINK' ? 'Abrir link' : 'Baixar'} variant="ghost" onClick={() => { void onDownload(d); }} size="icon-sm">
            <Icon name={d.kind === 'LINK' ? 'open_in_new' : 'download'} size={16} />
          </IconButton>
          {canManage(d) && (
            <>
              {onSignature && <IconButton label="Enviar para assinatura" variant="ghost" disabled={!/\.(pdf|docx)$/i.test(d.fileName ?? '')} onClick={() => { void onSignature(d); }} size="icon-sm"><Icon name="signature" size={16} /></IconButton>}
              {onEdit && <IconButton label="Editar" variant="ghost" onClick={() => { void onEdit(d); }} size="icon-sm"><Icon name="edit" size={16} /></IconButton>}
              {onDelete && <IconButton label="Excluir" variant="ghost" onClick={() => { void onDelete(d); }} size="icon-sm"><Icon name="delete" size={16} /></IconButton>}
            </>
          )}
        </>
      )}
    />
  );
}
