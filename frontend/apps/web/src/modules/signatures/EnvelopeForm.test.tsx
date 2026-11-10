import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api, ApiError } from '@/lib/api';
import EnvelopeForm from './EnvelopeForm';

vi.mock('@/lib/auth', () => ({ usePerms: () => ({ readOnly: false }), useMe: () => ({ user: { name: 'Operadora', email: 'operadora@escritorio.com.br' } }) }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('cria e envia documentos de outras páginas e repete somente os que falharam', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(api, 'get').mockImplementation((async (path: string) => ({ id: path.split('/').pop(), status: 'DRAFT', fileName: 'Contrato.pdf', description: path.endsWith('/a') ? 'Contrato A' : 'Contrato B' })) as typeof api.get);
  let failB = true;
  const post = vi.spyOn(api, 'post').mockImplementation((async (path: string, body: any) => {
    if (path.endsWith('/send')) return {};
    if (body.documentId === 'b' && failB) throw new ApiError(403, 'FORBIDDEN', 'Sem permissão para B.');
    return { id: `envelope-${body.documentId}` };
  }) as typeof api.post);
  const created = () => post.mock.calls.filter(([path]) => path === '/signatures');
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[{ pathname: '/app/assinaturas/nova', state: { documentIds: ['a', 'b', 'a'] } }]}><FeedbackProvider><Routes>
    <Route path="/app/assinaturas/nova" element={<EnvelopeForm />} />
    <Route path="/app/assinaturas" element={<p>Lista de envelopes</p>} />
  </Routes></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  expect(screen.queryByRole('textbox', { name: 'Título' })).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: /Nome completo/ }), { target: { value: 'Maria da Silva' } });
  fireEvent.click(screen.getByRole('button', { name: 'Criar e enviar envelopes' }));
  await screen.findByText(/Sem permissão para B/);
  expect(created()).toHaveLength(2);
  expect(created().map(([, body]) => (body as { documentId: string }).documentId)).toEqual(['a', 'b']);
  expect(post.mock.calls.map(([path]) => path)).toContain('/signatures/envelope-a/send');
  expect(created().every(([, body]) => !Object.hasOwn(body as object, 'title'))).toBe(true);
  failB = false;
  fireEvent.click(screen.getByRole('button', { name: 'Criar e enviar envelopes' }));
  await screen.findByText('Lista de envelopes');
  await waitFor(() => expect(created()).toHaveLength(3));
  expect(created().map(([, body]) => (body as { documentId: string }).documentId)).toEqual(['a', 'b', 'b']);
  expect(post.mock.calls.filter(([path]) => path.endsWith('/send')).map(([path]) => path)).toEqual(['/signatures/envelope-a/send', '/signatures/envelope-b/send']);
  client.clear();
});

it('edita rascunhos sem exibir nem reenviar o título antigo e abre a página de links após enviar', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(api, 'get').mockResolvedValue({
    id: 'draft', title: 'Título antigo', status: 'DRAFT', canManage: true,
    message: '', sequential: false, expiresInDays: 30,
    signers: [{ id: 'signer', name: 'Maria da Silva', email: '', cpf: '', delivery: 'LINK', group: 1, requireEmailCode: false, requireIdPhotos: true }],
  });
  const put = vi.spyOn(api, 'put').mockResolvedValue({ id: 'draft' });
  const post = vi.spyOn(api, 'post').mockResolvedValue({});
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/app/assinaturas/draft/editar']}><FeedbackProvider><Routes>
    <Route path="/app/assinaturas/:id/editar" element={<EnvelopeForm />} />
    <Route path="/app/assinaturas/:id/enviado" element={<p>Copiar links</p>} />
  </Routes></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  await screen.findByDisplayValue('Maria da Silva');
  expect(screen.queryByRole('textbox', { name: 'Título' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar e enviar' }));
  await screen.findByText('Copiar links');
  expect(post).toHaveBeenCalledWith('/signatures/draft/send');
  expect(put).toHaveBeenCalledWith('/signatures/draft', expect.objectContaining({ expiresInDays: 30 }));
  expect(put.mock.calls[0][1]).not.toHaveProperty('title');
  client.clear();
});

it('adiciona signatários pela busca e por "Adicionar eu mesmo", no layout do ODSign', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/app/assinaturas/nova']}><FeedbackProvider><Routes>
    <Route path="/app/assinaturas/nova" element={<EnvelopeForm />} />
  </Routes></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  expect(screen.getByRole('heading', { name: 'Novo envio' })).toBeTruthy();
  expect(screen.getByRole('navigation', { name: 'Etapas do envio' }).textContent).toContain('Revisar e enviar');
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar eu mesmo' }));
  expect(await screen.findByDisplayValue('operadora@escritorio.com.br')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Adicionar eu mesmo' })).toBeNull();
  fireEvent.change(screen.getByPlaceholderText('Nome, e-mail ou contato da agenda'), { target: { value: 'joao@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }));
  expect(await screen.findByDisplayValue('joao@example.com')).toBeTruthy();
  expect(screen.getAllByRole('textbox', { name: /Nome completo/ })).toHaveLength(2);
  expect(screen.getByText('0 documentos · 1 signatário')).toBeTruthy();
  client.clear();
});

function openNew() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/app/assinaturas/nova']}><FeedbackProvider><Routes>
    <Route path="/app/assinaturas/nova" element={<EnvelopeForm />} />
    <Route path="/app/assinaturas/:id/enviado" element={<p>Copiar links</p>} />
  </Routes></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  fireEvent.change(screen.getByRole('textbox', { name: /Nome completo/ }), { target: { value: 'Maria da Silva' } });
  return client;
}
const pdfFile = (name: string) => new File(['%PDF-'], name, { type: 'application/pdf' });
const attach = (files: File[]) => fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files } });

it('envia vários arquivos em um envelope só, na ordem escolhida', async () => {
  const client = openNew();
  vi.spyOn(api, 'get').mockResolvedValue({ status: 'DRAFT' });
  const upload = vi.spyOn(api, 'upload').mockResolvedValue({ id: 'envelope' });
  vi.spyOn(api, 'post').mockResolvedValue({});
  attach([pdfFile('Contrato.pdf'), pdfFile('Procuracao.pdf')]);
  expect(await screen.findByText('Procuracao.pdf')).toBeTruthy();
  expect(screen.getByText('2 documentos · 1 signatário')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Mover Procuracao.pdf para cima' }));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar e enviar' }));
  await screen.findByText('Copiar links');
  expect(upload).toHaveBeenCalledOnce();
  const form = upload.mock.calls[0][1];
  expect((form.getAll('files') as File[]).map((f) => f.name)).toEqual(['Procuracao.pdf', 'Contrato.pdf']);
  expect(JSON.parse(form.get('envelope') as string).sources).toEqual([{ upload: 0 }, { upload: 1 }]);
  client.clear();
});

