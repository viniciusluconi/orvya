import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import ProfilePage from './ProfilePage';

const account = vi.hoisted(() => ({ user: {} as Record<string, unknown> }));
vi.mock('@/lib/auth', async (original) => ({
  ...(await original<typeof import('@/lib/auth')>()),
  useMe: () => ({
    user: { id: 'u1', name: 'Pessoa', email: 'pessoa@teste.local', platformRole: 'SUPPORT', ...account.user },
  }),
}));
afterEach(() => {
  cleanup();
  account.user = {};
});

function Forgot() {
  return <p>Recuperar {(useLocation().state as { email: string }).email}</p>;
}

function open() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FeedbackProvider>
        <MemoryRouter initialEntries={['/superadmin/profile']}>
          <Routes>
            <Route path="/superadmin/profile" element={<ProfilePage />} />
            <Route path="/forgot-password" element={<Forgot />} />
          </Routes>
        </MemoryRouter>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

it.each([
  ['a Apple', { apple: { email: 'pessoa@privaterelay.appleid.com', linkedAt: null } }],
  ['o Google', { google: { email: 'pessoa@gmail.com', linkedAt: null } }],
])('conta que só entra com %s não pede a senha atual: leva a definir uma por e-mail', (provider, link) => {
  account.user = { ...link, hasPassword: false };
  open();
  expect(screen.getByText('Não definida')).toBeTruthy();
  expect(
    screen.getByText(`Você entra com ${provider}. O código para criar a senha vai por e-mail.`),
  ).toBeTruthy();
  expect(screen.queryByLabelText(/Senha atual/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Alterar senha' })).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'Definir senha' }));
  expect(screen.getByText('Recuperar pessoa@teste.local')).toBeTruthy();
});

it('conta com senha própria troca a senha informando a atual', () => {
  account.user = { hasPassword: true };
  open();
  expect(screen.getByLabelText(/Senha atual/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Alterar senha' })).toBeTruthy();
  expect(screen.queryByText('Não definida')).toBeNull();
});
