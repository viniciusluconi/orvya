import type React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import SourcePage from './SourcePage';
import OverviewPage from './OverviewPage';
import CredentialsPage from './CredentialsPage';

const role = vi.hoisted(() => ({ value: 'SUPER_ADMIN' }));
vi.mock('@/lib/auth', () => ({
  useMe: () => ({
    user: { id: 'admin', platformRole: role.value, platformAreas: ['PLATFORM'], isPrimarySuperAdmin: false },
    memberships: [],
  }),
}));
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.forEach((c) => c.clear());
  clients.length = 0;
  vi.restoreAllMocks();
  role.value = 'SUPER_ADMIN';
});
// As telas ficam em Integrações › Consultas judiciais; a API continua em /superadmin/api-buscas.
function open(component: React.JSX.Element, path = '/superadmin/integrations/courts/datajud') {
  const q = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(q);
  render(
    <QueryClientProvider client={q}>
      <MemoryRouter initialEntries={[path]}>
        <FeedbackProvider>
          <Routes>
            <Route path="/superadmin/integrations/courts/*" element={component} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const source = {
  enabled: false,
  configured: true,
  identity: null,
  config: {},
  lastTest: null,
  lastUsedAt: null,
  usage: null,
  info: null,
  runs: [],
  secrets: { apiKey: { configured: true, masked: '••••1234' } },
};
it('mostra a integração ligada conforme gravado e envia a marcação alterada', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ ...source, enabled: true });
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...source, enabled: false });
  open(<SourcePage />);
  const checkbox = await screen.findByRole('checkbox', { name: 'Integração ligada' });
  expect(checkbox.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(checkbox);
  expect(checkbox.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/superadmin/api-buscas/sources/DATAJUD', { enabled: false, apiKey: '' }),
  );
  fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));
  await waitFor(() =>
    expect(put).toHaveBeenLastCalledWith('/superadmin/api-buscas/sources/DATAJUD', { enabled: true, apiKey: '' }),
  );
});
it('envia a chave digitada, limpa o campo e mantém credenciais em branco no próximo salvamento', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(source);
  const put = vi.spyOn(api, 'put').mockResolvedValue(source);
  open(<SourcePage />);
  const input = await screen.findByLabelText('Chave pública do DataJud');
  fireEvent.change(input, { target: { value: 'test-only-secret-key' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/superadmin/api-buscas/sources/DATAJUD', {
      enabled: false,
      apiKey: 'test-only-secret-key',
    }),
  );
  await waitFor(() => expect((input as HTMLInputElement).value).toBe(''));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar configurações' }));
  await waitFor(() =>
    expect(put).toHaveBeenLastCalledWith('/superadmin/api-buscas/sources/DATAJUD', {
      enabled: false,
      apiKey: '',
    }),
  );
});
it('confirma a remoção e chama o endpoint da credencial correta', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(source);
  const del = vi.spyOn(api, 'del').mockResolvedValue(undefined);
  open(<SourcePage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Remover credenciais' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remover' }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/superadmin/api-buscas/sources/DATAJUD'));
});
it('o teste de conexão informa o andamento e o desfecho no mesmo aviso, sem banner de resultado', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(source);
  let finish: (value: unknown) => void = () => {};
  const post = vi.spyOn(api, 'post').mockImplementation(() => new Promise((resolve) => { finish = resolve; }) as never);
  open(<SourcePage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Testar conexão' }));
  await screen.findByText('Testando conexão…');
  expect(post).toHaveBeenCalledWith('/superadmin/api-buscas/sources/DATAJUD/test', {});
  finish({ ok: false, message: 'Chave recusada pelo DataJud.', steps: [{ label: 'Autenticação', ok: false, message: 'recusada' }] });
  await waitFor(() => expect(document.querySelector('[data-sonner-toast][data-type="error"]')?.textContent).toContain('Chave recusada pelo DataJud.'));
  expect(document.querySelector('[data-sonner-toast][data-type="loading"]')).toBeNull();
  expect(screen.queryByText('Teste com falha')).toBeNull();
  expect(within(screen.getByRole('list', { name: 'Etapas do teste' })).getByText(/Autenticação: recusada/)).toBeTruthy();
});
it('suporte consulta a configuração sem botões de alteração ou teste', async () => {
  role.value = 'SUPPORT';
  vi.spyOn(api, 'get').mockResolvedValue(source);
  open(<SourcePage />);
  await screen.findByLabelText('Chave pública do DataJud');
  expect(screen.queryByRole('button', { name: 'Salvar configurações' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Testar conexão' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Remover credenciais' })).toBeNull();
  expect(screen.getByLabelText('Chave pública do DataJud').matches(':disabled')).toBe(true);
});
it('filtra tribunais sem confundir conector desativado com conexão funcionando', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    summary: { working: 0, problem: 0, disabled: 2, unverified: 0 },
    captcha: { status: 'UNVERIFIED', message: 'Não configurado' },
    courts: [
      {
        court: 'TJSP',
        slug: 'tjsp',
        label: 'TJSP',
        systemLabel: 'e-SAJ',
        status: 'DISABLED',
        message: 'Desativado',
        success: 0,
        notFound: 0,
        errors: 0,
        officesServed: 0,
        costUsd: null,
        lastQueryAt: null,
      },
      {
        court: 'TRT2',
        slug: 'trt2',
        label: 'TRT2',
        systemLabel: 'PJe',
        status: 'DISABLED',
        message: 'Desativado',
        success: 0,
        notFound: 0,
        errors: 0,
        officesServed: 0,
        costUsd: null,
        lastQueryAt: null,
      },
    ],
  });
  open(<OverviewPage />, '/superadmin/integrations/courts');
  await screen.findByRole('link', { name: 'TJSP' });
  expect(api.get).toHaveBeenCalledWith('/superadmin/api-buscas', { period: '7d' }, expect.anything());
  expect(screen.getByRole('link', { name: 'TRT2' }).getAttribute('href')).toBe('/superadmin/integrations/courts/tribunais/trt2');
  fireEvent.click(screen.getByRole('button', { name: 'Pesquisar' }));
  fireEvent.change(screen.getByLabelText('Buscar tribunal'), { target: { value: 'TRT' } });
  expect(screen.queryByRole('link', { name: 'TJSP' })).toBeNull();
  expect(screen.getByRole('link', { name: 'TRT2' })).toBeTruthy();
});
it('exibe apenas a identidade mascarada da lista consolidada', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    items: [
      {
        key: 'DATAJUD',
        label: 'DataJud',
        kind: 'Chave pública',
        status: 'UNVERIFIED',
        identity: '••••1234',
        secondFactor: null,
        expiresAt: null,
        usedBy: ['Enriquecimento'],
        lastTest: null,
        lastUsedAt: null,
        changedAt: null,
        editHref: '/superadmin/api-buscas/datajud',
      },
    ],
  });
  open(<CredentialsPage />, '/superadmin/integrations/courts/credenciais');
  await screen.findByText('••••1234');
  expect(api.get).toHaveBeenCalledWith('/superadmin/api-buscas/credentials', {}, expect.anything());
  expect(screen.getByText('Não verificado')).toBeTruthy();
  // O endereço vem da API (formato antigo); a rota antiga redireciona para Integrações › Consultas judiciais.
  expect(screen.getByRole('link', { name: 'Abrir configuração' }).getAttribute('href')).toBe(
    '/superadmin/api-buscas/datajud',
  );
});