it('não aceita mais de 5 documentos no envelope', async () => {
  const client = openNew();
  attach(Array.from({ length: 6 }, (_, i) => pdfFile(`Documento ${i + 1}.pdf`)));
  expect(await screen.findByText('Documento 5.pdf')).toBeTruthy();
  expect(screen.queryByText('Documento 6.pdf')).toBeNull();
  expect(screen.getByText('5 documentos · 1 signatário')).toBeTruthy();
  expect(document.querySelector('input[type="file"]')).toBeNull();
  client.clear();
});

it('reúne documentos selecionados em uma única assinatura, quando pedido', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(api, 'get').mockResolvedValue({ status: 'DRAFT' });
  const post = vi.spyOn(api, 'post').mockResolvedValue({ id: 'envelope' });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[{ pathname: '/app/assinaturas/nova', state: { documentIds: ['a', 'b'] } }]}><FeedbackProvider><Routes>
    <Route path="/app/assinaturas/nova" element={<EnvelopeForm />} />
    <Route path="/app/assinaturas/:id/enviado" element={<p>Copiar links</p>} />
  </Routes></FeedbackProvider></MemoryRouter></QueryClientProvider>);
  fireEvent.change(screen.getByRole('textbox', { name: /Nome completo/ }), { target: { value: 'Maria da Silva' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Reunir em uma única assinatura' }));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar e enviar' }));
  await screen.findByText('Copiar links');
  const created = post.mock.calls.filter(([path]) => path === '/signatures');
  expect(created).toHaveLength(1);
  expect(created[0][1]).toEqual(expect.objectContaining({ documentIds: ['a', 'b'] }));
  client.clear();
});

it('inicia um editor próprio ao trocar para outro envelope em cache após sair do rascunho', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const envelope = (id: string, name: string) => ({
    id, status: 'DRAFT', canManage: true, message: '', sequential: false, expiresInDays: 30,
    signers: [{ id: `signer-${id}`, name, email: '', cpf: '', delivery: 'LINK', group: 1, requireEmailCode: false, requireIdPhotos: true }],
  });
  client.setQueryData(['signatures', 'a'], envelope('a', 'Signatário A'));
  client.setQueryData(['signatures', 'b'], envelope('b', 'Signatário B'));
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/app/assinaturas/a/editar']}><FeedbackProvider>
    <Link to="/app/assinaturas/b/editar">Outro envelope</Link>
    <Routes><Route path="/app/assinaturas/:id/editar" element={<EnvelopeForm />} /></Routes>
  </FeedbackProvider></MemoryRouter></QueryClientProvider>);
  fireEvent.change(await screen.findByDisplayValue('Signatário A'), { target: { value: 'Rascunho A' } });
  fireEvent.click(screen.getByRole('link', { name: 'Outro envelope' }));
  await screen.findByDisplayValue('Signatário B');
  expect(screen.queryByDisplayValue('Rascunho A')).toBeNull();
  client.clear();
});

it('trocar o documento de origem inicia outro envio sem reaproveitar signatários', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(api, 'get').mockResolvedValue({ id: 'synthetic', fileName: 'Documento.pdf' });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/app/assinaturas/nova?documentId=a']}><FeedbackProvider>
    <Link to="/app/assinaturas/nova?documentId=b">Outro documento</Link>
    <Routes><Route path="/app/assinaturas/nova" element={<EnvelopeForm />} /></Routes>
  </FeedbackProvider></MemoryRouter></QueryClientProvider>);
  fireEvent.change(screen.getByRole('textbox', { name: /Nome completo/ }), { target: { value: 'Signatário do documento A' } });
  fireEvent.click(screen.getByRole('link', { name: 'Outro documento' }));
  await waitFor(() => expect(screen.getByRole<HTMLInputElement>('textbox', { name: /Nome completo/ }).value).toBe(''));
  expect(screen.queryByDisplayValue('Signatário do documento A')).toBeNull();
  client.clear();
});
