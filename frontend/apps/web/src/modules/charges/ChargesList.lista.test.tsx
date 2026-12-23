import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { closeDocumentViewer, getCurrentDocument } from '@/components/document-viewer/viewerStore';
import { api } from '@/lib/api';
import type { ChargeRow } from './api';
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

// A emissão tem os próprios testes: aqui interessa só o que a lista faz com a cobrança emitida.
const issued = vi.hoisted(() => ({ row: null as unknown }));
vi.mock('./ChargeFormModal', () => ({
  ChargeFormModal: ({ onSaved }: { onSaved: (row: ChargeRow, print: boolean) => void }) => (
    <button onClick={() => onSaved(issued.row as ChargeRow, true)}>Emitir e imprimir</button>
  ),
}));

/** Arquivo baixado sem os boletos `ids`, como a API avisa no cabeçalho. */
const without = (ids: string) => new Headers({ 'X-Boletos-Indisponiveis': ids });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Seleciona todas as linhas e abre uma ação do lote. */
async function bulk(action: string) {
  await screen.findAllByText(/^Cliente /);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Selecionar todos desta página' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Mais' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: action }));
}

afterEach(() => {
  closeDocumentViewer();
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

it('02-1b-05: diz quantos boletos ficaram fora do arquivo baixado, e de quem', async () => {
  mockCharges('EFI', () => chargesPage([chargeRow('1'), chargeRow('2'), chargeRow('3')]));
  vi.spyOn(api, 'download').mockImplementation(async (_p, _q, _n, onHeaders) => onHeaders?.(without('2')));
  openList();
  await bulk('Baixar boletos');
  expect(await screen.findByText('1 boleto ficou fora do arquivo.')).toBeTruthy();
  expect(screen.getAllByText(/Cliente 2/).length).toBe(2);
  expect(screen.queryByText('Boletos baixados.')).toBeNull();
});

it('02-T2-17: o lote com mais de 50 soma os que ficaram fora em cada arquivo', async () => {
  const rows = Array.from({ length: 60 }, (_, i) => chargeRow(String(i)));
  mockCharges('EFI', () => chargesPage(rows));
  const missing = ['1,2,3', '55'];
  const download = vi
    .spyOn(api, 'download')
    .mockImplementation(async (_p, _q, _n, onHeaders) => onHeaders?.(without(missing.shift()!)));
  openList();
  await bulk('Baixar boletos');
  expect(await screen.findByText('4 boletos ficaram fora do arquivo.')).toBeTruthy();
  expect(download).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/Cliente 1, Cliente 2, Cliente 3 e mais 1/)).toBeTruthy();
});

it('02-1b-05: ao imprimir, o aviso sai junto com o visualizador', async () => {
  mockCharges('EFI', () => chargesPage([chargeRow('1'), chargeRow('2')]));
  vi.spyOn(api, 'file').mockImplementation(async (_p, _q, _n, _s, onHeaders) => {
    onHeaders?.(without('1,2'));
    return { blob: new Blob(['%PDF-']), name: 'boletos.pdf', type: 'application/pdf' };
  });
  openList();
  await bulk('Imprimir boletos');
  await getCurrentDocument()!.load(new AbortController().signal);
  expect(await screen.findByText('2 boletos ficaram fora do arquivo.')).toBeTruthy();
});

it('02-T2-16: imprimir depois de emitir abre todas as parcelas do carnê ou do parcelamento', async () => {
  issued.row = chargeRow('p1', { installment: '77', installmentNumber: 1 });
  for (const provider of ['EFI', 'ASAAS'] as const) {
    mockCharges(provider, () => chargesPage([chargeRow('1')]));
    openList({}, '/', true);
    fireEvent.click(await screen.findByRole('button', { name: 'Emitir e imprimir' }));
    expect(getCurrentDocument()?.tabUrl).toContain('ids=carnet%3A77');
    expect(getCurrentDocument()?.name).toBe('boletos.pdf');
    closeDocumentViewer();
    cleanup();
  }
});

it('02-1b-14: com a Efí fora do ar mostra o que já foi sincronizado, avisa e deixa tentar de novo', async () => {
  mockCharges('EFI', () =>
    chargesPage([chargeRow('1')], {
      mirror: {
        syncedAt: new Date(Date.now() - 7_200_000).toISOString(),
        from: '2025-08-10',
        problem: 'UNAVAILABLE',
        message: 'A Efí limitou as consultas.',
      },
    }),
  );
  const post = vi.spyOn(api, 'post').mockResolvedValue({ written: 0 } as never);
  openList();
  expect(await screen.findByText('Cliente 1')).toBeTruthy();
  expect(screen.getByText('Lista sem as últimas mudanças da Efí')).toBeTruthy();
  expect(screen.getByText(/A Efí limitou as consultas.*sincronizado há 2 h/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Sincronizar agora' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/financial/charges/sync', { accountId: 'acc' }));
});

it('02-1b-16: sincronização ocupada não vira "nenhuma mudança", e a lista avisa que pode estar incompleta', async () => {
  mockCharges('EFI', () =>
    chargesPage([chargeRow('1')], {
      mirror: { syncedAt: null, from: null, problem: 'BUSY', message: null },
    }),
  );
  vi.spyOn(api, 'post').mockResolvedValue({ written: 0, listed: 0, busy: true } as never);
  openList();
  expect(await screen.findByText('Sincronização com a Efí em andamento')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Sincronizar com a Efí' }));
  expect(await screen.findByText('Outra sincronização com a Efí já está em andamento.')).toBeTruthy();
  expect(screen.queryByText(/nenhuma mudança/)).toBeNull();
});

it('02-1b-15: "Todo o período" diz desde quando as cobranças foram trazidas', async () => {
  const mirror = { syncedAt: '2026-12-01T10:00:00.000Z', from: '2025-08-10', problem: null, message: null };
  mockCharges('EFI', () => chargesPage([chargeRow('1')], { mirror }));
  openList();
  expect(await screen.findByText(/emitidas desde 10\/08\/2025/)).toBeTruthy();
  cleanup();
  openList({ period: 'this-month' });
  await screen.findByText('Cliente 1');
  expect(screen.queryByText(/emitidas desde/)).toBeNull();
});
