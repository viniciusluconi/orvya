import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef, StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Autocomplete, Button, Card, Checkbox, DateInput, Dropdown, ExpandableSearch, FeedbackProvider, Field, Icon, IconButton, Modal, Panel,
  MultiAutocomplete, PasswordInput, RichTextEditor, Select, Table, Tabs, TextInput, useConfirm,
} from '@orvya/ui';

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('painéis compartilhados', () => {
  it('mantém os painéis sem sombra e preserva a semântica e as classes locais', () => {
    render(<Panel as="section" aria-label="Resumo" className="rounded-md bg-transparent p-2">Conteúdo</Panel>);
    const panel = screen.getByRole('region', { name: 'Resumo' });
    expect(panel.tagName).toBe('SECTION');
    for (const className of ['shadow-none', 'border', 'border-border', 'rounded-md', 'bg-transparent', 'p-2']) expect(panel.classList.contains(className)).toBe(true);
    expect(panel.classList.contains('bg-background')).toBe(false);
  });

  it('mantém o Card sem sombra nem borda adicional nos controles internos', () => {
    const { container } = render(<Card title="Resumo"><Button>Abrir</Button><TextInput aria-label="Nome" /></Card>);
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
    render(<Button variant="link" asChild><a href="/forgot-password">Esqueceu sua senha?</a></Button>);
    const link = screen.getByRole('link', { name: 'Esqueceu sua senha?' });
    expect(link.getAttribute('data-slot')).toBe('button');
    expect(link.getAttribute('data-variant')).toBe('link');
    expect(link.hasAttribute('type')).toBe(false);
  });

  it('carregamento bloqueia repetição e é anunciado', () => {
    const click = vi.fn();
    render(<Button loading onClick={click}>Entrar</Button>);
    const button = screen.getByRole('button', { name: 'Entrar' });
    expect(button).toHaveProperty('disabled', true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(button);
    expect(click).not.toHaveBeenCalled();
  });

  it('PasswordInput mantém rótulo, descrição de erro e alternância nomeada', () => {
    render(<><label htmlFor="pw">Senha</label><PasswordInput id="pw" aria-invalid aria-describedby="pw-error" /><span id="pw-error">Obrigatório</span></>);
    const input = screen.getByLabelText('Senha');
    expect(input.getAttribute('type')).toBe('password');
    expect(input.getAttribute('aria-describedby')).toBe('pw-error');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar senha' }));
    expect(input.getAttribute('type')).toBe('text');
    expect(screen.getByRole('button', { name: 'Ocultar senha' })).toBeTruthy();
  });
});

describe('busca expansível', () => {
  it('mantém a barra aberta após clique e recolhe ao clicar fora, preservando o termo', () => {
    function Search() {
      const [query, setQuery] = useState('');
      return <><ExpandableSearch value={query} onChange={setQuery} inputLabel="Pesquisar registros" /><button>Outro controle</button></>;
    }
    const { container } = render(<Search />);
    const widget = container.querySelector('[data-slot="expandable-search"]')!;
    fireEvent.click(screen.getByRole('button', { name: 'Pesquisar' }));
    const input = screen.getByRole('textbox', { name: 'Pesquisar registros' });
    fireEvent.change(input, { target: { value: 'contrato' } });
    fireEvent.mouseLeave(widget);
    expect(widget.getAttribute('data-state')).toBe('open');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outro controle' }));
    expect(widget.getAttribute('data-state')).toBe('closed');
    expect(container.querySelector('input')?.value).toBe('contrato');
  });

  it('fixa uma busca aberta por hover ao pressionar o campo e libera ao limpar', () => {
    const { container } = render(<ExpandableSearch value="" onChange={vi.fn()} inputLabel="Pesquisar registros" />);
    const widget = container.querySelector('[data-slot="expandable-search"]')!;
    fireEvent.mouseEnter(widget);
    fireEvent.pointerDown(screen.getByRole('textbox', { name: 'Pesquisar registros' }));
    fireEvent.mouseLeave(widget);
    expect(widget.getAttribute('data-state')).toBe('open');
    fireEvent.click(screen.getByRole('button', { name: 'Limpar busca' }));
    expect(widget.getAttribute('data-state')).toBe('closed');
    fireEvent.mouseEnter(widget);
    fireEvent.mouseLeave(widget);
    expect(widget.getAttribute('data-state')).toBe('closed');
  });

  it('recolhe ao sair do hover quando não houve clique nem digitação', () => {
    function Search() {
      const [query, setQuery] = useState('');
      return <ExpandableSearch value={query} onChange={setQuery} inputLabel="Pesquisar registros" />;
    }
    const { container } = render(<Search />);
    const widget = container.querySelector('[data-slot="expandable-search"]')!;
    fireEvent.mouseEnter(widget);
    fireEvent.mouseLeave(widget);
    expect(widget.getAttribute('data-state')).toBe('closed');
    expect(screen.queryByRole('textbox', { name: 'Pesquisar registros' })).toBeNull();
    expect(container.querySelector('input')?.value).toBe('');
    fireEvent.mouseEnter(widget);
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Pesquisar registros' }).value).toBe('');
  });

  it('a digitação mantém a barra aberta fora do hover até apagar todo o texto', () => {
    function Search() {
      const [query, setQuery] = useState('');
      return <ExpandableSearch value={query} onChange={setQuery} inputLabel="Pesquisar registros" />;
    }
    const { container } = render(<Search />);
    const widget = container.querySelector('[data-slot="expandable-search"]')!;
    fireEvent.mouseEnter(widget);
    const input = screen.getByRole('textbox', { name: 'Pesquisar registros' });
    fireEvent.change(input, { target: { value: 'contrato' } });
    fireEvent.mouseLeave(widget);
    expect(widget.getAttribute('data-state')).toBe('open');
    fireEvent.change(input, { target: { value: '' } });
    expect(widget.getAttribute('data-state')).toBe('closed');
    fireEvent.mouseEnter(widget);
    fireEvent.change(screen.getByRole('textbox', { name: 'Pesquisar registros' }), { target: { value: 'outro termo' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Pesquisar registros' }), { target: { value: '' } });
    expect(widget.getAttribute('data-state')).toBe('open');
    fireEvent.mouseLeave(widget);
    expect(widget.getAttribute('data-state')).toBe('closed');
  });

  it('expande ao passar o mouse sem clique e respeita controles desabilitados', () => {
    const { container, rerender } = render(<ExpandableSearch value="" onChange={vi.fn()} inputLabel="Pesquisar registros" disabled />);
    fireEvent.mouseEnter(container.querySelector('[data-slot="expandable-search"]')!);
    expect(screen.queryByRole('textbox', { name: 'Pesquisar registros' })).toBeNull();
    rerender(<ExpandableSearch value="" onChange={vi.fn()} inputLabel="Pesquisar registros" />);
    fireEvent.mouseEnter(container.querySelector('[data-slot="expandable-search"]')!);
    const input = screen.getByRole('textbox', { name: 'Pesquisar registros' });
    expect(document.activeElement).toBe(input);
    expect(container.querySelector('[data-slot="input-group"]')?.classList.contains('bg-border')).toBe(true);
  });

  it('abre buscas recebidas pela URL e respeita o estado desabilitado', () => {
    const change = vi.fn();
    const { rerender } = render(<ExpandableSearch value="" onChange={change} inputLabel="Pesquisar registros" disabled />);
    expect((screen.getByRole('button', { name: 'Pesquisar' }) as HTMLButtonElement).disabled).toBe(true);
    rerender(<ExpandableSearch value="processo" onChange={change} inputLabel="Pesquisar registros" />);
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Pesquisar registros' }).value).toBe('processo');
  });

  it('preserva os eventos de aplicação e limpa sem enviar o formulário', () => {
    const submit = vi.fn((event) => event.preventDefault());
    const keyDown = vi.fn();
    const blur = vi.fn();
    const clear = vi.fn();
    render(<form onSubmit={submit}><ExpandableSearch value="contrato" onChange={vi.fn()} inputLabel="Pesquisar registros" onKeyDown={keyDown} onBlur={blur} onClear={clear} /></form>);
    const input = screen.getByRole('textbox', { name: 'Pesquisar registros' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(keyDown).toHaveBeenCalledOnce();
    fireEvent.blur(input);
    expect(blur).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Limpar busca' }));
    expect(clear).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  });

  it('foca o campo ao abrir e limpa a busca ao fechar por Escape ou pelo botão, devolvendo o foco', () => {
    function Search() {
      const [query, setQuery] = useState('');
      return <ExpandableSearch value={query} onChange={setQuery} inputLabel="Pesquisar cartões" />;
    }
    render(<Search />);
    const trigger = screen.getByRole('button', { name: 'Pesquisar' });
    expect(screen.queryByRole('textbox', { name: 'Pesquisar cartões' })).toBeNull();
    fireEvent.click(trigger);
    let input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Pesquisar cartões' });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: 'contrato' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
    expect(screen.queryByRole('textbox', { name: 'Pesquisar cartões' })).toBeNull();
    fireEvent.click(trigger);
    input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Pesquisar cartões' });
    expect(input.value).toBe('');
    fireEvent.change(input, { target: { value: 'prazo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Limpar busca' }));
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Pesquisar cartões' }).value).toBe('');
  });
});

describe('iconografia acessível', () => {
  it('preserva o nome dos controles e anuncia apenas ícones informativos', () => {
    render(<>
      <button type="button"><Icon name="add" />Adicionar</button>
      <IconButton label="Fechar"><Icon name="close" /></IconButton>
      <Icon name="star" filled aria-label="Importante" />
    </>);
    expect(screen.getByRole('button', { name: 'Adicionar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fechar' })).toBeTruthy();
    expect(screen.getAllByRole('img')).toEqual([screen.getByRole('img', { name: 'Importante' })]);
  });
});

describe('campos compartilhados', () => {
  it('associa rótulo, obrigatoriedade e erro sem repetir atributos nas telas', () => {
    render(<Field label="Nome" required error="Informe o nome"><TextInput /></Field>);
    const input = screen.getByRole('textbox', { name: 'Nome' });
    expect(input.getAttribute('aria-required')).toBe('true');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe('Informe o nome');
    fireEvent.click(screen.getByText('Nome'));
    expect(document.activeElement).toBe(input);
  });

  it('preserva descrições externas e atualiza o estado quando o erro desaparece', () => {
    const view = (error?: string) => <Field label="Tipo" hint="Selecione uma opção" error={error}><Select aria-describedby="external" options={[]} /></Field>;
    const { rerender } = render(view('Obrigatório'));
    const input = screen.getByRole('combobox', { name: 'Tipo' });
    expect(input.getAttribute('aria-describedby')?.split(' ')[0]).toBe('external');
    rerender(view());
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(document.getElementById(input.getAttribute('aria-describedby')!.split(' ')[1])?.textContent).toBe('Selecione uma opção');
  });

  it('usa o rótulo do Field também na seleção múltipla', () => {
    render(<Field label="Equipe"><MultiAutocomplete values={[]} onChange={vi.fn()} load={async () => []} placeholder="Pesquise pessoas" /></Field>);
    expect(screen.getByRole('combobox', { name: 'Equipe' })).toBeTruthy();
  });

  it('impede abrir o calendário de um campo desabilitado', () => {
    render(<DateInput disabled value={null} onChange={vi.fn()} />);
    expect((screen.getByRole('button', { name: 'Abrir calendário' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('inicializa o editor em StrictMode e sincroniza conteúdo recebido do formulário', async () => {
    const change = vi.fn();
    const view = (value: string) => <StrictMode><Field label="Descrição"><RichTextEditor value={value} onChange={change} /></Field></StrictMode>;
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
    const load = vi.fn(() => new Promise<{ id: string; label: string }[]>((done) => { resolve = done; }));
    render(<Autocomplete value={null} onChange={vi.fn()} load={load} minChars={2} aria-label="Cliente" />);
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar opções' }));
    const input = screen.getByRole('combobox', { name: 'Pesquisar opções' });
    fireEvent.change(input, { target: { value: 'Maria' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    fireEvent.change(input, { target: { value: 'M' } });
    await act(async () => { resolve([{ id: '1', label: 'Maria antiga' }]); });
    expect(screen.queryByRole('option', { name: 'Maria antiga' })).toBeNull();
    expect(screen.getByRole('option')).toHaveProperty('ariaDisabled', 'true');
    expect(screen.getByText('Digite para pesquisar')).toBeTruthy();
  });

  it('mantém a busca em andamento quando o pai recria o callback e permite selecionar com teclado', async () => {
    vi.useFakeTimers();
    const load = vi.fn(async (_q: string) => [{ id: '1', label: 'Ana' }]);
    const change = vi.fn();
    const view = () => <Autocomplete value={null} onChange={change} load={(q) => load(q)} aria-label="Cliente" />;
    const { rerender } = render(view());
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    rerender(view());
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(load).toHaveBeenCalledTimes(1);
    const option = screen.getByRole('option');
    expect(input.getAttribute('aria-activedescendant')).toBe(option.id);
    expect(document.getElementById(input.getAttribute('aria-controls')!)?.getAttribute('role')).toBe('listbox');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(change).toHaveBeenCalledWith({ id: '1', label: 'Ana' });
  });

  it('Escape fecha somente as sugestões dentro de um modal', () => {
    const close = vi.fn();
    render(<Modal open title="Cadastro" onClose={close}><Autocomplete value={null} onChange={vi.fn()} load={async () => []} aria-label="Cliente" /></Modal>);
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
    render(<Modal open onClose={vi.fn()} title={<span>Editar contato</span>}><TextInput aria-label="Nome" /></Modal>);
    const dialog = screen.getByRole('dialog', { name: 'Editar contato' });
    const input = within(dialog).getByRole('textbox');
    const close = within(dialog).getByRole('button', { name: 'Fechar' });
    input.focus();
    fireEvent.keyDown(input, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: 'Tab' });
    expect(document.activeElement).toBe(input);
  });

  it('ariaLabel explícito nomeia o diálogo mesmo com título visível', () => {
    render(<Modal open onClose={vi.fn()} title="Revisar cálculo" ariaLabel="Tarefa: Revisar cálculo"><TextInput aria-label="Nome" /></Modal>);
    expect(screen.getByRole('dialog', { name: 'Tarefa: Revisar cálculo' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Revisar cálculo' })).toBeTruthy();
  });

  it('respeita labelledBy e mantém o scroll bloqueado até fechar o último modal', () => {
    const closeFirst = vi.fn();
    const closeSecond = vi.fn();
    document.body.style.overflow = 'auto';
    const view = (first: boolean, second = true) => <><h2 id="external-title">Título externo</h2><Modal open={first} onClose={closeFirst} title="Primeiro" /><Modal open={second} onClose={closeSecond} labelledBy="external-title" /></>;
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
    render(<Dropdown trigger={(props) => <IconButton label="Ações" {...props} />} items={[{ label: 'Editar' }, { label: 'Bloqueado', disabled: true, href: '/blocked' }, { label: 'Excluir' }]} />);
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
      const requestClose = async () => (await confirm({ title: 'Descartar alterações?', danger: true, confirmLabel: 'Descartar' })) ? 'allow' as const : 'keep-editing' as const;
      return <Modal open onClose={onClose} requestClose={requestClose} title="Editar contato"><TextInput aria-label="Nome" defaultValue="Maria" /></Modal>;
    }
    render(<FeedbackProvider><Editor /></FeedbackProvider>);
    const dialog = screen.getByRole('dialog', { name: 'Editar contato' });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Nome' }), { target: { value: 'Maria Souza' } });
    fireEvent.keyDown(within(dialog).getByRole('textbox', { name: 'Nome' }), { key: 'Escape' });
    // Segundo pedido enquanto o primeiro aguarda a confirmação (o modal de baixo já está oculto da árvore acessível).
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar', hidden: true }));
    await waitFor(() => expect(screen.getAllByRole('dialog', { name: 'Descartar alterações?' })).toHaveLength(1));
    const confirmDialog = screen.getByRole('dialog', { name: 'Descartar alterações?' });
    expect(document.activeElement).toBe(confirmDialog);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Descartar alterações?' })).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole('textbox', { name: 'Nome' }) as HTMLInputElement).value).toBe('Maria Souza');
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Editar contato' })).getByRole('button', { name: 'Fechar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('cancela a confirmação anterior e resolve a pendente ao desmontar', async () => {
    let confirm!: ReturnType<typeof useConfirm>;
    function Consumer() { confirm = useConfirm(); return null; }
    const { unmount } = render(<FeedbackProvider><Consumer /></FeedbackProvider>);
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => { first = confirm({ title: 'Primeira' }); });
    act(() => { second = confirm({ title: 'Segunda', danger: true }); });
    await expect(first).resolves.toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Segunda' }));
    unmount();
    await expect(second).resolves.toBe(false);
  });
});

describe('tabelas e abas', () => {
  it('usa caixas de seleção de 20px nas listas sem aumentar os campos dos formulários', () => {
    render(<><Checkbox label="Campo de formulário" /><Checkbox size="lg" label="Selecionar lista" /><Table selectable rows={[{ id: 'a' }]} rowKey={row => row.id} columns={[]} /></>);
    expect(screen.getByRole('checkbox', { name: 'Campo de formulário' }).classList.contains('size-4')).toBe(true);
    for (const name of ['Selecionar lista', 'Selecionar todos desta página', 'Selecionar a']) {
      const box = screen.getByRole('checkbox', { name });
      expect(box.classList.contains('size-5')).toBe(true);
      expect(box.classList.contains('size-4')).toBe(false);
    }
  });

  it('permite selecionar todos os resultados sem exigir que suas linhas estejam carregadas', () => {
    const selectAll = vi.fn();
    const change = vi.fn();
    const { rerender } = render(<Table selectable rows={[{ id: 'a' }]} rowKey={row => row.id} selected={[]} onSelectedChange={change} selectionTotal={150} onSelectAllResults={selectAll} columns={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Selecionar todos os 150 resultados' }));
    expect(selectAll).toHaveBeenCalledOnce();
    expect(change).not.toHaveBeenCalled();
    rerender(<Table selectable rows={[{ id: 'a' }]} rowKey={row => row.id} selected={['a', 'fora-da-pagina']} onSelectedChange={change} selectionTotal={150} onSelectAllResults={selectAll} columns={[]} />);
    expect(screen.getByText('2 selecionado(s)')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar a' }));
    expect(change).toHaveBeenCalledWith(['fora-da-pagina']);
    fireEvent.click(screen.getByRole('button', { name: 'Limpar seleção' }));
    expect(change).toHaveBeenLastCalledWith([]);
  });

  it('impede mudanças nas caixas de seleção enquanto busca todos os resultados', () => {
    render(<Table selectable selectingAllResults rows={[{ id: 'a' }]} rowKey={row => row.id} selectionTotal={150} onSelectAllResults={() => {}} columns={[]} />);
    expect(screen.getByRole('button', { name: 'Selecionar todos os 150 resultados' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getAllByRole('checkbox').every(box => box.hasAttribute('disabled'))).toBe(true);
  });

  it('a seleção da página preserva linhas selecionadas em outras páginas', () => {
    const change = vi.fn();
    render(<Table selectable rows={[{ id: 'a' }, { id: 'b' }]} rowKey={(row) => row.id} selected={['a', 'outra-pagina']} onSelectedChange={change} columns={[{ key: 'id', header: 'Nome', render: (row) => row.id }]} />);
    const all = screen.getByRole('checkbox', { name: 'Selecionar todos desta página' }) as HTMLInputElement;
    expect(all.getAttribute('aria-checked')).toBe('mixed');
    fireEvent.click(all);
    expect(change).toHaveBeenCalledWith(['a', 'outra-pagina', 'b']);
  });

  it('expõe a ordenação por um botão e permite abrir a linha com teclado', () => {
    const sort = vi.fn();
    const open = vi.fn();
    render(<Table rows={[{ id: 'a' }]} rowKey={(row) => row.id} onRowClick={open} sort={{ key: 'id', dir: 'asc' }} onSort={sort} columns={[{ key: 'id', header: 'Nome', sortable: true, render: (row) => row.id }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Nome' }));
    expect(sort).toHaveBeenCalledWith({ key: 'id', dir: 'desc' });
    fireEvent.keyDown(screen.getByText('a').closest('tr')!, { key: 'Enter' });
    expect(open).toHaveBeenCalledWith({ id: 'a' });
  });

  it('navega entre abas visíveis com as setas e Home/End', async () => {
    function View() {
      const [tab, setTab] = useState('a');
      return <Tabs value={tab} onChange={setTab} items={[{ key: 'a', label: 'Resumo' }, { key: 'b', label: 'Oculta', hidden: true }, { key: 'c', label: 'Histórico' }]} />;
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
      return <form noValidate onSubmit={(event) => { event.preventDefault(); submit(value); }}><DateInput aria-label="Prazo" value={value} onChange={(next) => { values.push(next); setValue(next); }} /><button type="submit">Salvar data</button></form>;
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
