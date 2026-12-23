import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { View } from 'react-native';
import { act, fireEvent, openScreen, Refusal, screen, server, waitFor } from '../telas';
import { TAGS } from '../dados/compartilhado';
import { Text } from '@/components/Text';
import { FilterSheet } from '@/components/Toolbar';
import { TagChips, TagsFilterField, TagsSheet, useTagNames, type TagRef } from '@/features/etiquetas/Tags';
import { tagLook } from '@/features/etiquetas/TagDot';
import { api } from '@/lib/api';
import { tagColors } from '@/theme';

const [ANALYSIS, URGENT, OLD] = TAGS;
const saved = jest.fn();

/** Processo com a folha aberta: as etiquetas vêm do registro, como na ficha. */
function Record() {
  const { data } = useQuery({
    queryKey: ['matters', 'p-1', 'overview'],
    queryFn: () => api.get<{ tags: TagRef[] }>('/matters/p-1/overview'),
  });
  if (!data) return null;
  return (
    <View>
      <TagChips tags={data.tags} />
      <TagsSheet
        open
        onClose={() => undefined}
        entity="MATTER"
        id="p-1"
        value={data.tags.map((tag) => tag.id)}
        onChanged={saved}
      />
    </View>
  );
}

const openRecord = (tags: TagRef[], answers: Record<string, unknown> = {}) =>
  openScreen(
    '/ficha',
    { ficha: Record },
    { 'GET /matters/p-1/overview': { tags }, 'GET /tags': TAGS, ...answers },
  );

const box = (name: string) => screen.getByRole('checkbox', { name });
const bodies = () => server.sent('PUT /tags/assign').map((request) => request.body);
const assign = (tagIds: string[]) => ({ entity: 'MATTER', id: 'p-1', tagIds });

beforeEach(() => saved.mockClear());

test('cada cor de etiqueta é a do web, e uma cor desconhecida vale como cinza', () => {
  expect(tagColors).toEqual({
    gray: { background: '#666666', text: '#FFFFFF' },
    red: { background: '#BA3630', text: '#FFFFFF' },
    amber: { background: '#FF830F', text: '#141414' },
    yellow: { background: '#F5B000', text: '#141414' },
    green: { background: '#067D4D', text: '#FFFFFF' },
    blue: { background: '#206ACA', text: '#FFFFFF' },
  });
  expect(tagLook('roxo')).toBe(tagColors.gray);
});

describe('chips', () => {
  const show = (props: Parameters<typeof TagChips>[0]) =>
    openScreen('/ficha', { ficha: () => <TagChips {...props} /> });

  test('mostra as primeiras e quantas faltam, e lê todas em voz alta', async () => {
    await show({ tags: TAGS, max: 2 });
    expect(screen.getByText('Em análise')).toBeTruthy();
    expect(screen.queryByText('Cliente antigo')).toBeNull();
    expect(screen.getByText('+1')).toBeTruthy();
    expect(screen.getByLabelText('Etiquetas: Em análise, Urgente, Cliente antigo')).toBeTruthy();
  });

  test('sem etiquetas, não ocupa espaço', async () => {
    await show({ tags: [] });
    expect(screen.queryByLabelText(/Etiquetas/)).toBeNull();
  });
});

