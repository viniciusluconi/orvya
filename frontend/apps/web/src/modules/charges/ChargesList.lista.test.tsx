import { cleanup, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { carnetRow, chargeRow, chargesPage, mockCharges, openList } from './chargesTestKit';

const perms = vi.hoisted(() => ({ readOnly: false }));
vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  usePerms: () => ({
    can: () => true,
    canCreateActivity: () => true,
    feature: () => true,
    planFeature: () => true,
    readOnly: perms.readOnly,
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  perms.readOnly = false;
});

it('261: o rodapé conta as cobranças do cartão e o carnê diz quanto dele entra no filtro', async () => {
  const carnet = carnetRow('7');
  mockCharges('EFI', () =>
    chargesPage(
      [
        { ...carnet, carnet: { ...carnet.carnet!, matchedCount: 2, matchedValue: '200.00' } },
        chargeRow('b1', { status: 'RECEIVED', statusLabel: 'Recebida', group: 'RECEIVED' }),
      ],
      { chargeCount: 3, totalValue: '350.00' },
    ),
  );
  openList({ status: 'RECEIVED', period: 'this-year' });
  expect((await screen.findByText(/200,00 no filtro/)).textContent).toMatch(/200,00 no filtro/);
  expect(screen.getByText(/3 cobranças em 2 linhas/).textContent).toMatch(/350,00/);
});

it('com cada cobrança numa linha, o rodapé segue só com a quantidade', async () => {
  mockCharges('EFI', () => chargesPage([chargeRow('b1'), chargeRow('b2')], { chargeCount: 2 }));
  openList();
  expect((await screen.findByText(/^2 cobranças/)).textContent).not.toContain('linha');
});

it('02-1b-01: a cobrança e o carnê que passaram do prazo aparecem como expirados, e não cancelados', async () => {
  mockCharges('EFI', () =>
    chargesPage([
      carnetRow('7', { status: 'EXPIRED', statusLabel: 'Expirado', group: null }),
      chargeRow('b1', { status: 'CANCELED', statusLabel: 'Expirada', group: null }),
    ]),
  );
  openList();
  expect(await screen.findByText('Expirado')).toBeTruthy();
  expect(screen.getByText('Expirada')).toBeTruthy();
  expect(screen.queryByText('Cancelada')).toBeNull();
});
