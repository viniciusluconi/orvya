import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { MonitorIcon } from './components';

afterEach(cleanup);

const icon = (props: Parameters<typeof MonitorIcon>[0]) => {
  render(
    <FeedbackProvider>
      <MonitorIcon {...props} />
    </FeedbackProvider>,
  );
  const img = screen.getByRole('img');
  return {
    state: img.dataset.state,
    symbol: img.querySelector('[data-icon]')?.getAttribute('data-icon'),
    className: img.className,
  };
};

describe('ícone do monitoramento do processo', () => {
  it('ativo em verde com o Wi-Fi, inclusive aguardando a primeira coleta', () => {
    expect(icon({ monitored: true, status: 'LINKED' })).toMatchObject({
      state: 'active',
      symbol: 'wifi',
      className: 'text-success',
    });
    cleanup();
    expect(icon({ monitored: true, status: 'PENDING' })).toMatchObject({ state: 'active', symbol: 'wifi' });
  });

  it('com problema em amarelo, com o Wi-Fi de menos sinal: falha na consulta ou suspenso pela cota', () => {
    expect(icon({ monitored: true, status: 'FAILED' })).toMatchObject({
      state: 'problem',
      symbol: 'wifi-2',
      className: 'text-warning',
    });
    cleanup();
    expect(icon({ monitored: false, status: 'SUSPENDED' })).toMatchObject({
      state: 'problem',
      symbol: 'wifi-2',
    });
  });

  it('desativado em cinza claro, com o Wi-Fi desligado', () => {
    expect(icon({ monitored: false })).toMatchObject({
      state: 'off',
      symbol: 'wifi-slash',
      className: 'text-muted-foreground/70',
    });
  });
});
