import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { routes } from './routes';

function Where() {
  const { pathname, search } = useLocation();
  return <p>{`${pathname}${search}`}</p>;
}
vi.mock('./FinancialPage', () => ({ default: Where }));

afterEach(cleanup);

test('o endereço antigo dos avisos de boleto pago abre a fatura', async () => {
  const router = createMemoryRouter([{ path: '/app', children: routes }], {
    initialEntries: ['/app/financial/bills/abc'],
  });
  render(<RouterProvider router={router} />);
  expect(await screen.findByText('/app/financial/bills?bill=abc')).toBeTruthy();
});
