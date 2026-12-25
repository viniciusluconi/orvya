import { render, screen } from '@testing-library/react-native';
import { act } from 'react';
import { Text } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { orvya } from '@/android/native';
import { Sheet } from '@/components/Sheet';
import { ToastProvider, useToast, type Toasts } from '@/components/Toast';
import { biometricLock } from '@/lib/biometrics';
import { SETTINGS, SYSTEM, THIS_DEVICE } from '@/lib/device';
import { googleProof } from '@/lib/google';
import { redirectSystemPath } from '@/lib/incoming';

jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ locked: false }) }));
const browser = jest.mocked(WebBrowser.openAuthSessionAsync);

test('fala do aparelho com as palavras do Android', () => {
  expect([SYSTEM, SETTINGS.inside]).toEqual(['Android', 'nas Configurações']);
  expect(['celular', 'tablet']).toContain(THIS_DEVICE);
});

test('um link do web abre a tela do app, e a volta do Google não sai do lugar', () => {
  const open = (path: string, initial = false) => redirectSystemPath({ path, initial });
  expect(open('https://app.orvya.net/app/matters/abc')).toBe('/processos/abc');
  expect(open('https://app.orvya.net/app/pagina-que-o-app-nao-tem')).toBe('/agenda');
  expect(open('orvya://auth/google?code=x')).toBeNull();
  expect(open('orvya://auth/google?code=x', true)).toBe('/');
});

describe('entrada com o Google', () => {
  test('pelo fluxo do Android: o código só vale com o segredo que ficou no app', async () => {
    browser.mockResolvedValue({ type: 'success', url: 'orvya://auth/google?code=unico' });
    const proof = await googleProof();
    const [address, back] = browser.mock.calls[0];
    const query = new URL(address).searchParams;
    expect(address).toContain('/api/v1/auth/google/start?');
    expect(query.get('app')).toBe('android');
    expect(query.has('challenge')).toBe(true);
    expect(back).toBe('orvya://auth/google');
    expect(proof).toMatchObject({ path: '/auth/google/app/exchange', body: { code: 'unico' } });
    expect((proof!.body as { verifier: string }).verifier.length).toBeGreaterThanOrEqual(43);
  });

  test('desistência não é erro, e a recusa vem explicada', async () => {
    browser.mockResolvedValue({ type: 'dismiss' } as never);
    expect(await googleProof()).toBeNull();
    browser.mockResolvedValue({ type: 'success', url: 'orvya://auth/google?erro=cancelado' });
    expect(await googleProof()).toBeNull();
    browser.mockResolvedValue({ type: 'success', url: 'orvya://auth/google?erro=sem-conta' });
    await expect(googleProof()).rejects.toMatchObject({
      message: expect.stringContaining('Não há conta Orvya'),
      details: { reason: 'sem-conta' },
    });
  });
});

test('com o bloqueio ligado, a lista de apps recentes não mostra a tela', () => {
  biometricLock.set(true);
  expect(orvya.hideFromRecents).toHaveBeenLastCalledWith(true);
  biometricLock.set(false);
  expect(orvya.hideFromRecents).toHaveBeenLastCalledWith(false);
});

test('sem folha aberta, o aviso rápido aparece na tela', async () => {
  let toasts!: Toasts;
  const Screen = () => {
    toasts = useToast();
    return null;
  };
  await render(
    <ToastProvider>
      <Screen />
    </ToastProvider>,
  );
  await act(async () => void toasts.success('Número CNJ copiado.'));
  expect(screen.getAllByText('Número CNJ copiado.')).toHaveLength(1);
});

test('com uma folha aberta, o aviso rápido aparece dentro dela, e uma vez só', async () => {
  let toasts!: Toasts;
  const Screen = ({ open }: { open: boolean }) => {
    toasts = useToast();
    return (
      <Sheet open={open} onClose={() => undefined} title="Folha">
        <Text>Dentro</Text>
      </Sheet>
    );
  };
  const tree = (open: boolean) => (
    <ToastProvider>
      <Screen open={open} />
    </ToastProvider>
  );
  await render(tree(true));
  await act(async () => void toasts.success('Salvo'));
  expect(screen.getAllByText('Salvo')).toHaveLength(1);
  let host = screen.getByText('Salvo').parent;
  while (host && host.type !== ('Modal' as never)) host = host.parent;
  expect(host).toBeTruthy();
});
