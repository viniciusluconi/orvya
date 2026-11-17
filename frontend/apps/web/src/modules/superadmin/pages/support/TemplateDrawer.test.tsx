import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { TemplateDrawer } from './TemplateDrawer';
import type { SendableTemplate, SupportDetail } from './types';

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.restoreAllMocks();
});

const UNCONFIRMED = 'A pessoa não aceitou novidades e ofertas no app: envie só se ela pediu ou concordou em receber ofertas por aqui.';
const REFUSED = 'A pessoa pediu para não receber novidades e ofertas: modelos de Marketing não saem para ela.';
const template = (t: Partial<SendableTemplate> & Pick<SendableTemplate, 'id' | 'name'>): SendableTemplate => ({
  language: 'Português (Brasil)', category: 'UTILITY', categoryLabel: 'Utilidade', blocked: null, notice: null,
  preview: { header: null, body: 'Olá, {{1}}! Tudo certo por aí?', footer: null, buttons: [] },
  fields: [{ key: 'body.1', component: 'body', label: 'Nome', hint: 'Nome', value: 'Maria' }],
  ...t,
});
const marketing = { category: 'MARKETING', categoryLabel: 'Marketing', preview: { header: null, body: 'Oi, {{1}}! Black November no *Orvya*.', footer: null, buttons: [{ type: 'QUICK_REPLY', text: 'Parar promoções' }] } };
// Marketing primeiro de propósito: a escolha inicial continua sendo a de Utilidade.
const TEMPLATES = [
  template({ id: 't-oferta', name: 'orvya_oferta', ...marketing, notice: UNCONFIRMED }),
  template({ id: 't-retomar', name: 'orvya_retomar_atendimento' }),
  template({ id: 't-anual', name: 'orvya_plano_anual', ...marketing, blocked: REFUSED }),
];
const CONVERSATION = { id: 'c1', title: 'Maria Silva', contact: { phone: '+55 45 99182-7364' } } as unknown as SupportDetail;

function renderDrawer(templates: SendableTemplate[] = TEMPLATES) {
  vi.spyOn(api, 'get').mockResolvedValue({ templates } as never);
  const post = vi.spyOn(api, 'post').mockResolvedValue({ messages: [] } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const onSent = vi.fn();
  render(<QueryClientProvider client={client}><FeedbackProvider><TemplateDrawer conversation={CONVERSATION} onClose={vi.fn()} onSent={onSent} /></FeedbackProvider></QueryClientProvider>);
  return { post, onSent };
}

describe('Atendimento › Enviar modelo', () => {
  it('começa por Utilidade e mostra a categoria de cada modelo na lista', async () => {
    renderDrawer();
    const dialog = within(await screen.findByRole('dialog', { name: 'Enviar modelo' }));
    const select = await dialog.findByLabelText('Modelo') as HTMLSelectElement;
    expect(select.value).toBe('t-retomar');
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      'orvya_oferta · Marketing · Português (Brasil)',
      'orvya_retomar_atendimento · Utilidade · Português (Brasil)',
      'orvya_plano_anual · Marketing · Português (Brasil)',
    ]);
    expect(dialog.queryByText(UNCONFIRMED)).toBeNull();
    expect(dialog.getByText(/Marketing custa mais que Utilidade/)).toBeTruthy();
  });

  it('Marketing sem o aceite de novidades mostra o aviso e sai', async () => {
    const { post, onSent } = renderDrawer();
    const dialog = within(await screen.findByRole('dialog', { name: 'Enviar modelo' }));
    fireEvent.change(await dialog.findByLabelText('Modelo'), { target: { value: 't-oferta' } });
    expect(await dialog.findByText(UNCONFIRMED)).toBeTruthy();
    const send = dialog.getByRole('button', { name: 'Enviar modelo' }) as HTMLButtonElement;
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/superadmin/support/conversations/c1/templates', { templateId: 't-oferta', values: [{ key: 'body.1', value: 'Maria' }] });
  });

  it('Marketing para quem pediu para parar fica bloqueado', async () => {
    const { post } = renderDrawer();
    const dialog = within(await screen.findByRole('dialog', { name: 'Enviar modelo' }));
    fireEvent.change(await dialog.findByLabelText('Modelo'), { target: { value: 't-anual' } });
    expect(await dialog.findByText(REFUSED)).toBeTruthy();
    const send = dialog.getByRole('button', { name: 'Enviar modelo' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(send);
    expect(post).not.toHaveBeenCalled();
  });

  it('só com Marketing, ele é a escolha inicial', async () => {
    renderDrawer([TEMPLATES[0]]);
    const dialog = within(await screen.findByRole('dialog', { name: 'Enviar modelo' }));
    expect((await dialog.findByLabelText('Modelo') as HTMLSelectElement).value).toBe('t-oferta');
    expect(dialog.getByText(UNCONFIRMED)).toBeTruthy();
  });

  it('o cupom é digitado uma vez e vai no texto e no botão Copiar código', async () => {
    const coupon = template({
      id: 't-cupom', name: 'orvya_campanha_cupom', ...marketing,
      preview: { header: '{{1}}: cupom para você', body: 'Olá, {{1}}! Use o código *{{2}}* no Orvya.', footer: null, buttons: [{ type: 'COPY_CODE', text: 'Copiar código' }, { type: 'QUICK_REPLY', text: 'Parar promoções' }] },
      fields: [
        { key: 'header.1', component: 'header', label: 'Nome da campanha', hint: 'Cabeçalho {{1}}', value: '', variable: 'campanha' },
        { key: 'body.1', component: 'body', label: 'Nome da pessoa', hint: 'Corpo {{1}}', value: 'Maria', variable: 'nome' },
        { key: 'body.2', component: 'body', label: 'Código do cupom', hint: 'Corpo {{2}}', value: '', variable: 'cupom' },
        { key: 'button.0', component: 'button', label: 'Código do cupom', hint: 'Vai no botão Copiar código (até 20 caracteres).', value: '', variable: 'cupom', kind: 'copy_code' },
      ],
    });
    const { post, onSent } = renderDrawer([coupon]);
    const dialog = within(await screen.findByRole('dialog', { name: 'Enviar modelo' }));
    const inputs = await dialog.findAllByLabelText(/Código do cupom/);
    expect(inputs).toHaveLength(1);
    expect((inputs[0] as HTMLInputElement).maxLength).toBe(20);
    expect(dialog.getByText('Vai também no botão Copiar código (até 20 caracteres).')).toBeTruthy();
    fireEvent.change(dialog.getByLabelText(/Nome da campanha/), { target: { value: 'Black November' } });
    fireEvent.change(inputs[0], { target: { value: 'BLACK10' } });
    expect(dialog.getByText('Black November: cupom para você')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Enviar modelo' }));
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/superadmin/support/conversations/c1/templates', {
      templateId: 't-cupom',
      values: [{ key: 'header.1', value: 'Black November' }, { key: 'body.1', value: 'Maria' }, { key: 'body.2', value: 'BLACK10' }, { key: 'button.0', value: 'BLACK10' }],
    });
  });
});
