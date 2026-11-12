import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { MonitorIcon } from './components';

afterEach(cleanup);

const icon = (props: Parameters<typeof MonitorIcon>[0]) => {
  render(<FeedbackProvider><MonitorIcon {...props} /></FeedbackProvider>);
  const img = screen.getByRole('img');
  return { state: img.dataset.state, symbol: img.querySelector('[data-icon]')?.getAttribute('data-icon'), className: img.className };
};

describe('ícone do monitoramento do processo', () => {
  it('ativo em verde com o sinal cheio, inclusive aguardando a primeira coleta', () => {
    expect(icon({ monitored: true, status: 'LINKED' })).toMatchObject({ state: 'active', symbol: 'signal_wifi_4_bar', className: 'text-success' });
    cleanup();
    expect(icon({ monitored: true, status: 'PENDING' })).toMatchObject({ state: 'active', symbol: 'signal_wifi_4_bar' });
  });

  it('com problema em amarelo: falha na consulta ou suspenso pela cota', () => {
    expect(icon({ monitored: true, status: 'FAILED' })).toMatchObject({ state: 'problem', symbol: 'perm_scan_wifi', className: 'text-warning' });
    cleanup();
    expect(icon({ monitored: false, status: 'SUSPENDED' })).toMatchObject({ state: 'problem', symbol: 'perm_scan_wifi' });
  });

  it('desativado em cinza claro, sem sinal', () => {
    expect(icon({ monitored: false })).toMatchObject({ state: 'off', symbol: 'signal_wifi_statusbar_null', className: 'text-muted-foreground/70' });
  });
});
