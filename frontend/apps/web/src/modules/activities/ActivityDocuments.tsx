import { Icon, RowActionButton } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { orvyaDocumentFileName, type OrvyaDocumentRef } from '@/components/OrvyaDocumentPicker';
import { openDocument, viewDocument } from '@/modules/documents/openDocument';

/** Abre o documento do Orvya no visualizador; links e tipos que ele não mostra abrem ou baixam como em Documentos. */
export const openLinkedDocument = (d: OrvyaDocumentRef) => {
  if (!viewDocument({ ...d, url: d.url ?? null, canEdit: false })) void openDocument({ ...d, url: d.url ?? null });
};

/**
 * Documentos do Orvya anexados à atividade (17/12/2026): só o vínculo, o arquivo continua em Documentos. Mesmas linhas
 * da lista de anexos (40 px, nome em cinza médio, ícone de 16 px), com a origem abaixo do nome; o × tira o documento da
 * atividade, sem excluí-lo.
 */
export function LinkedDocumentList({
  documents,
  onRemove,
  disabled,
}: {
  documents: OrvyaDocumentRef[];
  onRemove?: (doc: OrvyaDocumentRef) => void;
  disabled?: boolean;
}) {
  if (!documents.length) return null;
  return (
    <ul aria-label="Documentos do Orvya anexados" className="m-0 flex w-full min-w-0 list-none flex-col p-0">
      {documents.map((d) => {
        const name = orvyaDocumentFileName(d);
        return (
          <li
            key={d.id}
            className="group/row flex min-h-10 min-w-0 items-center gap-2 border-b border-border py-1.5 last:border-b-0"
          >
            <button
              type="button"
              disabled={disabled}
              onClick={() => openLinkedDocument(d)}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left disabled:cursor-default"
            >
              <FileTypeIcon fileName={name} size="xs" />
              <span className="flex min-w-0 flex-col">
                <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{d.description}</span>
                <span className="text-xs text-muted-foreground/80 [overflow-wrap:anywhere]">
                  Documento do Orvya{d.kind === 'LINK' ? '' : ` · ${name}`}
                </span>
              </span>
            </button>
            {onRemove && (
              <div className={cn('list-actions flex w-10 shrink-0 justify-end')}>
                <RowActionButton
                  label={`Remover ${d.description} da atividade`}
                  size="icon-sm"
                  disabled={disabled}
                  className="hover:bg-transparent! hover:text-foreground!"
                  onClick={() => onRemove(d)}
                >
                  <Icon name="times" />
                </RowActionButton>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
