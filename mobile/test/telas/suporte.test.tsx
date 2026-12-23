import * as Clipboard from 'expo-clipboard';
import { Stack } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import type { ComponentType } from 'react';
import { Linking } from 'react-native';
import { fireEvent, openScreen, person, screen, server } from '../telas';
import { SupportScreen } from '@/features/suporte/SupportScreen';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => ({ type: 'opened' })) }));

const open = (options = {}) =>
  openScreen('/suporte', { _layout: Stack as ComponentType, suporte: SupportScreen }, {}, options);

afterEach(() => jest.clearAllMocks());

test('qualquer pessoa vê os assuntos, que abrem a central de ajuda no navegador', async () => {
  await open({ me: person({ membership: { isAdmin: false }, tenant: { readOnly: true } }) });
  const topic = await screen.findByRole('link', {
    name: 'Publicações, Configure os nomes pesquisados e encaminhe as publicações recebidas.',
  });
  await fireEvent.press(topic);
  expect(openBrowserAsync).toHaveBeenCalledWith('https://orvya.net/ajuda/publicacoes/');
  // Contato e doze assuntos.
  expect(screen.getAllByRole('link')).toHaveLength(13);
  expect(server.requests).toEqual([]);
});

test('não leva a planos nem cita integrações, fluxos em inglês ou vídeos', async () => {
  await open();
  await screen.findByText('Primeiros passos');
  expect(screen.queryByText(/planos e assinaturas|contrata|workflow|integração|vídeo/i)).toBeNull();
});

test('escreve para o suporte com a versão do app, sem nada do escritório', async () => {
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await open();
  await fireEvent.press(await screen.findByRole('link', { name: 'Falar com o suporte, suporte@orvya.net' }));
  const url = new URL(openURL.mock.calls[0][0]);
  expect(url.protocol + url.pathname).toBe('mailto:suporte@orvya.net');
  expect(url.searchParams.get('subject')).toBe('Suporte Orvya');
  expect(url.searchParams.get('body')).toMatch(/^\n\nOrvya .* · iOS /);
  expect(decodeURIComponent(url.href)).not.toMatch(/Silva|Carla|exemplo/);
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
});

test('sem aplicativo de email, copia o endereço', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('sem aplicativo'));
  await open();
  await fireEvent.press(await screen.findByRole('link', { name: /^Falar com o suporte/ }));
  expect(await screen.findByText('Endereço do suporte copiado')).toBeTruthy();
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith('suporte@orvya.net');
});
