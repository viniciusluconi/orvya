import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState, type CSSProperties } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SecondarySidebar, Tabs } from '@orvya/ui';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** O jsdom não tem PointerEvent; entrar e sair não sobem na árvore, como no navegador. */
const pointer = (el: Element, type: string, pointerType: string) =>
  act(() => {
    const event = new MouseEvent(type, { bubbles: !/enter|leave/.test(type), cancelable: true, button: 0 });
    el.dispatchEvent(Object.assign(event, { pointerType }));
  });
/** Toque curto: o navegador entra, aperta, solta, sai e só então clica. */
function tap(el: Element, tab: Element) {
  pointer(tab, 'pointerenter', 'touch');
  pointer(el, 'pointerdown', 'touch');
  pointer(el, 'pointerup', 'touch');
  pointer(tab, 'pointerleave', 'touch');
  fireEvent.click(el);
}
const menu = () => screen.queryByRole('menu');

/** As seções declaradas na aba (`sectionMenu`), como em Financeiro e no processo. */
function DeclaredTabs() {
  return (
    <>
      <input aria-label="Busca" />
      <Tabs
        ariaLabel="Abas"
        value="records"
        items={[
          { key: 'records', label: 'Lançamentos', to: '/records' },
          {
            key: 'settings',
            label: 'Configurações',
            to: '/settings',
            sectionMenu: [
              { key: 'accounts', label: 'Contas', to: '/settings/accounts' },
              { key: 'categories', label: 'Categorias', to: '/settings/categories' },
            ],
          },
        ]}
      />
    </>
  );
}

/** As seções da página, no menu da aba ativa da barra acima. */
function PageSections({ barStyle, declared }: { barStyle?: CSSProperties; declared?: boolean }) {
  const [value, setValue] = useState('users');
  return (
    <>
      <input aria-label="Busca" />
      <div data-testid="bar" style={barStyle}>
        <Tabs
          ariaLabel="Abas"
          value="access"
          items={[
            { key: 'office', label: 'Escritório', to: '/office' },
            {
              key: 'access',
              label: 'Acesso',
              to: '/access',
              sectionMenu: declared ? [{ key: 'users', label: 'Usuários', to: '/access/users' }] : undefined,
            },
          ]}
        />
      </div>
      <SecondarySidebar
        ariaLabel="Seções do acesso"
        value={value}
        onChange={setValue}
        items={[
          { key: 'users', label: 'Usuários' },
          { key: 'clients', label: 'Clientes' },
        ]}
      >
        <p>Conteúdo de {value}</p>
      </SecondarySidebar>
    </>
  );
}

describe.each([
  ['seções declaradas na aba', <DeclaredTabs key="a" />, 'Configurações', 'Categorias'],
  ['seções da página na aba', <PageSections key="b" />, 'Seções do acesso: Usuários', 'Clientes'],
])('menu de seções: %s', (_name, view, triggerName, lastItem) => {
  const setup = () => {
    render(view);
    const trigger = screen.getByRole('button', { name: triggerName });
    return { trigger, tab: trigger.closest('.orvya-tab')!, field: screen.getByLabelText('Busca') };
  };

  it('no toque, a seta abre o menu e ele fica aberto; o segundo toque fecha', () => {
    const { trigger, tab } = setup();
    tap(trigger, tab);
    wait(1000);
    expect(menu()).toBeTruthy();
    // Rolar ou encostar no menu com o dedo também não o fecha.
    pointer(menu()!, 'pointerout', 'touch');
    wait(1000);
    expect(screen.getByRole('menuitem', { name: lastItem })).toBeTruthy();
    tap(trigger, tab);
    wait(1000);
    expect(menu()).toBeNull();
  });

  it('com o mouse, abre sobre a aba e fecha ao sair, sem tirar o foco do campo', () => {
    const { trigger, tab, field } = setup();
    field.focus();
    pointer(tab, 'pointerenter', 'mouse');
    wait(10);
    expect(menu()).toBeTruthy();
    expect(document.activeElement).toBe(field);
    // Atravessar o menu também não rouba o que está sendo digitado.
    const item = screen.getByRole('menuitem', { name: lastItem });
    pointer(item, 'pointermove', 'mouse');
    pointer(item, 'pointerout', 'mouse');
    expect(document.activeElement).toBe(field);
    pointer(tab, 'pointerleave', 'mouse');
    wait(1000);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(document.activeElement).not.toBe(trigger);
  });

  it('o mouse que salta da aba para o menu o mantém aberto e abre a seção', () => {
    const { tab } = setup();
    pointer(tab, 'pointerenter', 'mouse');
    wait(300);
    // O React avisa a entrada no menu já no `pointerout` da aba, antes do `pointerleave` dela.
    const item = screen.getByRole('menuitem', { name: lastItem });
    pointer(tab, 'pointerleave', 'mouse');
    pointer(item, 'pointermove', 'mouse');
    wait(1000);
    expect(item.isConnected).toBe(true);
    fireEvent.click(item);
    expect(menu()).toBeNull();
  });

  it('o clique na seta mantém aberto o menu que o mouse abriu, e o seguinte fecha', () => {
    const { trigger, tab } = setup();
    pointer(tab, 'pointerenter', 'mouse');
    wait(300);
    pointer(trigger, 'pointerdown', 'mouse');
    fireEvent.click(trigger);
    wait(300);
    expect(menu()).toBeTruthy();
    expect(menu()!.contains(document.activeElement)).toBe(true);
    pointer(trigger, 'pointerdown', 'mouse');
    fireEvent.click(trigger);
    wait(300);
    expect(menu()).toBeNull();
  });

  it('pelo teclado, o foco vai para o menu e volta para a seta', () => {
    const { trigger, tab } = setup();
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    wait(10);
    expect(menu()!.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    wait(300);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(trigger);
    // Com o mouse parado sobre a aba, o Enter na seta leva ao menu já aberto em vez de fechá-lo.
    pointer(tab, 'pointerenter', 'mouse');
    wait(10);
    expect(document.activeElement).toBe(trigger);
    fireEvent.keyDown(trigger, { key: 'Enter' });
    wait(10);
    expect(menu()!.contains(document.activeElement)).toBe(true);
  });
});

describe('barra de abas escondida pela largura da tela', () => {
  const resize = (display: string) => {
    screen.getByTestId('bar').style.display = display;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
  };
  const titleButton = () =>
    screen.queryAllByRole('button', { name: /^Seções do acesso/ }).find((el) => el.closest('h2'));

  it.each([true, false])('o título abre as seções (declaradas na aba: %s)', (declared) => {
    render(<PageSections declared={declared} barStyle={{ display: 'none' }} />);
    tap(titleButton()!, titleButton()!);
    wait(1000);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clientes' }));
    expect(screen.getByText('Conteúdo de clients')).toBeTruthy();
  });

  it.each([true, false])('acompanha a mudança de largura nos dois sentidos (declaradas: %s)', (declared) => {
    render(<PageSections declared={declared} />);
    expect(titleButton()).toBeUndefined();
    resize('none');
    expect(titleButton()).toBeTruthy();
    resize('');
    expect(titleButton()).toBeUndefined();
    expect(screen.getByRole('heading', { name: 'Usuários' })).toBeTruthy();
    // Com seções declaradas, a aba inteira é o botão; sem elas, é a seta posta dentro da aba.
    expect(document.querySelectorAll('button.orvya-tab [data-tab-sections]')).toHaveLength(declared ? 1 : 0);
    expect(document.querySelectorAll('.orvya-tab [role="button"]')).toHaveLength(declared ? 0 : 1);
  });
});
