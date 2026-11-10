import { useEffect, useState } from 'react';
import { Button, Modal } from '@orvya/ui';
import { draftRegistry, useConfirm } from '@orvya/ui';
import { useMediaQuery } from './useMediaQuery';
import MatterFormPage from './MatterFormPage';
import { MATTER_EDIT_GROUPS, type MatterEditGroup } from './matterEditing';
import type { MatterDetail } from './types';

export interface MatterEditSession {
  matter: MatterDetail;
  group: MatterEditGroup;
}
export function MatterEditDrawer({
  session,
  onClose,
  onSaved,
}: {
  session: MatterEditSession;
  onClose: () => void;
  onSaved: (matter: MatterDetail) => void;
}) {
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  const mobile = useMediaQuery('(max-width: 767px)');
  const group = MATTER_EDIT_GROUPS[session.group];
  const formId = `matter-edit-${session.matter.id}`;
  useEffect(() => {
    setBusy(false);
  }, [session]);
  const close = async () => {
    if (busy) return;
    if (await draftRegistry.requestExit(confirm)) onClose();
  };
  return (
    <Modal
      open
      placement={mobile ? 'screen' : 'drawer'}
      width={720}
      title={`Editar ${group.title.toLowerCase()}`}
      description={session.matter.title}
      onClose={() => {
        void close();
      }}
      footer={
        <>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              void close();
            }}
          >
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={busy}>
            Salvar alterações
          </Button>
        </>
      }
    >
      <MatterFormPage
        inline
        hideActions
        fields={group.fields}
        initialMatter={session.matter}
        formId={formId}
        onSubmittingChange={setBusy}
        onCancel={onClose}
        onSaved={onSaved}
      />
    </Modal>
  );
}
