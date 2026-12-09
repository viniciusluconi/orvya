import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef, StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Autocomplete,
  Button,
  Card,
  Checkbox,
  DateInput,
  Dropdown,
  SearchBox,
  FeedbackProvider,
  Field,
  Icon,
  IconButton,
  Modal,
  Panel,
  MultiAutocomplete,
  PasswordInput,
  RichTextEditor,
  Select,
  Table,
  Tabs,
  TextInput,
  useConfirm,
  ICON_PATHS,
  ICON_SIZES,
  Avatar,
  AvatarStack,
} from '@orvya/ui';
import { tokenValues } from '@orvya/tokens';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('painéis compartilhados', () => {
  it('mantém os painéis sem sombra e preserva a semântica e as classes locais', () => {
    render(
      <Panel as="section" aria-label="Resumo" className="rounded-md bg-transparent p-2">
        Conteúdo
      </Panel>,
    );
    const panel = screen.getByRole('region', { name: 'Resumo' });
    expect(panel.tagName).toBe('SECTION');
    for (const className of ['shadow-none', 'border', 'border-border', 'rounded-md', 'bg-transparent', 'p-2'])
      expect(panel.classList.contains(className)).toBe(true);
    expect(panel.classList.contains('bg-background')).toBe(false);
    expect(panel.classList.contains('bg-card')).toBe(false);
  });

  it('o painel usa a superfície do cartão, a mesma dos Card e Kpi no tema escuro', () => {
    render(
      <Panel as="section" aria-label="Indicadores">
        Conteúdo
      </Panel>,
    );
    const panel = screen.getByRole('region', { name: 'Indicadores' });
    expect(panel.classList.contains('bg-card')).toBe(true);
    expect(panel.classList.contains('bg-background')).toBe(false);
  });

  it('mantém o Card sem sombra nem borda adicional nos controles internos', () => {
    const { container } = render(
      <Card title="Resumo">
        <Button>Abrir</Button>
        <TextInput aria-label="Nome" />
      </Card>,
    );
    const card = container.querySelector('[data-slot="card"]')!;
    expect(card.classList.contains('shadow-none')).toBe(true);
    expect(card.classList.contains('border-0')).toBe(true);
    expect(card.classList.contains('ring-1')).toBe(true);
    expect(card.classList.contains('border')).toBe(false);
    expect(screen.getByRole('button', { name: 'Abrir' }).classList.contains('shadow-panel')).toBe(false);
    expect(screen.getByRole('textbox', { name: 'Nome' }).classList.contains('shadow-panel')).toBe(false);
  });
});

