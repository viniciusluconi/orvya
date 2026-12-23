import type { ReactNode } from 'react';
import { useRecordSelection, type RecordBulkAction } from './BulkTable';
import { Button, Checkbox, Icon, RowActionButton, rowActionsClass } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { FileTypeIcon } from './FileTypeIcon';

/** Lista flexível: nomes longos quebram linha, sem criar uma tabela rolável no modal. */
export function AttachmentList<T extends { id: string; name: string }>({
  files,
  onDownload,
  onOpen,
  onRemove,
  disabled,
  bulkActions,
  onBulkComplete,
  selectionScope,
  headerAction,
  plain = false,
}: {
  files: T[];
  onDownload: (file: T) => void;
  /**
   * Abre o arquivo (no visualizador de documentos em tela cheia): com ele, o clique no nome abre e o download vai para o
   * botão "Baixar" da linha; sem ele, o clique no nome baixa, como antes.
   */
  onOpen?: (file: T) => void;
  onRemove?: (file: T) => void;
  disabled?: boolean;
  bulkActions?: RecordBulkAction<T>[];
  onBulkComplete?: () => unknown;
  selectionScope?: unknown;
  /** Ação à direita da linha do "Selecionar todos desta página" (ex.: o botão de adicionar documentos). */
  headerAction?: ReactNode;
  /**
   * Linhas sem fundo no hover e com o nome do arquivo encostado nas bordas da lista, em cinza médio, com o ícone do tipo
   * em 16 px e 8 px até o nome (documentos da atividade).
   */
  plain?: boolean;
}) {
  const selection = useRecordSelection({
    rows: files,
    rowKey: (row) => row.id,
    scope: selectionScope,
    onComplete: onBulkComplete,
    actions: bulkActions ?? [],
    disabled,
  });
  if (!files.length) return null;
  return (
    <>
      {!!bulkActions?.length && selection.bar}
      {(!!bulkActions?.length || headerAction) && (
        <div className="mb-2 flex min-w-0 items-center gap-2">
          {!!bulkActions?.length && selection.pageCheckbox}
          {headerAction && <div className="ml-auto flex shrink-0 items-center pr-1">{headerAction}</div>}
        </div>
      )}
      <ul aria-label="Documentos anexados" className="m-0 flex w-full min-w-0 list-none flex-col p-0">
        {files.map((file) => (
          <li
            key={file.id}
            {...(bulkActions?.length ? selection.rowProps(file) : undefined)}
            className={cn(
              'group/row flex min-w-0 items-center gap-2 border-b border-border',
              plain
                ? 'min-h-10 px-0 py-1.5 last:border-b-0'
                : 'px-[var(--size-list-inset)] py-1 focus-within:bg-list-hover hover:bg-list-hover',
            )}
          >
            {!!bulkActions?.length && (
              <Checkbox
                aria-label={`Selecionar ${file.name}`}
                checked={selection.selected.includes(file.id)}
                disabled={disabled || selection.busy}
                onCheckedChange={(checked) => selection.toggle(file, checked === true)}
              />
            )}
            <Button
              variant="ghost"
              data-file-link
              disabled={disabled || selection.busy}
              className={cn(
                'h-auto min-h-8 min-w-0 flex-1 justify-start py-1 text-left font-normal whitespace-normal hover:bg-transparent',
                plain ? 'gap-2! px-0 text-muted-foreground!' : 'px-2',
              )}
              onClick={() => (onOpen ? onOpen(file) : onDownload(file))}
            >
              <FileTypeIcon fileName={file.name} size={plain ? 'xs' : 'md'} />
              <span className="min-w-0 [overflow-wrap:anywhere]">{file.name}</span>
            </Button>
            {/* Na lista `plain`, a lixeira fica sempre visível, em vermelho (o hover num vermelho um pouco mais claro, sem fundo). */}
            {(onRemove || onOpen) && (
              <div
                className={cn(
                  'flex shrink-0 justify-end',
                  onRemove && onOpen ? 'w-20' : 'w-10',
                  plain ? 'list-actions' : cn(rowActionsClass, 'pr-1'),
                )}
              >
                {onOpen && (
                  <RowActionButton
                    label={`Baixar ${file.name}`}
                    size="icon-sm"
                    disabled={disabled || selection.busy}
                    className={plain ? 'hover:bg-transparent! hover:text-foreground!' : undefined}
                    onClick={() => onDownload(file)}
                  >
                    <Icon name="download" />
                  </RowActionButton>
                )}
                {onRemove && (
                  <RowActionButton
                    label={`Excluir ${file.name}`}
                    size="icon-sm"
                    disabled={disabled || selection.busy}
                    className={
                      plain ? 'text-destructive! hover:bg-transparent! hover:text-destructive/80!' : undefined
                    }
                    onClick={() => onRemove(file)}
                  >
                    <Icon name="trash-alt" />
                  </RowActionButton>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
