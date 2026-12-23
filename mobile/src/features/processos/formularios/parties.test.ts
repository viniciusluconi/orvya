import {
  clientParty,
  fillOppositeRole,
  mainClientKey,
  mergeCourtParties,
  newParty,
  setClient,
  setMainClient,
  type PartyDraft,
} from './parties';

const AUTHOR = { id: 'r-autor', name: 'Autor' };
const DEFENDANT = { id: 'r-reu', name: 'Réu' };

const row = (key: string, changes: Partial<PartyDraft> = {}): PartyDraft => ({
  key,
  contact: { id: key, name: key },
  role: null,
  pole: 'ACTIVE',
  isClient: false,
  isMainClient: false,
  ...changes,
});

test('a linha nova repete a qualificação já usada no polo', () => {
  const parties = [row('a', { role: AUTHOR }), row('b', { pole: 'PASSIVE' })];
  expect(newParty(parties, 'ACTIVE')).toMatchObject({ role: AUTHOR, pole: 'ACTIVE', isClient: false });
  expect(newParty(parties, 'PASSIVE').role).toBeNull();
});

test('a qualificação oposta só entra em quem não tem, no outro polo', () => {
  const parties = [
    row('a', { role: AUTHOR }),
    row('b', { pole: 'PASSIVE' }),
    row('c', { pole: 'PASSIVE', role: { id: 'x', name: 'Executado' } }),
    row('d', { pole: 'THIRD' }),
    row('e'),
  ];
  const roles = fillOppositeRole(parties, 'ACTIVE', DEFENDANT).map(({ role }) => role?.name ?? null);
  expect(roles).toEqual(['Autor', 'Réu', 'Executado', null, null]);
});

test('sempre há um cliente principal: o marcado ou, sem marcação, o primeiro', () => {
  const parties = [row('a'), row('b', { isClient: true }), row('c', { isClient: true })];
  expect(mainClientKey(parties)).toBe('b');
  const marked = setMainClient(parties, 'c');
  expect(mainClientKey(marked)).toBe('c');
  // Quem deixa de ser cliente deixa de ser o principal.
  const without = setClient(marked, 'c', false);
  expect(without[2]).toMatchObject({ isClient: false, isMainClient: false });
  expect(mainClientKey(without)).toBe('b');
  expect(mainClientKey([row('a')])).toBeUndefined();
});

test('o cliente de outra tela entra no polo ativo', () => {
  expect(clientParty({ id: 'c1', name: 'Marina Prates' }, true)).toMatchObject({
    contact: { id: 'c1', name: 'Marina Prates' },
    pole: 'ACTIVE',
    isClient: true,
    isMainClient: true,
  });
});

test('as partes do tribunal sem polo seguem a qualificação', () => {
  const found = [
    {
      contactId: null,
      contactName: 'Ana',
      roleId: null,
      roleName: 'Reclamante',
      pole: null,
      isClient: false,
    },
    {
      contactId: null,
      contactName: 'Loja',
      roleId: null,
      roleName: 'Reclamado',
      pole: null,
      isClient: false,
    },
    {
      contactId: null,
      contactName: 'Perito',
      roleId: null,
      roleName: null,
      pole: 'THIRD' as const,
      isClient: false,
    },
  ];
  expect(mergeCourtParties([], found).map(({ pole, role }) => [pole, role?.name ?? null])).toEqual([
    ['ACTIVE', 'Reclamante'],
    ['PASSIVE', 'Reclamado'],
    ['THIRD', null],
  ]);
});