describe('ações e campos de senha compartilhados', () => {
  it('Button com asChild aplica a aparência ao link filho sem envolver ícones no Slot', () => {
    render(
      <Button variant="link" asChild>
        <a href="/forgot-password">Esqueceu sua senha?</a>
      </Button>,
    );
    const link = screen.getByRole('link', { name: 'Esqueceu sua senha?' });
    expect(link.getAttribute('data-slot')).toBe('button');
    expect(link.getAttribute('data-variant')).toBe('link');
    expect(link.hasAttribute('type')).toBe(false);
  });

  it('carregamento bloqueia repetição e é anunciado', () => {
    const click = vi.fn();
    render(
      <Button loading onClick={click}>
        Entrar
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Entrar' });
    expect(button).toHaveProperty('disabled', true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(button);
    expect(click).not.toHaveBeenCalled();
  });

  it('PasswordInput mantém rótulo, descrição de erro e alternância nomeada', () => {
    render(
      <>
        <label htmlFor="pw">Senha</label>
        <PasswordInput id="pw" aria-invalid aria-describedby="pw-error" />
        <span id="pw-error">Obrigatório</span>
      </>,
    );
    const input = screen.getByLabelText('Senha');
    expect(input.getAttribute('type')).toBe('password');
    expect(input.getAttribute('aria-describedby')).toBe('pw-error');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar senha' }));
    expect(input.getAttribute('type')).toBe('text');
    expect(screen.getByRole('button', { name: 'Ocultar senha' })).toBeTruthy();
  });
});

describe('campo de busca', () => {
  it('fica sempre visível com 300 px, sem botão de expandir; nas páginas no desenho do Filtrar e, no cabeçalho, só com a borda', () => {
    const { container, rerender } = render(
      <SearchBox value="" onChange={vi.fn()} inputLabel="Pesquisar registros" />,
    );
    expect(screen.queryByRole('button', { name: 'Pesquisar' })).toBeNull();
    // Sempre um campo de busca (papel searchbox), sem a tela precisar informar o tipo.
    expect(screen.getByRole('searchbox', { name: 'Pesquisar registros' }).getAttribute('type')).toBe(
      'search',
    );
    const box = container.querySelector<HTMLElement>('[data-slot="search-box"]')!;
    expect(box.classList.contains('w-(--size-search-box-w)')).toBe(true);
    const group = () => container.querySelector('[data-slot="input-group"]')!;
    // Páginas (padrão, desde 29/11/2026): o fundo cinza claro do botão Filtrar, sem borda, que escurece no hover e no foco.
    expect(box.dataset.appearance).toBe('filled');
    for (const className of [
      'bg-secondary',
      'dark:bg-secondary',
      'border-transparent',
      'text-secondary-foreground',
    ])
      expect(group().classList.contains(className), className).toBe(true);
    expect([...group().classList].some((className) => /^hover:bg-/.test(className))).toBe(true);
    expect([...group().classList].some((className) => /^focus-within:bg-/.test(className))).toBe(true);
    for (const className of ['bg-field', 'bg-background', 'border-input', 'border-search-border'])
      expect(group().classList.contains(className), className).toBe(false);
    // Cabeçalho (`outline`, desde 09/12/2026): a barra da Central de Ajuda — 38 px de altura, fundo branco em todos os
    // estados (no escuro, o do tema), borda fina e uma sombra discreta, sem fundo de hover ou de foco.
    rerender(<SearchBox value="" onChange={vi.fn()} inputLabel="Pesquisar registros" appearance="outline" />);
    expect(box.dataset.appearance).toBe('outline');
    expect(box.classList.contains('w-(--size-search-box-w)')).toBe(true);
    expect(box.classList.contains('h-[38px]')).toBe(true);
    for (const className of ['bg-white', 'dark:bg-background'])
      expect(group().classList.contains(className), className).toBe(true);
    // A borda clara da barra da Central de Ajuda ainda é um hexadecimal no componente (sem token de valor idêntico):
    // o teste confere que a borda vem de um valor assim, sem repetir a cor aqui e sem abrir exceção no lint.
    expect([...group().classList].some((className) => /^border-\[#[\da-f]{6}\]$/i.test(className))).toBe(true);
    expect([...group().classList].some((className) => /^shadow-/.test(className))).toBe(true);
    for (const className of [
      'bg-field',
      'dark:bg-field',
      'bg-border',
      'border-border',
      'border-input',
      'bg-background',
      'dark:bg-muted',
      'bg-secondary',
      'bg-transparent',
    ])
      expect(group().classList.contains(className), className).toBe(false);
    expect(
      [...group().classList].some((className) => /^(hover|focus-within|has-\[.*\]):bg-/.test(className)),
    ).toBe(false);
    // Sem termo não há o que limpar.
    expect(screen.queryByRole('button', { name: 'Limpar busca' })).toBeNull();
  });

  it('limpa pelo botão e devolve o foco ao campo, sem enviar o formulário', () => {
    const submit = vi.fn((event) => event.preventDefault());
    function Search() {
      const [query, setQuery] = useState('contrato');
      return (
        <form onSubmit={submit}>
          <SearchBox value={query} onChange={setQuery} inputLabel="Pesquisar registros" />
        </form>
      );
    }
    render(<Search />);
    const input = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Pesquisar registros' });
    fireEvent.click(screen.getByRole('button', { name: 'Limpar busca' }));
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    expect(screen.queryByRole('button', { name: 'Limpar busca' })).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it('o Escape limpa o termo sem chegar ao modal; com o campo vazio, segue adiante', () => {
    const outer = vi.fn();
    function Search() {
      const [query, setQuery] = useState('prazo');
      return (
        <div onKeyDown={(event) => outer(event.key)}>
          <SearchBox value={query} onChange={setQuery} inputLabel="Pesquisar cartões" />
        </div>
      );
    }
    render(<Search />);
    const input = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Pesquisar cartões' });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('');
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(outer).toHaveBeenCalledWith('Escape');
  });

  it('preserva os eventos da tela e usa onClear quando informado', () => {
    const keyDown = vi.fn();
    const blur = vi.fn();
    const clear = vi.fn();
    const change = vi.fn();
    render(
      <SearchBox
        value="contrato"
        onChange={change}
        inputLabel="Pesquisar registros"
        onKeyDown={keyDown}
        onBlur={blur}
        onClear={clear}
      />,
    );
    const input = screen.getByRole('searchbox', { name: 'Pesquisar registros' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(keyDown).toHaveBeenCalledOnce();
    fireEvent.blur(input);
    expect(blur).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Limpar busca' }));
    expect(clear).toHaveBeenCalledOnce();
    expect(change).not.toHaveBeenCalled();
  });

  it('respeita o estado desabilitado', () => {
    render(<SearchBox value="processo" onChange={vi.fn()} inputLabel="Pesquisar registros" disabled />);
    expect(screen.getByRole<HTMLInputElement>('searchbox', { name: 'Pesquisar registros' }).disabled).toBe(
      true,
    );
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Limpar busca' }).disabled).toBe(true);
  });
});

describe('iconografia acessível', () => {
  it('preserva o nome dos controles e anuncia apenas ícones informativos', () => {
    render(
      <>
        <button type="button">
          <Icon name="plus" />
          Adicionar
        </button>
        <IconButton label="Fechar">
          <Icon name="times" />
        </IconButton>
        <Icon name="star" aria-label="Importante" />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Adicionar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fechar' })).toBeTruthy();
    expect(screen.getAllByRole('img')).toEqual([screen.getByRole('img', { name: 'Importante' })]);
  });

  it('preserva o traçado e as proporções de cada SVG Regular', () => {
    const names = ['times', 'search', 'star', 'file-alt'] as const;
    const { container } = render(
      <>
        {names.map((name) => (
          <Icon key={name} name={name} />
        ))}
      </>,
    );
    for (const name of names) {
      const svg = container.querySelector(`[data-symbol="${name}"] > svg`);
      expect(svg?.getAttribute('viewBox')).toBe(ICON_PATHS[name].viewBox);
      expect(svg?.querySelector('path')?.getAttribute('d')).toBe(ICON_PATHS[name].d);
    }
  });

  it('usa o mesmo desenho Regular em qualquer tamanho', () => {
    const { container } = render(
      <>
        <Icon name="bell" />
        <Icon name="bell" size="lg" />
      </>,
    );
    const [plain, large] = [...container.querySelectorAll<HTMLElement>('.app-icon')];
    expect(plain.querySelector('path')?.getAttribute('d')).toBe(ICON_PATHS.bell.d);
    expect(large.querySelector('path')?.getAttribute('d')).toBe(ICON_PATHS.bell.d);
  });

  it('dimensiona pela escala de tokens: sem size segue o contexto, com size usa o degrau', () => {
    const { container } = render(
      <>
        <Icon name="plus" />
        <Icon name="plus" size="xs" />
        <Icon name="plus" size="2xl" />
        <Icon name="plus" size="100%" />
      </>,
    );
    const [plain, xs, largest, fill] = [...container.querySelectorAll<HTMLElement>('.app-icon')];
    // Sem `size`, nenhum tamanho próprio: vale o do botão, menu ou campo em volta (ou 18 px, pelo CSS).
    expect(plain.style.getPropertyValue('--icon-size')).toBe('');
    expect(xs.style.getPropertyValue('--icon-size')).toBe('var(--icon-xs)');
    expect(largest.style.getPropertyValue('--icon-size')).toBe('var(--icon-2xl)');
    expect(fill.style.getPropertyValue('--icon-size')).toBe('100%');
    // A escala do componente é a dos tokens (--icon-xs … --icon-2xl), sem degrau abaixo de 16 px.
    for (const [step, px] of Object.entries(ICON_SIZES))
      expect(tokenValues[`icon-${step}` as keyof typeof tokenValues], step).toBe(`${px}px`);
    expect(Math.min(...Object.values(ICON_SIZES))).toBe(16);
  });
});

describe('campos compartilhados', () => {
  it('associa rótulo, obrigatoriedade e erro sem repetir atributos nas telas', () => {
    render(
      <Field label="Nome" required error="Informe o nome">
        <TextInput />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Nome' });
    expect(input.getAttribute('aria-required')).toBe('true');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Informe o nome',
    );
    fireEvent.click(screen.getByText('Nome'));
    expect(document.activeElement).toBe(input);
  });

  it('preserva descrições externas e atualiza o estado quando o erro desaparece', () => {
    const view = (error?: string) => (
      <Field label="Tipo" hint="Selecione uma opção" error={error}>
        <Select aria-describedby="external" options={[]} />
      </Field>
    );
    const { rerender } = render(view('Obrigatório'));
    const input = screen.getByRole('combobox', { name: 'Tipo' });
    expect(input.getAttribute('aria-describedby')?.split(' ')[0]).toBe('external');
    rerender(view());
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(document.getElementById(input.getAttribute('aria-describedby')!.split(' ')[1])?.textContent).toBe(
      'Selecione uma opção',
    );
  });

  it('usa o rótulo do Field também na seleção múltipla', () => {
    render(
      <Field label="Equipe">
        <MultiAutocomplete
          values={[]}
          onChange={vi.fn()}
          load={async () => []}
          placeholder="Pesquise pessoas"
        />
      </Field>,
    );
    expect(screen.getByRole('combobox', { name: 'Equipe' })).toBeTruthy();
  });

  it('impede abrir o calendário de um campo desabilitado', () => {
    render(<DateInput disabled value={null} onChange={vi.fn()} />);
    expect((screen.getByRole('button', { name: 'Abrir calendário' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('inicializa o editor em StrictMode e sincroniza conteúdo recebido do formulário', async () => {
    const change = vi.fn();
    const view = (value: string) => (
      <StrictMode>
        <Field label="Descrição">
          <RichTextEditor value={value} onChange={change} />
        </Field>
      </StrictMode>
    );
    const { rerender } = render(view('<p>Texto inicial</p>'));
    const editor = await screen.findByRole('textbox', { name: 'Descrição' });
    expect(editor.textContent).toBe('Texto inicial');
    rerender(view('<p>Texto atualizado</p>'));
    expect(editor.textContent).toBe('Texto atualizado');
    expect(change).not.toHaveBeenCalled();
  });
});

describe('autocomplete assíncrono', () => {
  it('ignora respostas antigas mesmo quando o termo atual fica abaixo do mínimo', async () => {
    vi.useFakeTimers();
    let resolve!: (items: { id: string; label: string }[]) => void;
    const load = vi.fn(
      () =>
        new Promise<{ id: string; label: string }[]>((done) => {
          resolve = done;
        }),
    );
    render(<Autocomplete value={null} onChange={vi.fn()} load={load} minChars={2} aria-label="Cliente" />);
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar opções' }));
    const input = screen.getByRole('combobox', { name: 'Cliente' });
    fireEvent.change(input, { target: { value: 'Maria' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    fireEvent.change(input, { target: { value: 'M' } });
    await act(async () => {
      resolve([{ id: '1', label: 'Maria antiga' }]);
    });
    expect(screen.queryByRole('option', { name: 'Maria antiga' })).toBeNull();
    // Abaixo do mínimo a lista não tem opções: só o aviso, anunciado como status, para continuar digitando.
    expect(screen.queryByRole('option')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Digite para pesquisar');
  });

  it('mantém a busca em andamento quando o pai recria o callback e permite selecionar com teclado', async () => {
    vi.useFakeTimers();
    const load = vi.fn(async (_q: string) => [{ id: '1', label: 'Ana' }]);
    const change = vi.fn();
    const view = () => (
      <Autocomplete value={null} onChange={change} load={(q) => load(q)} aria-label="Cliente" />
    );
    const { rerender } = render(view());
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    rerender(view());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(load).toHaveBeenCalledTimes(1);
    const option = screen.getByRole('option');
    // Com a lista aberta, a pesquisa é o campo sobre o gatilho (o gatilho sai da árvore acessível) e recebe o teclado.
    const editor = screen.getByRole('combobox', { name: 'Cliente' });
    expect(editor).not.toBe(input);
    expect(editor.getAttribute('aria-activedescendant')).toBe(option.id);
    expect(document.getElementById(editor.getAttribute('aria-controls')!)?.getAttribute('role')).toBe(
      'listbox',
    );
    fireEvent.keyDown(editor, { key: 'Enter' });
    expect(change).toHaveBeenCalledWith({ id: '1', label: 'Ana' });
  });

  it('Escape fecha somente as sugestões dentro de um modal', () => {
    const close = vi.fn();
    render(
      <Modal open title="Cadastro" onClose={close}>
        <Autocomplete value={null} onChange={vi.fn()} load={async () => []} aria-label="Cliente" />
      </Modal>,
    );
    const input = screen.getByRole('combobox');
    act(() => input.focus());
    fireEvent.click(input);
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(close).not.toHaveBeenCalled();
  });
});

describe('modais e menus', () => {
  it('inclui o botão de fechar no ciclo de foco e aceita títulos compostos', () => {
    render(
      <Modal open onClose={vi.fn()} title={<span>Editar contato</span>}>
        <TextInput aria-label="Nome" />
      </Modal>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Editar contato' });
    const input = within(dialog).getByRole('textbox');
    const close = within(dialog).getByRole('button', { name: 'Fechar' });
    // O fechar fica no cabeçalho, na mesma linha das ações: é o primeiro do ciclo.
    close.focus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
  });

  it('ariaLabel explícito nomeia o diálogo mesmo com título visível', () => {
    render(
      <Modal open onClose={vi.fn()} title="Revisar cálculo" ariaLabel="Tarefa: Revisar cálculo">
        <TextInput aria-label="Nome" />
      </Modal>,
    );
    expect(screen.getByRole('dialog', { name: 'Tarefa: Revisar cálculo' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Revisar cálculo' })).toBeTruthy();
  });

  it('respeita labelledBy e mantém o scroll bloqueado até fechar o último modal', () => {
    const closeFirst = vi.fn();
    const closeSecond = vi.fn();
    document.body.style.overflow = 'auto';
    const view = (first: boolean, second = true) => (
      <>
        <h2 id="external-title">Título externo</h2>
        <Modal open={first} onClose={closeFirst} title="Primeiro" />
        <Modal open={second} onClose={closeSecond} labelledBy="external-title" />
      </>
    );
    const { rerender, unmount } = render(view(true, false));
    rerender(view(true));
    expect(screen.getByRole('dialog', { name: 'Título externo' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(closeFirst).not.toHaveBeenCalled();
    expect(closeSecond).toHaveBeenCalledTimes(1);
    rerender(view(false));
    expect(document.body.hasAttribute('data-scroll-locked')).toBe(true);
    unmount();
    expect(document.body.style.overflow).toBe('auto');
    document.body.style.overflow = '';
  });

  it('abre menus pelo IconButton, pula opções desabilitadas e devolve o foco ao gatilho', () => {
    const ref = createRef<HTMLButtonElement>();
    const { unmount } = render(<IconButton ref={ref} label="Referência" />);
    expect(ref.current).toBe(screen.getByRole('button', { name: 'Referência' }));
    unmount();
    render(
      <Dropdown
        trigger={(props) => <IconButton label="Ações" {...props} />}
        items={[
          { label: 'Editar' },
          { label: 'Bloqueado', disabled: true, href: '/blocked' },
          { label: 'Excluir' },
        ]}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'Ações' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Editar' }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Excluir' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('confirmação de descarte sobre o modal: Escape fecha só a camada superior e pedidos simultâneos abrem uma confirmação', async () => {
    const onClose = vi.fn();
    function Editor() {
      const confirm = useConfirm();
      const requestClose = async () =>
        (await confirm({ title: 'Descartar alterações?', danger: true, confirmLabel: 'Descartar' }))
          ? ('allow' as const)
          : ('keep-editing' as const);
      return (
        <Modal open onClose={onClose} requestClose={requestClose} title="Editar contato">
          <TextInput aria-label="Nome" defaultValue="Maria" />
        </Modal>
      );
    }
    render(
      <FeedbackProvider>
        <Editor />
      </FeedbackProvider>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Editar contato' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nome' }), {
      target: { value: 'Maria Souza' },
    });
    fireEvent.keyDown(within(dialog).getByRole('textbox', { name: 'Nome' }), { key: 'Escape' });
    // Segundo pedido enquanto o primeiro aguarda a confirmação (o modal de baixo já está oculto da árvore acessível).
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar', hidden: true }));
    await waitFor(() =>
      expect(screen.getAllByRole('dialog', { name: 'Descartar alterações?' })).toHaveLength(1),
    );
    const confirmDialog = screen.getByRole('dialog', { name: 'Descartar alterações?' });
    // A confirmação é o Modal padrão (desde 28/11/2026): o foco vai para dentro dela, no corpo do modal.
    expect(confirmDialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Descartar alterações?' })).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole('textbox', { name: 'Nome' }) as HTMLInputElement).value).toBe('Maria Souza');
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Editar contato' })).getByRole('button', { name: 'Fechar' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('cancela a confirmação anterior e resolve a pendente ao desmontar', async () => {
    let confirm!: ReturnType<typeof useConfirm>;
    function Consumer() {
      confirm = useConfirm();
      return null;
    }
    const { unmount } = render(
      <FeedbackProvider>
        <Consumer />
      </FeedbackProvider>,
    );
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = confirm({ title: 'Primeira' });
    });
    act(() => {
      second = confirm({ title: 'Segunda', danger: true });
    });
    await expect(first).resolves.toBe(false);
    // A confirmação é o Modal padrão: sem campos, o foco vai para o corpo da que ficou aberta (a anterior saiu da tela).
    expect(screen.queryByRole('dialog', { name: 'Primeira' })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('dialog', { name: 'Segunda' }).querySelector('[data-slot="modal-body"]'),
    );
    unmount();
    await expect(second).resolves.toBe(false);
  });
});

describe('tabelas e abas', () => {
  it('usa a mesma caixa de seleção de 20px nos formulários e nas listas', () => {
    render(
      <>
        <Checkbox label="Campo de formulário" />
        <Checkbox label="Selecionar lista" />
        <Table selectable rows={[{ id: 'a' }]} rowKey={(row) => row.id} columns={[]} />
      </>,
    );
    for (const name of [
      'Campo de formulário',
      'Selecionar lista',
      'Selecionar todos desta página',
      'Selecionar a',
    ]) {
      const box = screen.getByRole('checkbox', { name });
      expect(box.classList.contains('size-5')).toBe(true);
      expect(box.classList.contains('size-4')).toBe(false);
    }
  });

  it('permite selecionar todos os resultados sem exigir que suas linhas estejam carregadas', () => {
    const selectAll = vi.fn();
    const change = vi.fn();
    const { rerender } = render(
      <Table
        selectable
        rows={[{ id: 'a' }]}
        rowKey={(row) => row.id}
        selected={[]}
        onSelectedChange={change}
        selectionTotal={150}
        onSelectAllResults={selectAll}
        columns={[]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar todos os 150 resultados' }));
    expect(selectAll).toHaveBeenCalledOnce();
    expect(change).not.toHaveBeenCalled();
    rerender(
      <Table
        selectable
        rows={[{ id: 'a' }]}
        rowKey={(row) => row.id}
        selected={['a', 'fora-da-pagina']}
        onSelectedChange={change}
        selectionTotal={150}
        onSelectAllResults={selectAll}
        columns={[]}
      />,
    );
    expect(screen.getByText('2 selecionados')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar a' }));
    expect(change).toHaveBeenCalledWith(['fora-da-pagina']);
    fireEvent.click(screen.getByRole('button', { name: 'Limpar seleção' }));
    expect(change).toHaveBeenLastCalledWith([]);
  });

  it('impede mudanças nas caixas de seleção enquanto busca todos os resultados', () => {
    render(
      <Table
        selectable
        selectingAllResults
        rows={[{ id: 'a' }]}
        rowKey={(row) => row.id}
        selectionTotal={150}
        onSelectAllResults={() => {}}
        columns={[]}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Selecionar todos os 150 resultados' }).hasAttribute('disabled'),
    ).toBe(true);
    expect(screen.getAllByRole('checkbox').every((box) => box.hasAttribute('disabled'))).toBe(true);
  });

  it('a seleção da página preserva linhas selecionadas em outras páginas', () => {
    const change = vi.fn();
    render(
      <Table
        selectable
        rows={[{ id: 'a' }, { id: 'b' }]}
        rowKey={(row) => row.id}
        selected={['a', 'outra-pagina']}
        onSelectedChange={change}
        columns={[{ key: 'id', header: 'Nome', render: (row) => row.id }]}
      />,
    );
    const all = screen.getByRole('checkbox', { name: 'Selecionar todos desta página' }) as HTMLInputElement;
    const label = within(screen.getByRole('columnheader', { name: 'Seleção' })).getByText(
      'Selecionar todos desta página',
    );
    expect(label.getAttribute('for')).toBe(all.id);
    expect(all.getAttribute('aria-checked')).toBe('mixed');
    fireEvent.click(label);
    expect(change).toHaveBeenCalledWith(['a', 'outra-pagina', 'b']);
  });

  it('não antecipa no seletor móvel uma ordenação que a tabela ainda não aplicou', () => {
    const onSort = vi.fn();
    render(
      <Table
        rows={[{ id: 'a' }]}
        rowKey={(row) => row.id}
        onSort={onSort}
        columns={[{ key: 'id', header: 'Nome', sortable: true, render: (row) => row.id }]}
      />,
    );
    const select = screen.getByRole('combobox', { name: 'Ordenar por' }) as HTMLSelectElement;
    expect(select.selectedOptions[0].textContent).toBe('Ordenação padrão');
    fireEvent.change(select, { target: { value: 'id: asc' } });
    expect(onSort).toHaveBeenCalledWith({ key: 'id', dir: 'asc' });
  });

  it('expõe a ordenação por um botão e permite abrir a linha com teclado', () => {
    const sort = vi.fn();
    const open = vi.fn();
    render(
      <Table
        rows={[{ id: 'a' }]}
        rowKey={(row) => row.id}
        onRowClick={open}
        sort={{ key: 'id', dir: 'asc' }}
        onSort={sort}
        columns={[{ key: 'id', header: 'Nome', sortable: true, render: (row) => row.id }]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Nome' }));
    expect(sort).toHaveBeenCalledWith({ key: 'id', dir: 'desc' });
    fireEvent.keyDown(screen.getByText('a').closest('tr')!, { key: 'Enter' });
    expect(open).toHaveBeenCalledWith({ id: 'a' });
  });

  it('navega entre abas visíveis com as setas e Home/End', async () => {
    function View() {
      const [tab, setTab] = useState('a');
      return (
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { key: 'a', label: 'Resumo' },
            { key: 'b', label: 'Oculta', hidden: true },
            { key: 'c', label: 'Histórico' },
          ]}
        />
      );
    }
    render(<View />);
    const first = screen.getByRole('tab', { name: 'Resumo' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    const last = screen.getByRole('tab', { name: 'Histórico' });
    // O foco itinerante do Radix move o foco no próximo ciclo do evento.
    await waitFor(() => expect(document.activeElement).toBe(last));
    expect(last.getAttribute('aria-selected')).toBe('false');
    fireEvent.click(last);
    expect(last.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(last, { key: 'Home' });
    await waitFor(() => expect(document.activeElement).toBe(first));
  });
});

describe('integridade da data digitada', () => {
  it('não envia o ISO anterior ao substituir uma data válida por impossível, mesmo com noValidate', () => {
    const submit = vi.fn();
    const values: (string | null)[] = [];
    function Form() {
      const [value, setValue] = useState<string | null>('2026-01-20');
      return (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit(value);
          }}
        >
          <DateInput
            aria-label="Prazo"
            value={value}
            onChange={(next) => {
              values.push(next);
              setValue(next);
            }}
          />
          <button type="submit">Salvar data</button>
        </form>
      );
    }
    render(<Form />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Prazo' });
    fireEvent.change(input, { target: { value: '31/02/2026' } });
    expect(input.value).toBe('31/02/2026');
    expect(values.at(-1)).toBe('31/02/2026');
    fireEvent.submit(input.form!);
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '29/02/2024' } });
    fireEvent.submit(input.form!);
    expect(submit).toHaveBeenCalledWith('2024-02-29');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.submit(input.form!);
    expect(submit).toHaveBeenLastCalledWith(null);
  });
});

it('agrupa mais de um responsável em avatares de 24 px, cinza claro, com iniciais escuras, sobrepostos e com anel branco', () => {
  render(
    <AvatarStack>
      <Avatar name="João Pereira" />
      <Avatar name="Paula Almeida" />
    </AvatarStack>,
  );
  const stack = document.querySelector('[data-slot="avatar-stack"]')!;
  expect(stack.querySelectorAll('[data-slot="avatar"]')).toHaveLength(2);
  expect(stack.textContent).toBe('JPPA');
  for (const name of [
    '-space-x-[5px]',
    '**:data-[slot=avatar]:size-6',
    '**:data-[slot=avatar]:ring-1',
    '**:data-[slot=avatar]:ring-white',
    '**:data-[slot=avatar-fallback]:bg-neutral-200',
    '**:data-[slot=avatar-fallback]:text-neutral-700',
  ]) {
    expect(stack.className).toContain(name);
  }
});

describe('Botões "Excluir"', () => {
  afterEach(cleanup);
  it('marca os botões que começam por "Excluir" para o rodapé dos modais pintar o texto de vermelho', () => {
    render(
      <>
        <Button variant="outline">Excluir</Button>
        <Button variant="outline">Excluir rascunho</Button>
        <Button variant="outline">Editar</Button>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Excluir' }).dataset.delete).toBe('true');
    expect(screen.getByRole('button', { name: 'Excluir rascunho' }).dataset.delete).toBe('true');
    expect(screen.getByRole('button', { name: 'Editar' }).dataset.delete).toBeUndefined();
  });
});
