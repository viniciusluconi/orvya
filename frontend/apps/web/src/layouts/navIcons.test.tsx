import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Icon, ICON_PATHS } from '@orvya/ui';
import { APP_NAV_ICONS, navIcon } from './navIcons';
import { ADMIN_NAV } from './superAdminNav';

afterEach(cleanup);

/** Símbolo de cada destino do menu do Super Admin, como ele aparece na tela. */
function adminSymbols() {
  const { container, unmount } = render(<>{ADMIN_NAV.map(({ to, icon }) => <span key={to}>{icon}</span>)}</>);
  const symbols = [...container.querySelectorAll<HTMLElement>('[data-symbol]')].map((element) => element.dataset.symbol ?? '');
  unmount();
  return symbols;
}

describe('ícones do menu lateral', () => {
  it('são regulares (contorno) também no item ativo, no menu do escritório e no do Super Admin', () => {
    const icons = [...Object.values(APP_NAV_ICONS).map((name) => <Icon key={name} name={name} />), ...ADMIN_NAV.map(({ icon }) => icon)];
    for (const icon of icons) {
      const { container, unmount } = render(<>{navIcon(icon)}</>);
      const symbol = container.querySelector<HTMLElement>('[data-symbol]');
      expect(symbol?.dataset.filled, symbol?.dataset.symbol).toBeUndefined();
      unmount();
    }
    for (const [item, name] of Object.entries(APP_NAV_ICONS)) expect(name in ICON_PATHS, item).toBe(true);
  });

  it('não repetem o desenho entre destinos, nem entre os dois menus para funções diferentes', () => {
    const app: string[] = Object.values(APP_NAV_ICONS);
    expect(new Set(app).size).toBe(app.length);
    const admin = adminSymbols();
    expect(new Set(admin).size).toBe(admin.length);
    // Só a página inicial e as configurações têm o mesmo desenho nos dois menus: são a mesma função.
    expect(app.filter((symbol) => admin.includes(symbol)).sort()).toEqual(['cog', 'th-large']);
    // Atendimentos (conversas com os clientes) não usa o fone do suporte, que é do Atendimento do Super Admin.
    expect(APP_NAV_ICONS.consultations).toBe('ph-user-sound');
    expect(admin).toContain('user-headset');
  });

  it('tira o preenchimento de quem chega preenchido e mantém outros conteúdos intactos', () => {
    expect(navIcon('texto')).toBe('texto');
    const { container } = render(<>{navIcon(<Icon name="star" filled />)}</>);
    expect(container.querySelector('[data-symbol="star"]')?.hasAttribute('data-filled')).toBe(false);
  });
});
