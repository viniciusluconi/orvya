import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Icon, ICONS, MATERIAL_SYMBOLS_FILLED } from '@orvya/ui';
import { APP_NAV_ICONS, navIcon } from './navIcons';
import { ADMIN_NAV } from './superAdminNav';

afterEach(cleanup);

describe('ícones do menu lateral', () => {
  it('têm a variante preenchida para o item ativo, no menu do escritório e no do Super Admin', () => {
    for (const [item, name] of Object.entries(APP_NAV_ICONS)) expect(ICONS[name] in MATERIAL_SYMBOLS_FILLED, item).toBe(true);
    for (const { label, icon } of ADMIN_NAV) {
      const { container, unmount } = render(<>{navIcon(icon, true)}{navIcon(icon, false)}</>);
      const [active, idle] = [...container.querySelectorAll<HTMLElement>('[data-symbol]')];
      expect(active.dataset.filled, label).toBe('true');
      expect(idle.dataset.filled, label).toBeUndefined();
      unmount();
    }
  });

  it('não repetem o desenho entre destinos (Documentos e Relatórios eram a mesma folha)', () => {
    const names = Object.values(APP_NAV_ICONS);
    expect(new Set(names).size).toBe(names.length);
    const { container } = render(<>{ADMIN_NAV.map(({ to, icon }) => <span key={to}>{icon}</span>)}</>);
    const symbols = [...container.querySelectorAll<HTMLElement>('[data-symbol]')].map((element) => element.dataset.symbol);
    expect(new Set(symbols).size).toBe(symbols.length);
  });

  it('mantém outros conteúdos intactos', () => {
    expect(navIcon('texto', true)).toBe('texto');
    const { container } = render(<>{navIcon(<Icon name="folder" />, true)}</>);
    expect(container.querySelector('[data-symbol="folder"]')?.getAttribute('data-filled')).toBe('true');
  });
});
