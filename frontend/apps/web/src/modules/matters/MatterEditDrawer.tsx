import { useEffect, useState } from 'react';
import { Modal, ModalActions } from '@orvya/ui';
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
  // O título acompanha o card editado: no extrajudicial, o assunto se chama descrição.
  const groupTitle =
    session.group === 'notes' && session.matter.type === 'CASE' ? 'Descrição e observações' : group.title;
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
      // Modal centralizado (27/11/2026), como as demais edições; no celular, a tela inteira.
      placement={mobile ? 'screen' : 'center'}
      size={mobile ? undefined : 'wide'}
      title={`Editar ${groupTitle.toLowerCase()}`}
      description={session.matter.title}
      onClose={() => {
        void close();
      }}
      footer={
        <ModalActions
          onCancel={() => {
            void close();
          }}
          cancelDisabled={busy}
          confirmLabel="Salvar alterações"
          form={formId}
          loading={busy}
        />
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
