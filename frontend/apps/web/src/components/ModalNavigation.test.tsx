import { StrictMode, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Modal } from '@orvya/ui';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogCancel,
} from '@orvya/ui/shadcn/alert-dialog';
import { Dialog, DialogTrigger, DialogContent, DialogTitle, DialogClose } from '@orvya/ui/shadcn/dialog';

afterEach(cleanup);

function Flow() {
  const [parent, setParent] = useState(true);
  const [child, setChild] = useState(false);
  const [confirm, setConfirm] = useState(false);
  return (
    <Modal open={parent} onClose={() => setParent(false)} title="Primeiro">
      <input aria-label="Rascunho" defaultValue="" />
      <button onClick={() => setChild(true)}>Próximo</button>
      <Modal open={child} onClose={() => setChild(false)} title="Segundo" placement="drawer">
        <button onClick={() => setConfirm(true)}>Confirmar</button>
        <button onClick={() => setChild(false)}>Voltar</button>
        <AlertDialog open={confirm} onOpenChange={setConfirm}>
          <AlertDialogContent aria-describedby={undefined}>
            <AlertDialogTitle>Confirmação</AlertDialogTitle>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
          </AlertDialogContent>
        </AlertDialog>
      </Modal>
    </Modal>
  );
}

function expectOnly(name: string, role = 'dialog') {
  const content = screen.getByRole(role, { name });
  expect(content).toBeTruthy();
  expect(screen.queryAllByRole('dialog').length + screen.queryAllByRole('alertdialog').length).toBe(1);
  expect(document.querySelectorAll('[data-slot$="-overlay"]').length).toBe(1);
  // Fundo e painel têm o mesmo z-index: o painel precisa vir depois no DOM.
  const overlay = document.querySelector('[data-slot$="-overlay"]')!;
  expect(overlay.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

describe('navegação entre modais', () => {
  it('mostra uma camada por vez e restaura rascunho e foco ao voltar por três níveis', async () => {
    render(
      <StrictMode>
        <Flow />
      </StrictMode>,
    );
    expectOnly('Primeiro');
    fireEvent.change(screen.getByLabelText('Rascunho'), { target: { value: 'Não perder' } });
    screen.getByText('Próximo').focus();
    fireEvent.click(screen.getByText('Próximo'));
    expectOnly('Segundo');
    screen.getByText('Confirmar').focus();
    fireEvent.click(screen.getByText('Confirmar'));
    expectOnly('Confirmação', 'alertdialog');
    fireEvent.click(screen.getByText('Cancelar'));
    expectOnly('Segundo');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText('Confirmar')));
    fireEvent.click(screen.getByText('Voltar'));
    expectOnly('Primeiro');
    expect((screen.getByLabelText('Rascunho') as HTMLInputElement).value).toBe('Não perder');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText('Próximo')));
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.body.style.pointerEvents).not.toBe('none'));
  });

  it('Escape fecha apenas o modal atual e reabre o anterior', () => {
    render(<Flow />);
    fireEvent.click(screen.getByText('Próximo'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expectOnly('Primeiro');
  });

  it('suporta diálogos não controlados e limpa a pilha ao desmontar', () => {
    const view = render(
      <>
        <Dialog defaultOpen>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Base</DialogTitle>
          </DialogContent>
        </Dialog>
        <Dialog>
          <DialogTrigger>Abrir outro</DialogTrigger>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Outro</DialogTitle>
            <DialogClose>Retornar</DialogClose>
          </DialogContent>
        </Dialog>
      </>,
    );
    fireEvent.click(screen.getByText('Abrir outro'));
    expectOnly('Outro');
    fireEvent.click(screen.getByText('Retornar'));
    expectOnly('Base');
    view.unmount();
    render(<Flow />);
    expectOnly('Primeiro');
  });
});

it('a confirmação global permite continuar editando ou descartar sem reabrir um modal encerrado', async () => {
  function Guarded() {
    const [open, setOpen] = useState(true);
    const [confirmation, setConfirmation] = useState(false);
    const [resolve, setResolve] = useState<((value: 'allow' | 'keep-editing') => void) | null>(null);
    const answer = (value: 'allow' | 'keep-editing') => {
      setConfirmation(false);
      resolve?.(value);
    };
    return (
      <>
        <Modal
          open={open}
          title="Edição"
          onClose={() => setOpen(false)}
          requestClose={() =>
            new Promise((resolve) => {
              setResolve(() => resolve);
              setConfirmation(true);
            })
          }
        >
          <input aria-label="Descrição" defaultValue="Rascunho" />
        </Modal>
        <AlertDialog
          open={confirmation}
          onOpenChange={(next) => {
            if (!next) answer('keep-editing');
          }}
        >
          <AlertDialogContent aria-describedby={undefined}>
            <AlertDialogTitle>Descartar alterações?</AlertDialogTitle>
            <button onClick={() => answer('keep-editing')}>Continuar editando</button>
            <button onClick={() => answer('allow')}>Descartar</button>
          </AlertDialogContent>
        </AlertDialog>
      </>
    );
  }
  render(<Guarded />);
  fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
  expectOnly('Descartar alterações?', 'alertdialog');
  fireEvent.click(screen.getByText('Continuar editando'));
  expectOnly('Edição');
  expect((screen.getByLabelText('Descrição') as HTMLInputElement).value).toBe('Rascunho');
  await waitFor(() => expect(screen.getByRole('dialog', { name: 'Edição' })).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
  expectOnly('Descartar alterações?', 'alertdialog');
  fireEvent.click(screen.getByText('Descartar'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await waitFor(() => expect(document.body.style.pointerEvents).not.toBe('none'));
});
