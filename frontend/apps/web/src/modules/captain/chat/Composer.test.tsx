import { createRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { ChatSkill, MentionType } from './api';
import { Composer, type ComposerHandle } from './Composer';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SKILLS: ChatSkill[] = [
  {
    id: 'resumo',
    label: 'Resumir processo',
    group: 'Processos e agenda',
    description: 'Situação atual e próximos passos.',
    mention: 'matter',
    placeholder: 'Algo específico sobre o processo?',
  },
  {
    id: 'agenda',
    label: 'Minha semana',
    group: 'Processos e agenda',
    description: 'Prazos e audiências dos próximos 7 dias.',
    mention: null,
    placeholder: 'Quer filtrar?',
  },
  {
    id: 'minuta',
    label: 'Redigir minuta',
    group: 'Redação',
    description: 'Petição simples ou notificação.',
    mention: null,
    placeholder: 'Que minuta?',
  },
];
const TYPES: MentionType[] = ['matter', 'contact', 'activity', 'document', 'publication'];

function setup(props: Partial<Parameters<typeof Composer>[0]> = {}) {
  const onSubmit = vi.fn();
  const onStop = vi.fn();
  const ref = createRef<ComposerHandle>();
  const view = render(
    <FeedbackProvider>
      <Composer
        ref={ref}
        skills={SKILLS}
        mentionTypes={TYPES}
        usable
        busy={false}
        onSubmit={onSubmit}
        onStop={onStop}
        {...props}
      />
    </FeedbackProvider>,
  );
  const box = screen.getByLabelText('Mensagem para o Assistente') as HTMLTextAreaElement;
  const type = (value: string) => {
    fireEvent.change(box, { target: { value } });
    box.setSelectionRange(value.length, value.length);
  };
  return { onSubmit, onStop, ref, box, type, view };
}

it('com @ busca no escritório, as setas escolhem, o item vira selo e segue como id no envio', async () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue([
    { type: 'matter', id: 'm1', label: 'João Silva x Banco', sublabel: '0001234-56.2026.8.26.0100' },
    { type: 'contact', id: 'c1', label: 'João Silva', sublabel: 'Cliente' },
  ] as never);
  const { box, type, onSubmit } = setup();
  type('Resuma @joao');
  expect(await screen.findByRole('option', { name: /João Silva x Banco/ })).toBeTruthy();
  expect(get).toHaveBeenCalledWith('/captain/chat/mentions', { q: 'joao' }, expect.anything());
  expect(screen.getByRole('group', { name: 'Processos' })).toBeTruthy();
  expect(screen.getByRole('group', { name: 'Contatos' })).toBeTruthy();

  fireEvent.keyDown(box, { key: 'ArrowDown' });
  expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-selected'))).toEqual([
    'false',
    'true',
  ]);
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(box.value).toBe('Resuma ');
  expect(within(screen.getByLabelText('Itens da mensagem')).getByText('João Silva')).toBeTruthy();

  type('Resuma a situação do cliente');
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(onSubmit).toHaveBeenCalledWith({
    content: 'Resuma a situação do cliente',
    mentions: [{ type: 'contact', id: 'c1', label: 'João Silva', sublabel: 'Cliente' }],
    skill: null,
    attachments: [],
  });
  expect(box.value).toBe('');
});

it('com / lista as habilidades; a que pede um processo abre a busca de processos e o Escape tira o @ posto por ela', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValue([{ type: 'matter', id: 'm1', label: 'Silva x Banco', sublabel: null }] as never);
  const { box, type } = setup();
  type('/res');
  const list = await screen.findByRole('listbox', { name: 'Habilidades do Assistente' });
  expect(
    within(list)
      .getAllByRole('option')
      .map((o) => o.textContent),
  ).toEqual([expect.stringContaining('Resumir processo')]);
  fireEvent.keyDown(box, { key: 'Enter' });

  const items = await screen.findByRole('listbox', { name: 'Itens do Orvya' });
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/captain/chat/mentions', { type: 'matter' }, expect.anything()),
  );
  // Sem a faixa de tipos: a busca já vem restrita a processos e a lista só mostra o grupo deles.
  const group = await within(items).findByRole('group', { name: 'Processos' });
  expect(within(group).getByRole('option', { name: /Silva x Banco/ })).toBeTruthy();
  expect(within(items).getAllByRole('group')).toHaveLength(1);
  expect(box.value).toBe('@');
  expect(screen.getByText('/Resumir processo')).toBeTruthy();

  fireEvent.keyDown(box, { key: 'Escape' });
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(box.value).toBe('');
  expect(box.placeholder).toBe('Algo específico sobre o processo?');

  // Campo vazio: o Backspace tira o selo da habilidade.
  fireEvent.keyDown(box, { key: 'Backspace' });
  expect(screen.queryByText('/Resumir processo')).toBeNull();
});

