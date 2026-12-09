import { beforeEach, describe, expect, it, vi } from 'vitest';

const BASE_URL = 'https://chat.exemplo.com';
const identity = { baseUrl: BASE_URL, websiteToken: 'token', identifier: 'u1', identifierHash: 'hash' };
const user = { name: 'Ana', email: 'ana@exemplo.com' };

const sdk = () => ({
  isOpen: false,
  user: { name: 'Ana' } as unknown,
  toggle: vi.fn(),
  toggleBubbleVisibility: vi.fn(),
  setUser: vi.fn(),
  reset: vi.fn(),
});
const frameLoaded = (origin = BASE_URL) =>
  window.dispatchEvent(new MessageEvent('message', { origin, data: 'chatwoot-widget:{"event":"loaded"}' }));
const settled = async (promise: Promise<void>) => {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  await new Promise((resolve) => {
    setTimeout(resolve, 5);
  });
  return done;
};

async function loadedChat() {
  const { chatwootChat } = await import('./chatwootChat');
  const loading = chatwootChat.load(identity);
  document.head.querySelector<HTMLScriptElement>(`script[src="${BASE_URL}/packs/js/sdk.js"]`)!.onload!(
    new Event('load'),
  );
  await Promise.resolve();
  await Promise.resolve();
  return { chatwootChat, loading };
}

describe('chatwootChat', () => {
  beforeEach(() => {
    vi.resetModules();
    document.head.innerHTML = '';
    delete window.$chatwoot;
    window.chatwootSDK = {
      run: vi.fn(() => {
        window.$chatwoot = sdk();
      }),
    };
  });

  it('só fica pronto quando a janela do Chatwoot carrega', async () => {
    const { chatwootChat, loading } = await loadedChat();
    expect(window.chatwootSDK!.run).toHaveBeenCalledWith({ websiteToken: 'token', baseUrl: BASE_URL });
    frameLoaded('https://outro.exemplo.com');
    expect(await settled(loading)).toBe(false);
    frameLoaded();
    expect(await settled(loading)).toBe(true);

    chatwootChat.identify(identity, user);
    expect(window.$chatwoot!.setUser).toHaveBeenCalledWith('u1', { ...user, identifier_hash: 'hash' });
    expect(window.$chatwoot!.toggleBubbleVisibility).toHaveBeenCalledWith('show');
  });

  it('ao sair, esquece o usuário e espera a janela recarregar antes do próximo', async () => {
    const { chatwootChat, loading } = await loadedChat();
    frameLoaded();
    await loading;
    chatwootChat.reset();
    expect(window.$chatwoot!.user).toBeUndefined();
    expect(window.$chatwoot!.reset).toHaveBeenCalledOnce();
    expect(window.$chatwoot!.toggleBubbleVisibility).toHaveBeenCalledWith('hide');

    const next = chatwootChat.load({ ...identity, identifier: 'u2' });
    expect(await settled(next)).toBe(false);
    frameLoaded();
    expect(await settled(next)).toBe(true);
    expect(window.chatwootSDK!.run).toHaveBeenCalledOnce();
  });

  it('conta como não lida só a resposta recebida com a janela fechada', async () => {
    const { chatwootChat } = await loadedChat();
    const message = (message_type: number) =>
      new CustomEvent('chatwoot:on-message', { detail: { message_type } });
    expect(chatwootChat.isUnread(message(1))).toBe(true);
    expect(chatwootChat.isUnread(message(0))).toBe(false);
    window.$chatwoot!.isOpen = true;
    expect(chatwootChat.isUnread(message(1))).toBe(false);
  });
});
