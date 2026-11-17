import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { api } from '@/lib/api';
import { WhatsAppTemplateDrawer } from './WhatsAppTemplateDrawer';
import type { TemplateCatalog } from './types';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const CATALOG: TemplateCatalog = {
  templates: [],
  languages: [{ value: 'pt_BR', label: 'Português (Brasil)' }],
  categories: [{ value: 'UTILITY', label: 'Utilidade' }, { value: 'MARKETING', label: 'Marketing' }, { value: 'AUTHENTICATION', label: 'Autenticação' }],
  variables: [
    { key: 'nome', label: 'Nome da pessoa', example: 'Maria' },
    { key: 'campanha', label: 'Nome da campanha', example: 'Black November' },
    { key: 'cupom', label: 'Código do cupom', example: 'BLACK10' },
    { key: 'codigo', label: 'Código de verificação', example: '483920' },
  ],
  recommended: [],
  syncedAt: null,
};

function renderDrawer() {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ id: 'w1', name: 'orvya_cupom' } as never);
  const onSaved = vi.fn();
  render(<FeedbackProvider><WhatsAppTemplateDrawer mode="create" source={null} catalog={CATALOG} onClose={vi.fn()} onSaved={onSaved} /></FeedbackProvider>);
  return { post, onSaved };
}

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const types = (id: string) => Array.from(byId<HTMLSelectElement>(id).options).map((o) => o.value);

describe('Integrações › WhatsApp › Novo modelo', () => {
  it('Copiar código só no Marketing, com o texto da Meta e antes das respostas rápidas', async () => {
    const { post, onSaved } = renderDrawer();
    const dialog = within(await screen.findByRole('dialog', { name: 'Novo modelo' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Adicionar botão' }));
    expect(types('wa-button-type-0')).toEqual(['reply', 'url']);

    fireEvent.click(dialog.getByRole('radio', { name: /^Marketing/ }));
    expect(types('wa-button-type-0')).toEqual(['reply', 'url', 'copy_code']);
    fireEvent.change(byId('wa-button-type-0'), { target: { value: 'copy_code' } });
    expect(byId('wa-button-text-0')).toBeNull();
    expect(dialog.getByText(/copia o cupom que a equipe digita em Enviar modelo/)).toBeTruthy();

    fireEvent.click(dialog.getByRole('button', { name: 'Adicionar botão' }));
    fireEvent.change(byId('wa-button-text-1'), { target: { value: 'Parar promoções' } });
    fireEvent.change(byId('wa-template-name'), { target: { value: 'orvya_cupom' } });
    fireEvent.change(byId('wa-template-header'), { target: { value: '{{campanha}}: cupom para você' } });
    fireEvent.change(byId('wa-template-body'), { target: { value: 'Olá, {{nome}}! Use o código *{{cupom}}* na contratação do Orvya.' } });
    expect(dialog.getByText('Black November: cupom para você')).toBeTruthy();
    expect(dialog.getByText('Copiar código')).toBeTruthy();

    fireEvent.click(dialog.getByRole('button', { name: 'Enviar para análise' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/superadmin/integrations/whatsapp/templates', expect.objectContaining({
      category: 'MARKETING',
      header: '{{campanha}}: cupom para você',
      buttons: [{ type: 'copy_code', text: 'Copiar código', url: null }, { type: 'reply', text: 'Parar promoções', url: null }],
    }));
  });

  it('avisa quando o Copiar código fica num modelo que não é de Marketing', async () => {
    renderDrawer();
    const dialog = within(await screen.findByRole('dialog', { name: 'Novo modelo' }));
    fireEvent.click(dialog.getByRole('radio', { name: /^Marketing/ }));
    fireEvent.click(dialog.getByRole('button', { name: 'Adicionar botão' }));
    fireEvent.change(byId('wa-button-type-0'), { target: { value: 'copy_code' } });
    fireEvent.click(dialog.getByRole('radio', { name: /^Utilidade/ }));
    expect(dialog.getByText('O botão Copiar código só existe em modelos de Marketing.')).toBeTruthy();
  });
});
