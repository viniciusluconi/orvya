import { useRecordSelection, type RecordBulkAction } from './BulkTable';
import { Button, Checkbox, Icon, IconButton } from '@orvya/ui';
import { FileTypeIcon } from './FileTypeIcon';

/** Lista flexível: nomes longos quebram linha, sem criar uma tabela rolável no modal. */
export function AttachmentList<T extends { id: string; name: string }>({ files, onDownload, onRemove, disabled, bulkActions, onBulkComplete, selectionScope }: {
  files: T[];
  onDownload: (file: T) => void;
  onRemove?: (file: T) => void;
  disabled?: boolean;
  bulkActions?: RecordBulkAction<T>[];
  onBulkComplete?: () => unknown;
  selectionScope?: unknown;
}) {
  const selection = useRecordSelection({ rows: files, rowKey: row => row.id, scope: selectionScope, onComplete: onBulkComplete, actions: bulkActions ?? [], disabled });
  if (!files.length) return null;
  return <>
    {!!bulkActions?.length && <>{selection.bar}<div className="mb-2">{selection.pageCheckbox}</div></>}
    <ul aria-label="Documentos anexados" className="m-0 flex w-full min-w-0 list-none flex-col p-0">
    {files.map((file) => <li key={file.id} className="group/row flex min-w-0 items-center gap-2 border-b border-border px-[var(--size-list-inset)] py-1 focus-within:bg-list-hover hover:bg-list-hover">
      {!!bulkActions?.length && <Checkbox size="lg" aria-label={`Selecionar ${file.name}`} checked={selection.selected.includes(file.id)} disabled={disabled || selection.busy} onCheckedChange={checked => selection.toggle(file, checked === true)} />}
      <Button variant="ghost" disabled={disabled || selection.busy} className="h-auto min-h-8 min-w-0 flex-1 justify-start px-2 py-1 text-left font-normal whitespace-normal hover:bg-transparent" onClick={() => onDownload(file)}>
        <FileTypeIcon fileName={file.name} /><span className="min-w-0 [overflow-wrap:anywhere]">{file.name}</span>
      </Button>
      {onRemove && <div className="list-actions pointer-events-none flex w-10 shrink-0 justify-end pr-1 opacity-0 transition-opacity group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100 max-md:pointer-events-auto max-md:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100">
        <IconButton label={`Excluir ${file.name}`} size="icon-sm" disabled={disabled || selection.busy} onClick={() => onRemove(file)}><Icon name="delete" /></IconButton>
      </div>}
    </li>)}
  </ul></>;
}
