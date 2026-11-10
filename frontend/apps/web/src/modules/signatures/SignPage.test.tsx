import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { FeedbackProvider } from '@orvya/ui';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import SignPage from './SignPage';

const pdf = vi.hoisted(() => ({ loads: true }));
vi.mock('./PdfPages', async () => {
  const { useEffect } = await import('react');
  return { PdfPages: ({ onLoad }: { onLoad?: (pages: number) => void }) => { useEffect(() => { if (pdf.loads) onLoad?.(1); }, [onLoad]); return <div>Documento de teste</div>; }, pdfFieldClass: '', pdfOverlayClass: '' };
});
vi.mock('./IdCapture', () => ({ IdCapture: () => null }));
const clients: QueryClient[] = [];
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(api, 'get').mockResolvedValue({ title: 'Contrato de teste', officeName: 'Escritório fictício', status: 'IN_PROGRESS', signerStatus: 'PENDING', signerName: 'Signatário fictício',
    email: null, expiresAt: '2026-12-03', fields: [], requireEmailCode: false, codeVerified: false, requireIdPhotos: true,
    idPhotos: [{ side: 'FRONT', kind: 'RG' }, { side: 'BACK', kind: 'RG' }], consentText: 'Consentimento de teste', sealStatus: null, publicCode: 'demo' });
});
afterEach(() => { pdf.loads = true; cleanup(); clients.splice(0).forEach(client => client.clear()); vi.restoreAllMocks(); });
async function open() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(qc);
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={['/s/demo']}><FeedbackProvider><Routes><Route path="/s/:token" element={<SignPage />} /></Routes></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Li o documento, continuar' }));
  fireEvent.change(screen.getByPlaceholderText('000.000.000-00'), { target: { value: '52998224725' } });
  return await screen.findByRole('textbox', { name: /Data de nascimento/ });
}
it('permite digitar o nascimento com teclado normal, sem calendário, e envia a data ISO', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  const input = await open() as HTMLInputElement;
  expect(input.type).toBe('text');
  expect(input.inputMode).toBe('text');
  fireEvent.change(input, { target: { value: '25061990' } });
  expect(input.value).toBe('25/06/1990');
  expect(screen.queryByRole('button', { name: /Abrir calendário/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
  await screen.findByText('Confirmação');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Consentimento de teste' }));
  fireEvent.click(screen.getByRole('button', { name: 'Assinar documento' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/public/signatures/demo/sign', expect.objectContaining({ birthDate: '1990-06-25' })));
});
it.each(['31/02/1990', '01/01/2999', '25/06/19'])('mantém a validação de nascimento inválido: %s', async (birthDate) => {
  const input = await open();
  fireEvent.change(input, { target: { value: birthDate } });
  fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
  await screen.findByText('Informe uma data de nascimento válida.');
  expect(screen.getByRole('textbox', { name: /Data de nascimento/ })).toBeTruthy();
});

it('mostra só o documento, sem campanha nem painel da marca', async () => {
  await open();
  expect(screen.queryByRole('complementary', { name: 'Orvya' })).toBeNull();
  expect(screen.queryByText(/Black/)).toBeNull();
  expect(api.get).not.toHaveBeenCalledWith('/plans', undefined, expect.anything());
});

it('depois do selo, oferece a via de cada documento', async () => {
  vi.mocked(api.get).mockResolvedValue({ title: 'Contrato', officeName: 'Escritório', status: 'COMPLETED', signerStatus: 'SIGNED', sealStatus: 'READY', publicCode: 'AAA',
    documents: [{ position: 0, title: 'Contrato', publicCode: 'AAA' }, { position: 1, title: 'Procuração', publicCode: 'BBB' }] });
  const download = vi.spyOn(api, 'download').mockResolvedValue(undefined as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(qc);
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={['/s/demo']}><FeedbackProvider><Routes><Route path="/s/:token" element={<SignPage />} /></Routes></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Baixar Procuração' }));
  expect(screen.getByRole('button', { name: 'Baixar Contrato' })).toBeTruthy();
  await waitFor(() => expect(download).toHaveBeenCalledWith('/public/signatures/demo/final', { position: 1 }));
  expect(screen.getAllByRole('link', { name: 'Verificar documento' }).map((a) => a.getAttribute('href'))).toEqual(['/verificar?code=AAA', '/verificar?code=BBB']);
});

it('não confirma a leitura enquanto o documento não abriu', async () => {
  pdf.loads = false;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }); clients.push(qc);
  render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={['/s/demo']}><FeedbackProvider><Routes><Route path="/s/:token" element={<SignPage />} /></Routes></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Li o documento, continuar' }));
  await screen.findByText('Aguarde o documento abrir para revisá-lo antes de continuar.');
  expect(screen.queryByPlaceholderText('000.000.000-00')).toBeNull();
});

it('mantém a assinatura em andamento até a página confirmar o registro', async () => {
  let refreshed!: () => void;
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  const input = await open();
  fireEvent.change(input, { target: { value: '25061990' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
  await screen.findByText('Confirmação');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Consentimento de teste' }));
  vi.mocked(api.get).mockImplementation(() => new Promise((resolve) => { refreshed = () => resolve({ title: 'Contrato de teste', officeName: 'Escritório fictício', status: 'COMPLETED', signerStatus: 'SIGNED', sealStatus: null, publicCode: 'demo', documents: [] }); }) as never);
  fireEvent.click(screen.getByRole('button', { name: 'Assinar documento' }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(refreshed).toBeTypeOf('function'));
  expect((screen.getByRole('button', { name: 'Assinar documento' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Assinar documento' }));
  refreshed();
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Assinar documento' })).toBeNull());
  expect(post).toHaveBeenCalledTimes(1);
});
