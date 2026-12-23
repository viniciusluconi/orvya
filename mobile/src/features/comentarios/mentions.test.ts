import {
  editDraft,
  EMPTY_DRAFT,
  insertMention,
  mentionAt,
  mentionedIds,
  startMention,
  type Draft,
} from './mentions';

const ANA = { id: 'u-ana', name: 'Ana Lima' };
const BRUNO = { id: 'u-bruno', name: 'Bruno Sá' };

/** Rascunho com as pessoas citadas, na ordem em que aparecem no texto, e o cursor no fim. */
function draftOf(text: string, ...people: { id: string; name: string }[]): Draft {
  let from = 0;
  return {
    text,
    caret: text.length,
    mentions: people.map((person) => {
      const start = text.indexOf(`@${person.name}`, from);
      from = start + 1;
      return { ...person, start };
    }),
  };
}

describe('procura de pessoas', () => {
  const at = (text: string, caret = text.length) => mentionAt({ text, caret, mentions: [] });

  test('abre com o "@" no começo de uma palavra', () => {
    expect(at('@')).toEqual({ start: 0, term: '' });
    expect(at('Oi @an')).toEqual({ start: 3, term: 'an' });
    expect(at('(@ana')).toEqual({ start: 1, term: 'ana' });
    expect(at('linha\n@')).toEqual({ start: 6, term: '' });
    expect(at("Oi @joana d'á")).toEqual({ start: 3, term: "joana d'á" });
  });

  test('segue o cursor, e não o fim do texto', () => {
    expect(at('Oi @an, tudo bem?', 6)).toEqual({ start: 3, term: 'an' });
    expect(at('Oi @an, tudo bem?', 2)).toBeNull();
  });

  test('não abre em e-mail, depois de pontuação nem em outra linha', () => {
    expect(at('ana@exemplo')).toBeNull();
    expect(at('2 @ 10')).toBeNull();
    expect(at('Oi @ana, tudo')).toBeNull();
    expect(at('Oi @ana\ntudo')).toBeNull();
    expect(at(`@${'a'.repeat(61)}`)).toBeNull();
  });

  test('não abre dentro de uma menção já escolhida', () => {
    expect(mentionAt(draftOf('@Ana Lima ', ANA))).toBeNull();
    expect(mentionAt({ ...draftOf('@Ana Lima ', ANA), caret: 4 })).toBeNull();
  });
});

test('o botão escreve o "@" no cursor, separado da palavra anterior', () => {
  expect(startMention(EMPTY_DRAFT)).toMatchObject({ text: '@', caret: 1 });
  expect(startMention(draftOf('Oi'))).toMatchObject({ text: 'Oi @', caret: 4 });
  expect(startMention({ ...draftOf('Oi  veja'), caret: 3 })).toMatchObject({ text: 'Oi @ veja', caret: 4 });
});

test('escolher uma pessoa troca o que foi digitado e desloca as menções seguintes', () => {
  const draft = draftOf('Oi @br e @Ana Lima, vejam', ANA);
  const next = insertMention(draft, { start: 3, term: 'br' }, BRUNO);
  expect(next.text).toBe('Oi @Bruno Sá  e @Ana Lima, vejam');
  expect(next.caret).toBe('Oi @Bruno Sá '.length);
  expect(next.mentions).toEqual(
    expect.arrayContaining([
      { ...BRUNO, start: 3 },
      { ...ANA, start: next.text.indexOf('@Ana') },
    ]),
  );
});

describe('edição do texto', () => {
  test('escrever antes ou depois mantém a menção no lugar certo', () => {
    const draft = draftOf('@Ana Lima veja', ANA);
    expect(editDraft(draft, 'Oi, @Ana Lima veja')).toMatchObject({
      mentions: [{ ...ANA, start: 4 }],
      caret: 4,
    });
    expect(editDraft(draft, '@Ana Lima veja isto')).toMatchObject({
      mentions: [{ ...ANA, start: 0 }],
      caret: '@Ana Lima veja isto'.length,
    });
    expect(editDraft(EMPTY_DRAFT, 'Oi')).toEqual({ text: 'Oi', mentions: [], caret: 2 });
  });

  test('apagar um pedaço tira a menção inteira', () => {
    const draft = draftOf('Oi @Ana Lima e @Bruno Sá', ANA, BRUNO);
    expect(editDraft(draft, 'Oi @Ana Lim e @Bruno Sá')).toEqual({
      text: 'Oi  e @Bruno Sá',
      mentions: [{ ...BRUNO, start: 6 }],
      caret: 3,
    });
    expect(editDraft(draft, 'Oi @Ana Lima e @Bruno S')).toEqual({
      text: 'Oi @Ana Lima e ',
      mentions: [{ ...ANA, start: 3 }],
      caret: 15,
    });
  });

  test('apagar um trecho que pega duas menções tira as duas', () => {
    const draft = draftOf('Oi @Ana Lima e @Bruno Sá, vejam', ANA, BRUNO);
    expect(editDraft(draft, 'Oi @Ana Bruno Sá, vejam')).toEqual({
      text: 'Oi , vejam',
      mentions: [],
      caret: 3,
    });
  });

  test('escrever no meio de uma menção a transforma em texto comum', () => {
    const draft = draftOf('@Ana Lima veja', ANA);
    expect(editDraft(draft, '@Ana Maria Lima veja')).toMatchObject({
      text: '@Ana Maria Lima veja',
      mentions: [],
    });
  });

  test('letras repetidas ao lado não desfazem a menção', () => {
    const draft = draftOf('@Ana Lima', ANA);
    expect(editDraft(draft, '@@Ana Lima').mentions).toEqual([{ ...ANA, start: 1 }]);
    expect(editDraft(draftOf('@@Ana Lima', ANA), '@Ana Lima').mentions).toEqual([{ ...ANA, start: 0 }]);
    expect(editDraft(draft, '@Ana Limaa').mentions).toEqual([{ ...ANA, start: 0 }]);
  });

  test('trocar ou apagar o texto todo não deixa menção para trás', () => {
    expect(editDraft(draftOf('@Ana Lima', ANA), 'Combinado')).toMatchObject({
      text: 'Combinado',
      mentions: [],
    });
    expect(editDraft(draftOf('@Ana Lima', ANA), '')).toEqual(EMPTY_DRAFT);
  });
});

test('cada pessoa é avisada uma vez só', () => {
  expect(mentionedIds(draftOf('@Ana Lima e @Bruno Sá e @Ana Lima', ANA, BRUNO, ANA))).toEqual([
    'u-ana',
    'u-bruno',
  ]);
});
