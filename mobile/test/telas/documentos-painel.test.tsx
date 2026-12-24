import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/Button';
import { DocumentPicker, type PickedDocument } from '@/features/documentos/DocumentPicker';
import { DocumentsPanel } from '@/features/documentos/DocumentsPanel';
import { documentItem, LINK, MEMBERS, pageOf, STANDARD } from '../dados/documentos';
import { chooseFromMenus } from '../menu';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';

const ANSWERS = {
  'GET /documents': pageOf([documentItem(), LINK]),
  'GET /lookups/members': MEMBERS,
};
const MATTER = { id: 'p1', label: 'Helena Prates x Banco Horizonte' };

const openPanel = (Panel: React.ComponentType, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    '/tela',
    { tela: Panel },
    { ...ANSWERS, ...answers },
    { others: ['documentos/novo'], ...options },
  );
const lastQuery = () => Object.fromEntries(server.sent('GET /documents').at(-1)!.query);

describe('documentos de um registro', () => {
  test('no processo, não repete o nome dele, filtra por tipo e adiciona já ligado', async () => {
    await openPanel(() => <DocumentsPanel matter={MATTER} />);
    expect(await screen.findByText('Petição inicial')).toBeTruthy();
    expect(screen.getByText('2 documentos')).toBeTruthy();
    expect(screen.queryByText(MATTER.label)).toBeNull();
    expect(screen.getAllByText('Helena Prates')).toHaveLength(2);
    expect(lastQuery()).toEqual({ matterId: 'p1', limit: '30' });

    const menus = chooseFromMenus('Link');
    await fireEvent.press(screen.getByLabelText('Tipo de documento: todos'));
    expect(menus[0].selected).toBe('Todos os tipos');
    await waitFor(() => expect(lastQuery()).toEqual({ matterId: 'p1', kind: 'LINK', limit: '30' }));

    await fireEvent.press(screen.getByLabelText('Adicionar documento'));
    expect(screen).toHavePathname('/documentos/novo');
    expect(screen).toHaveSearchParams({ processo: 'p1', processoNome: MATTER.label });
  });

  test('no contato e no atendimento, pesquisa só neles', async () => {
    await openPanel(() => <DocumentsPanel contact={{ id: 'c1', label: 'Helena Prates' }} />);
    expect(await screen.findByText(MATTER.label)).toBeTruthy();
    expect(screen.queryByText('Helena Prates')).toBeNull();
    const search = screen.getByLabelText('Pesquisar documentos');
    await fireEvent.changeText(search, 'laudo');
    await fireEvent(search, 'submitEditing');
    await waitFor(() => expect(lastQuery()).toEqual({ contactId: 'c1', q: 'laudo', limit: '30' }));
  });

  test('vazio, só convida a adicionar; em consulta, nem isso', async () => {
    await openPanel(() => <DocumentsPanel consultation={{ id: 'a1', label: 'Revisão' }} />, {
      'GET /documents': pageOf([]),
    });
    expect(await screen.findByText('Nenhum documento encontrado')).toBeTruthy();
    expect(screen.queryByLabelText('Pesquisar documentos')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Adicionar documento'));
    expect(screen).toHaveSearchParams({ atendimento: 'a1', atendimentoNome: 'Revisão' });
  });

  test('em escritório só para consulta, não adiciona', async () => {
    await openPanel(
      () => <DocumentsPanel matter={MATTER} />,
      { 'GET /documents': pageOf([]) },
      { me: person({ tenant: { readOnly: true } }) },
    );
    expect(await screen.findByText('Nenhum documento encontrado')).toBeTruthy();
    expect(screen.queryByLabelText('Adicionar documento')).toBeNull();
  });
});

describe('documentos do Orvya', () => {
  let picked: PickedDocument[] = [];
  function Host({ excludeIds, multiple }: { excludeIds?: string[]; multiple?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <View>
        <Button title="Escolher" onPress={() => setOpen(true)} />
        <DocumentPicker
          open={open}
          onClose={() => setOpen(false)}
          onPick={(documents) => (picked = documents)}
          excludeIds={excludeIds}
          multiple={multiple}
        />
      </View>
    );
  }
  beforeEach(() => (picked = []));

  test('junta escolhas de pesquisas diferentes e trava o que já está ligado', async () => {
    await openPanel(() => <Host excludeIds={['d2']} />, {
      'GET /documents': ({ query }: { query: URLSearchParams }) =>
        pageOf(query.get('q') ? [STANDARD] : [documentItem(), LINK]),
    });
    // Fechada, não consulta nada.
    expect(server.sent('GET /documents')).toHaveLength(0);
    await fireEvent.press(await screen.findByLabelText('Escolher'));
    const attached = await screen.findByLabelText('Pasta de provas, Já anexado · Link');
    expect(attached.props.accessibilityState).toEqual({ checked: true, disabled: true });
    expect(screen.getByLabelText('Adicionar selecionados').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await fireEvent.press(screen.getByLabelText('Petição inicial, Petição inicial – ação.pdf · 245 KB'));

    const search = screen.getByLabelText('Pesquisar nos documentos do Orvya');
    await fireEvent.changeText(search, 'procuração');
    await fireEvent(search, 'submitEditing');
    await fireEvent.press(
      await screen.findByLabelText('Procuração — Helena Prates, Procuração — Helena Prates.pdf'),
    );
    await fireEvent.press(screen.getByLabelText('Adicionar selecionados (2)'));
    expect(picked.map(({ id }) => id)).toEqual(['d1', 'd3']);
  });

  test('desmarca com outro toque, e cada abertura começa do zero', async () => {
    await openPanel(() => <Host />);
    await fireEvent.press(await screen.findByLabelText('Escolher'));
    const item = 'Petição inicial, Petição inicial – ação.pdf · 245 KB';
    await fireEvent.press(await screen.findByLabelText(item));
    await fireEvent.press(screen.getByLabelText(item));
    expect(screen.getByLabelText('Adicionar selecionados')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(item));
    await fireEvent.press(screen.getAllByLabelText('Fechar').at(-1)!);
    await fireEvent.press(screen.getByLabelText('Escolher'));
    expect(await screen.findByLabelText('Adicionar selecionados')).toBeTruthy();
  });

  test('com uma escolha só, o toque já devolve', async () => {
    await openPanel(() => <Host multiple={false} />);
    await fireEvent.press(await screen.findByLabelText('Escolher'));
    const item = await screen.findByLabelText('Pasta de provas, Link');
    // Não é uma marcação: o toque já escolhe.
    expect(item.props.accessibilityRole).toBe('button');
    await fireEvent.press(item);
    expect(picked).toEqual([expect.objectContaining({ id: 'd2', kind: 'LINK' })]);
  });

  test('uma página que falha não some com o resto dos documentos em silêncio', async () => {
    let failing = true;
    await openPanel(() => <Host />, {
      'GET /documents': ({ query }: { query: URLSearchParams }) => {
        if (!query.get('cursor')) return pageOf([documentItem()], { nextCursor: '1', total: 2 });
        return failing ? new Refusal(422) : pageOf([LINK]);
      },
    });
    await fireEvent.press(await screen.findByLabelText('Escolher'));
    await fireEvent(await screen.findByLabelText(/^Petição inicial/), 'endReached');
    expect(await screen.findByText('Não foi possível carregar mais itens.')).toBeTruthy();
    failing = false;
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByLabelText('Pasta de provas, Link')).toBeTruthy();
  });

  test('sem resultado e com erro, explica', async () => {
    await openPanel(() => <Host />, { 'GET /documents': pageOf([]) });
    await fireEvent.press(await screen.findByLabelText('Escolher'));
    expect(await screen.findByText('Nenhum documento encontrado')).toBeTruthy();
    server.on({ 'GET /documents': new Refusal(403, 'FORBIDDEN', 'Sem acesso aos documentos.') });
    const search = screen.getByLabelText('Pesquisar nos documentos do Orvya');
    await fireEvent.changeText(search, 'x');
    await fireEvent(search, 'submitEditing');
    expect(await screen.findByText('Sem acesso aos documentos.')).toBeTruthy();
  });
});
