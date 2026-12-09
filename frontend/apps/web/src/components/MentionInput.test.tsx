import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider, MentionInput } from '@orvya/ui';

afterEach(cleanup);

const people = [
  { id: 'u1', label: 'Maria Souza' },
  { id: 'u2', label: 'João Lima' },
];

function Bar({
  onSubmit,
  onChange,
  submitting,
}: {
  onSubmit?: () => void;
  onChange?: (text: string, mentions: string[]) => void;
  submitting?: boolean;
}) {
  const [text, setText] = useState('');
  return (
    <FeedbackProvider>
      <MentionInput
        value={text}
        options={people}
        onSubmit={onSubmit}
        submitting={submitting}
        onChange={(value, ids) => {
          setText(value);
          onChange?.(value, ids);
        }}
      />
    </FeedbackProvider>
  );
}

/** O jsdom não digita em contenteditable: o texto entra pelo colar, que a barra converte em texto simples. */
const type = (box: HTMLElement, text: string) =>
  fireEvent.paste(box, { clipboardData: { getData: (kind: string) => (kind === 'text/plain' ? text : '') } });

async function bar(props: Parameters<typeof Bar>[0] = {}) {
  const view = render(<Bar {...props} />);
  const box = await screen.findByRole('textbox', { name: 'Comentário' });
  act(() => box.focus());
  if (document.activeElement !== box) fireEvent.focus(box);
  return { view, box };
}
const sendButton = () => screen.getByRole('button', { name: 'Comentar' }) as HTMLButtonElement;

it('é uma barra de uma linha com o placeholder curto e o botão de enviar só com ícone embutido', async () => {
  const { box } = await bar({ onSubmit: vi.fn() });
  expect(box.getAttribute('aria-placeholder')).toBe('Digite @ para mencionar');
  expect(box.querySelector('p.is-editor-empty')?.getAttribute('data-placeholder')).toBe(
    'Digite @ para mencionar',
  );
  expect(box.getAttribute('enterkeyhint')).toBe('send');
  expect(box.hasAttribute('aria-describedby')).toBe(false);
  expect(screen.queryByText(/mencionar uma pessoa/)).toBeNull();
  const send = sendButton();
  expect(send.closest('[data-slot="mention-input-control"]')).toBe(
    box.closest('[data-slot="mention-input-control"]'),
  );
  expect(send.textContent).toBe('');
  expect(send.querySelector('[data-icon="paper-plane"]')).toBeTruthy();
  expect(send.disabled).toBe(true);
});

it('envia pelo botão e pelo Enter, e Shift+Enter quebra a linha sem enviar', async () => {
  const submit = vi.fn();
  const change = vi.fn();
  const { box } = await bar({ onSubmit: submit, onChange: change });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(submit).not.toHaveBeenCalled();
  type(box, 'Linha 1');
  expect(sendButton().disabled).toBe(false);
  expect(box.hasAttribute('aria-placeholder')).toBe(false);
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
  expect(change).toHaveBeenLastCalledWith('Linha 1\n', []);
  expect(submit).not.toHaveBeenCalled();
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(submit).toHaveBeenCalledTimes(1);
  fireEvent.click(sendButton());
  expect(submit).toHaveBeenCalledTimes(2);
});

it('com as sugestões abertas o Enter escolhe a pessoa, e só o Enter seguinte envia', async () => {
  const submit = vi.fn();
  const change = vi.fn();
  const { box } = await bar({ onSubmit: submit, onChange: change });
  type(box, 'Olá @mar');
  const list = await screen.findByRole('listbox', { name: 'Pessoas para mencionar' });
  expect(
    within(list)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['Maria Souza']);
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(submit).not.toHaveBeenCalled();
  expect(change).toHaveBeenLastCalledWith('Olá @Maria Souza ', ['u1']);
  expect(box.querySelector('[data-person-mention="u1"]')?.textContent).toBe('@Maria Souza');
  expect(screen.queryByRole('listbox', { name: 'Pessoas para mencionar' })).toBeNull();
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(submit).toHaveBeenCalledTimes(1);
});

it('abre as sugestões para um @ no começo de uma linha nova', async () => {
  const { box } = await bar({ onSubmit: vi.fn() });
  type(box, 'Oi');
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
  type(box, '@jo');
  const list = await screen.findByRole('listbox', { name: 'Pessoas para mencionar' });
  expect(
    within(list)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['João Lima']);
});

it('durante o envio fica somente leitura, com o botão ocupado e sem enviar de novo', async () => {
  const submit = vi.fn();
  const { box, view } = await bar({ onSubmit: submit });
  type(box, 'Pronto');
  view.rerender(<Bar onSubmit={submit} submitting />);
  const send = sendButton();
  expect(send.disabled).toBe(true);
  expect(send.getAttribute('aria-busy')).toBe('true');
  expect(send.querySelector('[data-icon="paper-plane"]')).toBeNull();
  expect(box.getAttribute('contenteditable')).toBe('false');
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(submit).not.toHaveBeenCalled();
});

it('sem onSubmit não mostra o botão e o Enter quebra a linha', async () => {
  const change = vi.fn();
  const { box } = await bar({ onChange: change });
  expect(screen.queryByRole('button', { name: 'Comentar' })).toBeNull();
  expect(box.hasAttribute('enterkeyhint')).toBe(false);
  type(box, 'Texto');
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(change).toHaveBeenLastCalledWith('Texto\n', []);
});
