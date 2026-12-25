import { router, type Href } from 'expo-router';
import { StyleSheet } from 'react-native';
import { lastBody, LiveAnswer, messageBox, openAssistant, press, SEND, type } from '../dados/assistente';
import { chooseFromMenus, openedMenus } from '../menu';
import { act, fireEvent, screen, server, waitFor } from '../telas';
import type { Mention } from '@/features/assistente/types';
import { pickDocuments, pickPhotos } from '@/lib/files';

jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  pickDocuments: jest.fn(async () => []),
  pickPhotos: jest.fn(async () => []),
}));
jest.mock('@/features/assistente/readFile', () => ({
  readBase64: jest.fn(async (uri: string) => `conteudo:${uri}`),
  shrinkPhoto: jest.fn(async (photo: { size: number }) => ({ ...photo, size: 300_000 })),
}));

afterEach(() => jest.restoreAllMocks());

describe('caixa de mensagem', () => {
  const FOUND: Mention[] = [
    { type: 'matter', id: 'm1', label: 'Marina x Horizonte', sublabel: 'Processo' },
    { type: 'contact', id: 'c9', label: 'Marina Prates', sublabel: 'Cliente' },
  ];

  test('"@" busca no escritório e cita o registro escolhido', async () => {
    await openAssistant('/assistente/nova', {
      'GET /captain/chat/mentions': FOUND,
      [SEND]: () => new LiveAnswer().stream,
    });
    await screen.findByText('Minha semana');
    await type('Veja @marina');
    await fireEvent.press(await screen.findByLabelText('Marina Prates, Cliente'));
    expect(server.sent('GET /captain/chat/mentions').at(-1)!.query.get('q')).toBe('marina');
    expect(messageBox().props.value).toBe('Veja ');
    expect(screen.getByLabelText('Tirar Marina Prates')).toBeTruthy();
    await press('Enviar');
    await waitFor(() => expect(lastBody()).toMatchObject({ mentions: [{ type: 'contact', id: 'c9' }] }));
  });

  test('"/" escolhe a habilidade e abre a escolha do registro que ela pede', async () => {
    await openAssistant('/assistente/nova', {
      'GET /captain/chat/mentions': (request: { query: URLSearchParams }) =>
        FOUND.filter((item) => item.type === (request.query.get('type') ?? item.type)),
    });
    await screen.findByText('Minha semana');
    await type('/resu');
    expect(screen.queryByLabelText(/^Minha semana/)).toBeNull();
    await fireEvent.press(await screen.findByLabelText(/^Resumir processo, /));
    expect(messageBox().props.value).toBe('');
    expect(await screen.findByText('Citar um item do Orvya')).toBeTruthy();
    await fireEvent.press(await screen.findByLabelText('Marina x Horizonte, Processo'));
    expect(server.sent('GET /captain/chat/mentions').at(-1)!.query.get('type')).toBe('matter');
    expect(screen.getByLabelText('Tirar a habilidade Resumir processo')).toBeTruthy();
    expect(screen.getByLabelText('Tirar Marina x Horizonte')).toBeTruthy();
    expect(messageBox().props.placeholder).toBe('Cite o processo com @ e, se quiser, o foco do resumo');
  });

  test('busca sem resultado diz o que não achou, e a lista fecha pelo X', async () => {
    await openAssistant('/assistente/nova', { 'GET /captain/chat/mentions': [] });
    await screen.findByText('Minha semana');
    await type('@xis');
    expect(await screen.findByText('Nada encontrado com “xis”.')).toBeTruthy();
    await press('Fechar a lista');
    expect(screen.queryByText('Nada encontrado com “xis”.')).toBeNull();
    await type('');
    await type('/xis');
    expect(await screen.findByText('Nenhuma habilidade com “xis”.')).toBeTruthy();
  });

  test('a folha de habilidades não mostra nomes de serviços de fora', async () => {
    await openAssistant();
    await screen.findByText('Minha semana');
    chooseFromMenus('Habilidades');
    await press('Adicionar à mensagem');
    expect(
      await screen.findByText(
        'Envelope na assinatura digital com um documento do Orvya, um anexo ou a peça gerada aqui.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/ODSign/)).toBeNull();
    expect(screen.getByText('Cálculos e organização')).toBeTruthy();
  });

  test('a análise profunda vale para a próxima pergunta e pode ser desligada', async () => {
    chooseFromMenus('Análise profunda', 'Análise profunda', 'Análise profunda');
    await openAssistant('/assistente/nova', { [SEND]: () => new LiveAnswer().stream });
    await screen.findByText('Minha semana');
    await press('Adicionar à mensagem');
    expect(await screen.findByLabelText('Desligar a análise profunda')).toBeTruthy();
    await press('Adicionar à mensagem');
    expect(openedMenus.map(({ selected }) => selected)).toEqual([undefined, 'Análise profunda']);
    expect(screen.queryByLabelText('Desligar a análise profunda')).toBeNull();
    await press('Adicionar à mensagem');
    await type('Analise o caso');
    await press('Enviar');
    await waitFor(() => expect(lastBody()).toMatchObject({ deep: true }));
    expect(screen.queryByLabelText('Desligar a análise profunda')).toBeNull();
  });

  test('anexa foto reduzida e arquivo, recusa o que não serve e manda o conteúdo', async () => {
    chooseFromMenus('Fotos', 'Arquivos', 'Arquivos');
    const photo = { uri: 'file:///foto.jpg', name: 'foto.jpg', mime: 'image/jpeg', size: 6_000_000 };
    const pdf = { uri: 'file:///a.pdf', name: 'a.pdf', mime: 'application/pdf', size: 90_000 };
    jest.mocked(pickPhotos).mockResolvedValueOnce([photo]);
    jest
      .mocked(pickDocuments)
      .mockResolvedValueOnce([{ ...pdf, name: 'planilha.xlsx', mime: 'application/vnd.ms-excel' }])
      .mockResolvedValueOnce([pdf]);
    await openAssistant('/assistente/nova', { [SEND]: () => new LiveAnswer().stream });
    await screen.findByText('Minha semana');
    await press('Adicionar à mensagem');
    expect(await screen.findByLabelText('Tirar foto.jpg')).toBeTruthy();
    expect(openedMenus[0].options).toEqual([
      'Câmera',
      'Fotos',
      'Arquivos',
      'Processo ou cliente',
      'Habilidades',
      'Análise profunda',
    ]);
    await press('Adicionar à mensagem');
    expect(
      await screen.findByText(
        '«planilha.xlsx»: o Assistente lê imagens (PNG, JPEG, WebP, GIF), PDF e arquivos de texto.',
      ),
    ).toBeTruthy();
    await press('Adicionar à mensagem');
    await screen.findByLabelText('Tirar a.pdf');
    await press('Tirar foto.jpg');
    expect(screen.queryByLabelText('Tirar foto.jpg')).toBeNull();
    await press('Enviar');
    await waitFor(() =>
      expect(lastBody()).toMatchObject({
        content: '',
        attachments: [{ name: 'a.pdf', type: 'application/pdf', data: 'conteudo:file:///a.pdf' }],
      }),
    );
    expect(await screen.findByLabelText(/^Arquivo anexado: a\.pdf, PDF/)).toBeTruthy();
  });

  test('começa com uma linha, entre os botões, e ganha a largura toda quando o texto passa dela', async () => {
    await openAssistant();
    await screen.findByText('Minha semana');
    const margin = () => StyleSheet.flatten(messageBox().props.style).marginHorizontal ?? 0;
    const measure = (height: number) =>
      fireEvent(messageBox(), 'contentSizeChange', {
        nativeEvent: { contentSize: { width: 240, height } },
      });
    expect(messageBox().props.placeholder).toBe('Pergunte ao Assistente');
    expect(margin()).toBeGreaterThan(40);
    await type('Quais prazos vencem');
    await measure(36);
    expect(margin()).toBeGreaterThan(40);
    await type('Quais prazos vencem esta semana nos processos do Carlos?');
    await measure(58);
    expect(margin()).toBe(0);
    // Na largura toda o texto volta a caber numa linha, e a caixa não encolhe embaixo do dedo.
    await measure(36);
    expect(margin()).toBe(0);
    await type('');
    expect(margin()).toBeGreaterThan(40);
  });

  test('o que foi escrito volta quando a pessoa reabre a conversa nova', async () => {
    await openAssistant();
    await screen.findByText('Minha semana');
    await type('Rascunho da pergunta');
    await act(async () => router.replace('/perfil'));
    expect(screen.queryByLabelText('Mensagem para o Assistente')).toBeNull();
    await act(async () => router.replace('/assistente/nova' as Href));
    expect((await screen.findByLabelText('Mensagem para o Assistente')).props.value).toBe(
      'Rascunho da pergunta',
    );
  });
});
