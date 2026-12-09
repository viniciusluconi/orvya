import { useEffect } from 'react';
import { useToast, useConfirm, Button } from '@orvya/ui';

// Every preview is already wrapped in <FeedbackProvider> (cfg.provider), the
// same root wrapper the app uses; these stories fire its toast/confirm APIs.
const STAY = 10 * 60 * 1000;

export const Toasts = () => {
  const toast = useToast();
  useEffect(() => {
    // Fire after the provider's <Toaster> has subscribed (effects run child-first).
    const t = setTimeout(() => {
      toast.success('O contato foi excluído.', {
        id: 't1',
        action: { label: 'Desfazer', onClick: () => undefined },
        duration: STAY,
      });
      toast.info('Os processos selecionados estão sendo encerrados.', { id: 't2', duration: STAY });
      toast.warning('Revise os dados antes de continuar.', { id: 't3', duration: STAY });
      toast.error('Revise os campos indicados.', { id: 't4', duration: STAY });
    }, 100);
    return () => clearTimeout(t);
  }, [toast]);
  return <div style={{ height: 420 }} />;
};

export const Confirm = () => {
  const confirm = useConfirm();
  useEffect(() => {
    void confirm({
      title: 'Deseja excluir este processo?',
      message: 'Esta ação não pode ser desfeita.',
      confirmLabel: 'Excluir mesmo assim',
      danger: true,
    });
  }, [confirm]);
  return <Button variant="outline">Confirmação</Button>;
};

export const TypeToConfirm = () => {
  const confirm = useConfirm();
  useEffect(() => {
    void confirm({
      title: 'Excluir escritório?',
      typeToConfirm: 'Silva & Associados',
      danger: true,
      confirmLabel: 'Excluir',
    });
  }, [confirm]);
  return <Button variant="outline">Digite para confirmar</Button>;
};
