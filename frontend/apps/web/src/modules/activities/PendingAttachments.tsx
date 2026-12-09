import { Field, FileDrop } from '@orvya/ui';
import { UPLOAD_LIMITS } from '@orvya/shared';
import { api } from '@/lib/api';
import type { ActivityAttachment } from './api';

/**
 * Anexos escolhidos ao adicionar uma atividade: ficam na lista até salvar e são enviados logo depois
 * que a atividade é criada (a API só aceita anexos de uma atividade existente).
 */
export function PendingAttachmentsField({
  files,
  onChange,
  disabled,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  disabled?: boolean;
}) {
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
      </div>
    </Field>
  );
}

/** Envia os anexos pendentes para a atividade recém-criada. */
export function uploadPendingAttachments(activityId: string, files: File[]) {
  const form = new FormData();
  files.forEach((file) => form.append('files', file));
  return api.upload<ActivityAttachment[]>(`/activities/${activityId}/attachments`, form);
}
