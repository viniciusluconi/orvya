import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider, FileDrop, FormErrorSummary, Modal, useDraftGuard, useToast } from '@orvya/ui';
import { ProtectedConfirmModal } from '@/modules/ops/components';

afterEach(cleanup);

it('resume campos inválidos visíveis e leva o foco ao campo escolhido', () => {
  const view = render(<form>
    <FormErrorSummary errors={{ name: true, deadline: true }} />
    <label htmlFor="summary-name">Nome *</label><input id="summary-name" aria-invalid="true" />
    <input aria-label="Prazo" aria-invalid="true" />
    <div hidden><input aria-label="Campo oculto" aria-invalid="true" /></div>
  </form>);
  expect(screen.getAllByRole('link')).toHaveLength(2);
  fireEvent.click(screen.getByRole('link', { name: 'Prazo' }));
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Prazo' }));
  expect(screen.getByRole('link', { name: 'Nome' }).getAttribute('href')).toBe('#summary-name');
  view.rerender(<form><FormErrorSummary errors={{}} /></form>);
  expect(screen.queryByRole('alert')).toBeNull();
});

describe('saída e confirmação de operações', () => {
  it('reúne pedidos simultâneos de saída em uma confirmação e preserva edição ao cancelar', async () => {
    const closed = vi.fn();
    function Editor() {
      const [value, setValue] = useState('');
      const guard = useDraftGuard(!!value);
      return <Modal open title="Editar registro" onClose={() => { void guard.close(closed); }}><input aria-label="Rascunho" value={value} onChange={(e) => setValue(e.target.value)} /></Modal>;
    }
    render(<FeedbackProvider><Editor /></FeedbackProvider>);
    fireEvent.change(screen.getByRole('textbox', { name: 'Rascunho' }), { target: { value: 'Texto importante' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    await screen.findByRole('dialog', { name: 'Descartar alterações?' });
    expect(screen.getAllByRole('dialog', { name: 'Descartar alterações?' })).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continuar editando' })); });
    expect(closed).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Rascunho' }).value).toBe('Texto importante');
    fireEvent.keyDown(document, { key: 'Escape' });
    await screen.findByRole('button', { name: 'Descartar alterações' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Descartar alterações' })); });
    expect(closed).toHaveBeenCalledOnce();
  });

  it.each([403, 409, 422, 503])('mantém a confirmação Ops aberta após %i', async (status) => {
    const close = vi.fn();
    const run = vi.fn().mockRejectedValue(new Error(`HTTP ${status}`));
    // Na aplicação, a operação é dona do toast; o modal apenas preserva a
    // confirmação quando mutateAsync rejeita. Exercitar os dois juntos evita
    // exigir um segundo aviso dentro do modal.
    function Operation() {
      const toast = useToast();
      return <ProtectedConfirmModal req={{ title: 'Remover recurso', name: 'servidor-a', onConfirm: body => toast.promise(() => run(body), { loading: 'Removendo recurso…', success: 'Recurso removido.' }) }} onClose={close} />;
    }
    render(<FeedbackProvider><Operation /></FeedbackProvider>);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'servidor-a' } });
    fireEvent.click(screen.getByRole('checkbox'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirmar' })); });
    expect(run).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Remover recurso' })).toBeTruthy();
    await screen.findByText('Não foi possível concluir a operação. Tente novamente.');
    expect(document.querySelectorAll('[data-sonner-toast][data-type="error"]')).toHaveLength(1);
  });
});

it('fecha o toast com o ícone do pacote do app', async () => {
  function Show() {
    const toast = useToast();
    return <button onClick={() => toast.success('Salvo.')}>Mostrar</button>;
  }
  render(<FeedbackProvider><Show /></FeedbackProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Mostrar' }));
  const close = await screen.findByRole('button', { name: 'Fechar aviso' });
  expect(close.querySelector('[data-symbol="close"].fa-icon')).toBeTruthy();
  expect(close.querySelector('svg')).toBeNull();
});

describe('política comum de arquivo', () => {
  it('aplica extensão e tamanho também ao arrastar e informa rejeição por arquivo', () => {
    const change = vi.fn();
    render(<FileDrop files={[]} onChange={change} accept=".pfx,.p12" maxSize={1024} />);
    const good = new File(['cert'], 'arquivo.pfx');
    const wrong = new File(['script'], 'arquivo.exe');
    const large = new File(['x'.repeat(1025)], 'grande.p12');
    fireEvent.drop(screen.getByRole('button'), { dataTransfer: { files: [good, wrong, large] } });
    expect(change).toHaveBeenCalledWith([good]);
    expect(screen.getByRole('alert').textContent).toContain('arquivo.exe: formato não permitido');
    expect(screen.getByRole('alert').textContent).toContain('grande.p12: excede o limite');
  });

  it('recusa o que ultrapassa o total do envio, contando o que já foi escolhido', () => {
    const change = vi.fn();
    const chosen = new File(['x'.repeat(600)], 'primeiro.pdf');
    render(<FileDrop files={[chosen]} onChange={change} maxTotalSize={1000} />);
    const fits = new File(['x'.repeat(400)], 'cabe.pdf');
    const over = new File(['x'.repeat(1)], 'sobra.pdf');
    fireEvent.drop(screen.getByRole('button', { name: /Arraste/ }), { dataTransfer: { files: [fits, over] } });
    expect(change).toHaveBeenCalledWith([chosen, fits]);
    expect(screen.getByRole('alert').textContent).toContain('sobra.pdf: ultrapassa o limite');
  });
});
