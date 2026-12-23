import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { CaptainAccountView } from '@/modules/captain/api';
import CaptainTab from './CaptainTab';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const ACCOUNT: CaptainAccountView = {
  available: true,
  ready: true,
  features: {
    editor: true,
    publications: true,
    matters: true,
    copilot: false,
    knowledge: true,
    research: true,
    triage: true,
  },
  members: 'ALL',
  monthlyCreditLimit: null,
  triagePaused: false,
  usage: {
    month: '2026-12',
    actions: 12,
    planCredits: 100,
    total: 100,
    used: 30.5,
    left: 69.5,
    low: false,
    blocked: false,
  },
};

function open(account: Partial<CaptainAccountView> = {}, path = '/app/config/captain', failed = 0) {
  vi.spyOn(api, 'get').mockImplementation(async (path: string) => {
    if (path === '/captain/usage')
      return {
        month: '2026-12',
        byFeature: { EDITOR: 10, COPILOT: 2 },
        byUser: [{ userId: 'u1', name: 'Ana Souza', credits: 30.5, actions: 12 }],
        failed,
      } as never;
    return { ...ACCOUNT, ...account } as never;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <FeedbackProvider>
          <Routes>
            <Route path="/app/config/:tab" element={<CaptainTab />} />
            <Route path="/app/config/:tab/*" element={<CaptainTab />} />
          </Routes>
        </FeedbackProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('abre nas funcionalidades, com o menu lateral, sem falar de chave nem de provedor', async () => {
  open();
  expect(await screen.findByText('Botão Assistente nos textos')).toBeTruthy();
  expect(screen.getByText('Assistente')).toBeTruthy();
  expect(screen.getByText(/O Assistente aprende com os documentos do escritório/)).toBeTruthy();
  // As seções ficam no menu suspenso do título da seção aberta (SecondarySidebar, 17/12/2026).
  fireEvent.keyDown(screen.getByRole('button', { name: 'Configurações do Assistente: Funcionalidades' }), {
    key: 'Enter',
  });
  // O Radix nomeia o menu pelo botão que o abre (aria-labelledby).
  const nav = await screen.findByRole('menu', { name: /^Configurações do Assistente/ });
  for (const label of ['Funcionalidades', 'Utilização', 'Uso e consumo', 'Assistentes', 'Cenários'])
    expect(nav.textContent).toContain(label);
  expect(screen.queryByText('Toda a equipe')).toBeNull();
  expect(screen.queryByText(/chave/i)).toBeNull();
  expect(screen.queryByText(/ChatGPT|Claude|Anthropic/)).toBeNull();
});

it('mostra quem usa em Utilização e o uso do mês em Uso e consumo', async () => {
  open({}, '/app/config/captain/access');
  expect(await screen.findByText('Toda a equipe')).toBeTruthy();
  cleanup();
  open({}, '/app/config/captain/usage');
  expect(await screen.findByText(/de 100 restantes/)).toBeTruthy();
  expect(screen.getByText(/12 respostas no mês/)).toBeTruthy();
  expect(await screen.findByText('Ana Souza')).toBeTruthy();
});

it('liga uma funcionalidade desligada', async () => {
  open();
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ ...ACCOUNT, features: { ...ACCOUNT.features, copilot: true } } as never);
  fireEvent.click(await screen.findByLabelText('Assistente'));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/captain/account', { features: { copilot: true } }));
});

it('restringe o uso aos administradores', async () => {
  open({}, '/app/config/captain/access');
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...ACCOUNT, members: 'ADMINS' } as never);
  fireEvent.click(await screen.findByLabelText('Só administradores'));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/captain/account', { members: 'ADMINS' }));
});

it('salva e limpa o teto de créditos do mês', async () => {
  // O teto fica em Acesso desde que as configurações do Assistente ganharam o menu lateral (10/12/2026).
  open({}, '/app/config/captain/access');
  const field = await screen.findByLabelText('Teto de créditos por mês');
  const put = vi.spyOn(api, 'put').mockResolvedValue({ ...ACCOUNT, monthlyCreditLimit: 300 } as never);
  fireEvent.change(field, { target: { value: '300' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/captain/account', { monthlyCreditLimit: 300 }));
});

it('fora do plano, explica que o Assistente não está disponível', async () => {
  open({ available: false });
  expect(await screen.findByText(/não está disponível no plano do escritório/)).toBeTruthy();
});

it('com o Assistente indisponível, avisa sem detalhe técnico', async () => {
  open({ ready: false });
  expect(
    await screen.findByText(
      'O Assistente está indisponível no momento. Tente mais tarde. Se continuar, fale com o suporte do Orvya.',
    ),
  ).toBeTruthy();
});

it('a triagem fala em créditos, não em respostas, e diz quando para e que não volta atrás', async () => {
  open();
  const hint = await screen.findByText(/Cada publicação que chega é lida sozinha/);
  expect(hint.textContent).toMatch(/80% dos créditos do mês, somando o chat/);
  expect(hint.textContent).toMatch(/mais de 3 dias/);
  expect(hint.textContent).not.toMatch(/resposta/);
  expect(screen.queryByText(/A triagem automática parou/)).toBeNull();
});

it('com a triagem parada pelos créditos, avisa em Funcionalidades e em Uso e consumo', async () => {
  open({ triagePaused: true });
  expect(await screen.findByText(/A triagem automática parou/)).toBeTruthy();
  cleanup();
  open({ triagePaused: true }, '/app/config/captain/usage');
  expect(await screen.findByText(/A triagem automática parou/)).toBeTruthy();
});

it('conta os pedidos que falharam no singular e no plural', async () => {
  for (const [failed, text] of [
    [1, '1 pedido falhou e não gastou créditos.'],
    [3, '3 pedidos falharam e não gastaram créditos.'],
  ] as const) {
    open({}, '/app/config/captain/usage', failed);
    expect(await screen.findByText(text)).toBeTruthy();
    cleanup();
  }
});
