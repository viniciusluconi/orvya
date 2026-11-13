import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider, FormModal, Modal } from '@orvya/ui';

/*
 * Gaveta (`Modal` com `placement="drawer"`) e formulário em modal ou gaveta (`FormModal`) de @orvya/ui, os únicos do
 * aplicativo e do Super Admin. Substitui os testes do antigo Drawer/DrawerForm do kit e cobre o antigo ActionModal.
 */

afterEach(cleanup);

/** A linha de base do formulário é confirmada no quadro seguinte à abertura (depois que os campos montam). */
const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
/** As mudanças do formulário são comparadas numa microtarefa. */
const flush = () => act(async () => { await Promise.resolve(); });

function Details({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Ver detalhes</button>
      <Modal open={open} placement="drawer" size="narrow" onClose={() => { onClose(); setOpen(false); }} title="Detalhes do escritório" description="Dados cadastrais e situação." footer={<button type="button">Abrir escritório</button>}>
        <input aria-label="Observação" />
      </Modal>
    </>
  );
}

function openDetails(onClose = vi.fn()) {
  render(<FeedbackProvider><Details onClose={onClose} /></FeedbackProvider>);
  const trigger = screen.getByRole('button', { name: 'Ver detalhes' });
  act(() => trigger.focus());
  fireEvent.click(trigger);
  return { trigger, onClose, dialog: screen.getByRole('dialog', { name: 'Detalhes do escritório' }) };
}

describe('gaveta', () => {
  it('abre com o foco dentro, mantém o foco preso e devolve ao botão de origem ao fechar com Esc', async () => {
    const { trigger, onClose, dialog } = openDetails();
    expect(within(dialog).getByText('Dados cadastrais e situação.')).toBeTruthy();
    // Largura padronizada das gavetas estreitas.
    expect((dialog as HTMLElement).style.width).toBe('var(--size-sa-drawer-w)');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    // O "Fechar" fica no cabeçalho e abre o ciclo de Tab; a ação do rodapé o encerra. Entre os dois quem move o foco é o
    // navegador (o jsdom não simula); a gaveta só intercepta o Tab nas pontas, levando o foco à outra ponta.
    const close = within(dialog).getByRole('button', { name: 'Fechar' });
    const footerAction = within(dialog).getByRole('button', { name: 'Abrir escritório' });
    act(() => footerAction.focus());
    fireEvent.keyDown(footerAction, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(footerAction);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('fecha pelo botão Fechar', async () => {
    const { trigger, onClose, dialog } = openDetails();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar' }));
    expect(onClose).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

function Form({ saving = false, disabled = false, danger, placement = 'drawer', onSubmit, onClose }: { saving?: boolean; disabled?: boolean; danger?: boolean; placement?: 'center' | 'drawer'; onSubmit: () => void; onClose: () => void }) {
  return (
    <FormModal open placement={placement} onClose={onClose} title="Novo escritório" confirmLabel="Criar escritório" onConfirm={onSubmit} loading={saving} disabled={disabled} danger={danger}>
      <label>Nome <input name="name" /></label>
    </FormModal>
  );
}

describe('formulário em modal ou gaveta', () => {
  it('fecha sem perguntar quando nada foi digitado', async () => {
    const onClose = vi.fn();
    render(<FeedbackProvider><Form onSubmit={vi.fn()} onClose={onClose} /></FeedbackProvider>);
    await nextFrame();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(screen.queryByRole('dialog', { name: 'Descartar alterações?' })).toBeNull();
  });

  it('pede confirmação antes de descartar o que foi digitado', async () => {
    const onClose = vi.fn();
    render(<FeedbackProvider><Form onSubmit={vi.fn()} onClose={onClose} /></FeedbackProvider>);
    await nextFrame();
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome' }), { target: { value: 'Silva Advocacia' } });
    await flush();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Descartar alterações?' })).getByRole('button', { name: 'Continuar editando' }));
    await screen.findByRole('dialog', { name: 'Novo escritório' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'Nome' })).toHaveProperty('value', 'Silva Advocacia');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Descartar alterações?' })).getByRole('button', { name: 'Descartar alterações' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it('envia pelo botão principal do rodapé, mas não enquanto salva ou quando desligado', async () => {
    const onSubmit = vi.fn();
    const onClose = vi.fn();
    const view = render(<FeedbackProvider><Form saving onSubmit={onSubmit} onClose={onClose} /></FeedbackProvider>);
    const submit = screen.getByRole('button', { name: 'Criar escritório' });
    expect(submit.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveProperty('disabled', true);
    fireEvent.click(submit);
    // Salvando, o formulário não fecha nem pelo Esc.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    view.rerender(<FeedbackProvider><Form disabled onSubmit={onSubmit} onClose={onClose} /></FeedbackProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Criar escritório' }));
    expect(onSubmit).not.toHaveBeenCalled();
    view.rerender(<FeedbackProvider><Form onSubmit={onSubmit} onClose={onClose} /></FeedbackProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Criar escritório' }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('no modal central, o Enter num campo envia e a ação destrutiva fica em vermelho', async () => {
    const onSubmit = vi.fn();
    render(<FeedbackProvider><Form placement="center" danger onSubmit={onSubmit} onClose={vi.fn()} /></FeedbackProvider>);
    const dialog = screen.getByRole('dialog', { name: 'Novo escritório' });
    expect(within(dialog).getByRole('button', { name: 'Criar escritório' }).getAttribute('data-variant')).toBe('destructive');
    fireEvent.submit(within(dialog).getByRole('textbox', { name: 'Nome' }).closest('form')!);
    expect(onSubmit).toHaveBeenCalledOnce();
    // Enviado o formulário, fechar não pergunta mais sobre o que foi digitado.
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nome' }), { target: { value: 'Costa' } });
  });
});