it('a habilidade sem item envia sozinha; e-mails e datas não abrem as listas', () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue([] as never);
  const { box, type, onSubmit } = setup();
  type('fale com contato@example.test sobre 12/03');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(get).not.toHaveBeenCalled();

  type('/agen');
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(box.value).toBe('');
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(onSubmit).toHaveBeenCalledWith({ content: '', mentions: [], skill: SKILLS[1], attachments: [] });
});

it('Análise profunda pelo botão ou por /analisar vai junto do envio e desliga depois', async () => {
  const { box, type, onSubmit } = setup();
  const deep = screen.getByRole('button', { name: 'Análise profunda' });
  expect(deep.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(deep);
  expect(deep.getAttribute('aria-pressed')).toBe('true');
  type('Qual a melhor estratégia?');
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(onSubmit).toHaveBeenLastCalledWith(
    expect.objectContaining({ content: 'Qual a melhor estratégia?', deep: true }),
  );
  expect(deep.getAttribute('aria-pressed')).toBe('false');

  // Na lista do "/", a opção liga o mesmo botão e sai do texto.
  type('/anali');
  const list = await screen.findByRole('listbox', { name: 'Habilidades do Assistente' });
  expect(
    within(list)
      .getAllByRole('option')
      .map((o) => o.textContent),
  ).toEqual([expect.stringContaining('Análise profunda')]);
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(box.value).toBe('');
  expect(deep.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(deep);

  // Digitado à mão no começo do texto, também vale.
  type('/analisar o contrato de locação');
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(onSubmit).toHaveBeenLastCalledWith(
    expect.objectContaining({ content: 'o contrato de locação', deep: true }),
  );
});

it('sem poder usar, a caixa mostra o motivo; durante a resposta o botão vira Parar', () => {
  const { box, view, onStop } = setup({
    usable: false,
    unusableReason: 'O escritório chegou ao teto de ações do mês.',
  });
  expect(box.disabled).toBe(true);
  expect(box.placeholder).toBe('O escritório chegou ao teto de ações do mês.');
  view.rerender(
    <FeedbackProvider>
      <Composer skills={SKILLS} mentionTypes={TYPES} usable busy onSubmit={vi.fn()} onStop={onStop} />
    </FeedbackProvider>,
  );
  expect(screen.queryByRole('button', { name: 'Enviar' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Parar a resposta' }));
  expect(onStop).toHaveBeenCalled();
});

it('vindo de outra tela, preenche o item e a habilidade sem abrir a busca', () => {
  const get = vi.spyOn(api, 'get').mockResolvedValue([] as never);
  const { ref, box } = setup();
  act(() =>
    ref.current!.prefill({
      text: 'O que falta?',
      skill: SKILLS[0],
      mention: { type: 'matter', id: 'm7', label: 'Souza x Estado' },
    }),
  );
  return waitFor(() => {
    expect(box.value).toBe('O que falta?');
    expect(screen.getByText('Souza x Estado')).toBeTruthy();
    expect(screen.getByText('/Resumir processo')).toBeTruthy();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });
});

it('colar um print ou arquivo vira anexo, texto colado continua texto e tipos não aceitos avisam', async () => {
  const { box, onSubmit } = setup();
  const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'image.png', { type: 'image/png' });
  const pdf = new File(['%PDF-1.4'], 'peticao.pdf', { type: 'application/pdf' });

  fireEvent.paste(box, { clipboardData: { files: [png, pdf], getData: () => '' } });
  const list = screen.getByRole('list', { name: 'Arquivos anexados' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(2);
  expect(within(list).getByText('peticao.pdf')).toBeTruthy();
  expect(within(list).getByRole('button', { name: /^Tirar imagem-colada-/ })).toBeTruthy();

  // Texto junto com arquivo (célula de planilha) fica como texto: nada novo nos anexos.
  fireEvent.paste(box, { clipboardData: { files: [pdf], getData: () => 'R$ 1.200,00' } });
  expect(within(list).getAllByRole('listitem')).toHaveLength(2);

  fireEvent.paste(box, {
    clipboardData: {
      files: [new File(['MZ'], 'app.exe', { type: 'application/x-msdownload' })],
      getData: () => '',
    },
  });
  expect(await screen.findByText(/o Assistente lê imagens/)).toBeTruthy();

  // Só com anexo já dá para enviar.
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(onSubmit).toHaveBeenCalledTimes(1);
  const sent = onSubmit.mock.calls[0][0];
  expect(sent.content).toBe('');
  expect(sent.attachments.map((a: { name: string; type: string }) => a.type)).toEqual([
    'image/png',
    'application/pdf',
  ]);
  expect(screen.queryByRole('list', { name: 'Arquivos anexados' })).toBeNull();
});
