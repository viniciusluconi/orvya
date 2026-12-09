import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import { routes } from './routes';

afterEach(cleanup);

function Destination() {
  const { pathname, search, hash } = useLocation();
  return (
    <div>
      {pathname}
      {search}
      {hash}
    </div>
  );
}

it.each([
  ['/app/billing', '/app/financial/honoraries'],
  ['/app/billing/honoraries', '/app/financial/honoraries/honoraries'],
  ['/app/billing/expenses?q=cliente#lista', '/app/financial/honoraries/expenses?q=cliente#lista'],
])('redireciona %s para a aba Honorários', async (from, to) => {
  const router = createMemoryRouter(
    [
      { path: '/app', children: routes },
      { path: '/app/financial/honoraries/*', element: <Destination /> },
    ],
    { initialEntries: [from] },
  );
  render(<RouterProvider router={router} />);
  expect(await screen.findByText(to)).toBeTruthy();
});
