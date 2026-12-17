import { beforeEach, describe, expect, it, vi } from 'vitest';

const BASE_URL = 'https://atende.exemplo.com';
const identity = { baseUrl: BASE_URL, inboxId: 'caixa-1', userJwt: 'jwt-do-usuario' };

const instances: FakeWidget[] = [];
class FakeWidget {
  show = vi.fn();
  hide = vi.fn();
  isVisible = vi.fn();
  logout = vi.fn();
  destroy = vi.fn();
  onUnreadCountChange = vi.fn((callback: (count: number) => void) => callback(0));
  constructor(public config: unknown) {
    instances.push(this);
  }
}

async function loadedChat(onUnread = vi.fn()) {
  const { libredeskChat } = await import('./libredeskChat');
  const loading = libredeskChat.load(identity, onUnread);
  window.Libredesk = FakeWidget as never;
  document.head.querySelector<HTMLScriptElement>(`script[src="${BASE_URL}/widget.js"]`)!.onload!(new Event('load'));
  await loading;
  return libredeskChat;
}

describe('libredeskChat', () => {
  beforeEach(() => {
    vi.resetModules();
    instances.length = 0;
    document.head.innerHTML = '';
    delete window.Libredesk;
  });

  it('carrega o widget.js e abre a caixa com o JWT do usuário, sem o início automático do widget', async () => {
    const onUnread = vi.fn();
    const chat = await loadedChat(onUnread);
    expect(instances).toHaveLength(1);
    expect(instances[0].config).toEqual({ baseURL: BASE_URL, inboxID: 'caixa-1', userJWT: 'jwt-do-usuario' });
    expect(onUnread).toHaveBeenCalledWith(0);
    chat.open();
    expect(instances[0].show).toHaveBeenCalled();
  });

  it('no reset esquece a sessão e tira o widget; o próximo usuário ganha uma instância nova', async () => {
    const chat = await loadedChat();
    chat.reset();
    expect(instances[0].logout).toHaveBeenCalled();
    expect(instances[0].destroy).toHaveBeenCalled();
    expect(window.Libredesk).toBe(FakeWidget);

    await chat.load({ ...identity, userJwt: null }, vi.fn());
    expect(instances).toHaveLength(2);
    expect(instances[1].config).toEqual({ baseURL: BASE_URL, inboxID: 'caixa-1' });
  });

  it('carregamento cancelado só tira a própria instância, sem logout (a chave do navegador fica)', async () => {
    const chat = await loadedChat();
    const first = instances[0];
    const second = await chat.load(identity, vi.fn());
    // A segunda instância já destruiu a primeira; cancelar a primeira não mexe na segunda.
    chat.dispose(first as never);
    expect(instances[1].destroy).not.toHaveBeenCalled();
    chat.dispose(second);
    expect(instances[1].destroy).toHaveBeenCalled();
    expect(instances.some((w) => w.logout.mock.calls.length > 0)).toBe(false);
    expect(window.Libredesk).toBe(FakeWidget);
  });
});
