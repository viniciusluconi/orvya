import { useState } from 'react';
import { Button, Field, FileDrop } from '@orvya/ui';
import { UPLOAD_LIMITS } from '@orvya/shared';
import { api } from '@/lib/api';
import { OrvyaDocumentPicker, type OrvyaDocumentRef } from '@/components/OrvyaDocumentPicker';
import { LinkedDocumentList } from './ActivityDocuments';
import type { ActivityAttachment } from './api';

/**
 * Anexos escolhidos ao adicionar uma atividade: ficam na lista até salvar e são enviados logo depois
 * que a atividade é criada (a API só aceita anexos de uma atividade existente).
 */
export function PendingAttachmentsField({
  files,
  onChange,
  documents,
  onDocumentsChange,
  disabled,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  /** Documentos do Orvya escolhidos (17/12/2026): vinculados logo depois que a atividade é criada, sem novo envio. */
  documents: OrvyaDocumentRef[];
  onDocumentsChange: (documents: OrvyaDocumentRef[]) => void;
  disabled?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  return (
    <Field label="Anexos">
      <div
        className={disabled ? 'pointer-events-none opacity-60' : undefined}
        aria-disabled={disabled || undefined}
      >
        <FileDrop
          files={files}
          onChange={onChange}
          {...UPLOAD_LIMITS}
          label="Arraste os documentos aqui ou clique para escolher no computador"
        />
        <div className="mt-2 flex flex-col gap-2">
          <Button
            variant="link"
            size="sm"
            className="h-auto self-start px-0"
            disabled={disabled}
            onClick={() => setPicking(true)}
          >
            Escolher dos documentos do Orvya
          </Button>
          <LinkedDocumentList
            documents={documents}
            disabled={disabled}
            onRemove={(doc) => onDocumentsChange(documents.filter((d) => d.id !== doc.id))}
          />
        </div>
      </div>
      <OrvyaDocumentPicker
        open={picking}
        onClose={() => setPicking(false)}
        excludeIds={documents.map((d) => d.id)}
        onPick={(picked) =>
          onDocumentsChange([...documents, ...picked.filter((p) => !documents.some((d) => d.id === p.id))])
        }
      />
    </Field>
  );
}

/** Vincula os documentos do Orvya escolhidos à atividade recém-criada. */
export function linkPendingDocuments(activityId: string, documents: OrvyaDocumentRef[]) {
  return api.post<OrvyaDocumentRef[]>(`/activities/${activityId}/documents`, {
    documentIds: documents.map((d) => d.id),
  });
}

/** Envia os anexos pendentes para a atividade recém-criada. */
export function uploadPendingAttachments(activityId: string, files: File[]) {
  const form = new FormData();
  files.forEach((file) => form.append('files', file));
  return api.upload<ActivityAttachment[]>(`/activities/${activityId}/attachments`, form);
}