describe('folha "Etiquetas"', () => {
  test('marca na hora e grava a lista completa', async () => {
    let record = [URGENT];
    await openRecord([], {
      'GET /matters/p-1/overview': () => ({ tags: record }),
      'PUT /tags/assign': () => {
        record = [URGENT, OLD];
        return { tagIds: [URGENT.id, OLD.id] };
      },
    });
    await screen.findByRole('checkbox', { name: 'Urgente' });
    expect(box('Urgente')).toBeChecked();
    expect(box('Cliente antigo')).not.toBeChecked();
    await fireEvent.press(box('Cliente antigo'));
    expect(box('Cliente antigo')).toBeChecked();
    expect(bodies()).toEqual([assign([URGENT.id, OLD.id])]);
    await waitFor(() => expect(saved).toHaveBeenCalledWith([URGENT.id, OLD.id]));
    // A ficha volta a buscar o registro e passa a mostrar a etiqueta nova.
    expect(await screen.findByLabelText('Etiquetas: Urgente, Cliente antigo')).toBeTruthy();
    expect(server.missing).toEqual([]);
  });

  test('desmarcar tira só aquela', async () => {
    await openRecord([ANALYSIS, URGENT], { 'PUT /tags/assign': { tagIds: [URGENT.id] } });
    await screen.findByRole('checkbox', { name: 'Urgente' });
    await fireEvent.press(box('Em análise'));
    expect(box('Em análise')).not.toBeChecked();
    expect(bodies()).toEqual([assign([URGENT.id])]);
  });

  test('toques durante a gravação seguem juntos na próxima', async () => {
    const pending: ((value: unknown) => void)[] = [];
    await openRecord([], { 'PUT /tags/assign': () => new Promise((resolve) => pending.push(resolve)) });
    await screen.findByRole('checkbox', { name: 'Urgente' });
    await fireEvent.press(box('Urgente'));
    await fireEvent.press(box('Em análise'));
    await fireEvent.press(box('Cliente antigo'));
    expect(bodies()).toEqual([assign([URGENT.id])]);
    await act(async () => pending[0]({ tagIds: [URGENT.id] }));
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(bodies()[1]).toEqual(assign([URGENT.id, ANALYSIS.id, OLD.id]));
    await act(async () => pending[1]({ tagIds: [URGENT.id, ANALYSIS.id, OLD.id] }));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    for (const tag of TAGS) expect(box(tag.name)).toBeChecked();
  });

  test('recusa: volta ao que está gravado e mostra o motivo', async () => {
    await openRecord([URGENT], {
      'PUT /tags/assign': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'tagIds', message: 'Etiqueta não encontrada' }],
      }),
    });
    await screen.findByRole('checkbox', { name: 'Urgente' });
    await fireEvent.press(box('Cliente antigo'));
    expect(await screen.findByText('Etiqueta não encontrada')).toBeTruthy();
    await waitFor(() => expect(box('Cliente antigo')).not.toBeChecked());
    expect(box('Urgente')).toBeChecked();
    expect(saved).not.toHaveBeenCalled();
  });

  test('com 20 etiquetas, só dá para desmarcar', async () => {
    const many = Array.from({ length: 22 }, (_, index) => ({
      id: `t-${index}`,
      name: `Etiqueta ${index}`,
      color: 'gray',
    }));
    await openRecord(many.slice(0, 20), { 'GET /tags': many });
    expect(await screen.findByText('Máximo de 20 etiquetas por registro.')).toBeTruthy();
    // Com muitas etiquetas, a folha tem pesquisa.
    await fireEvent.changeText(await screen.findByLabelText('Pesquisar'), 'etiqueta 21');
    await fireEvent(screen.getByLabelText('Pesquisar'), 'submitEditing');
    expect(await screen.findByRole('checkbox', { name: 'Etiqueta 21' })).toBeDisabled();
    expect(screen.queryByRole('checkbox', { name: 'Etiqueta 1' })).toBeNull();
  });

  test('escritório sem etiquetas', async () => {
    await openRecord([], { 'GET /tags': [] });
    expect(await screen.findByText('Nenhuma etiqueta cadastrada.')).toBeTruthy();
  });

  test('falha ao carregar as etiquetas: deixa tentar de novo', async () => {
    await openRecord([], { 'GET /tags': new Refusal(400, 'ERRO', 'Não deu certo.') });
    expect(await screen.findByText('Não deu certo.')).toBeTruthy();
    server.on({ 'GET /tags': TAGS });
    await fireEvent.press(screen.getByText('Tentar novamente'));
    expect(await screen.findByRole('checkbox', { name: 'Urgente' })).toBeTruthy();
  });
});

describe('filtro por etiquetas', () => {
  const CLEARED = { tagIds: [] as string[] };
  function Filters() {
    const [filters, setFilters] = useState(CLEARED);
    const nameOf = useTagNames();
    return (
      <View>
        <Text>{filters.tagIds.map((id) => `Etiqueta: ${nameOf(id)}`).join(' e ')}</Text>
        <FilterSheet open onClose={() => undefined} initial={filters} cleared={CLEARED} onApply={setFilters}>
          {(draft, change) => (
            <TagsFilterField value={draft.tagIds} onChange={(tagIds) => change({ tagIds })} />
          )}
        </FilterSheet>
      </View>
    );
  }

  test('escolhe várias e mostra os nomes no filtro aplicado', async () => {
    await openScreen('/lista', { lista: Filters }, { 'GET /tags': TAGS });
    await fireEvent.press(await screen.findByLabelText('Etiquetas'));
    await fireEvent.press(await screen.findByLabelText('Urgente'));
    await fireEvent.press(screen.getByLabelText('Cliente antigo'));
    // A folha das etiquetas abre por cima da de filtros, cada uma com o seu "Aplicar".
    await fireEvent.press(screen.getAllByText('Aplicar')[0]);
    expect(await screen.findByText('Urgente, Cliente antigo')).toBeTruthy();
    await fireEvent.press(screen.getAllByText('Aplicar').at(-1)!);
    expect(await screen.findByText('Etiqueta: Urgente e Etiqueta: Cliente antigo')).toBeTruthy();
  });

  test('sem etiquetas no escritório, o filtro não aparece', async () => {
    await openScreen('/lista', { lista: Filters }, { 'GET /tags': [] });
    await waitFor(() => expect(server.sent('GET /tags')).toHaveLength(1));
    expect(screen.queryByLabelText('Etiquetas')).toBeNull();
  });
});
