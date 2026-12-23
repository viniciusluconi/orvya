import { DEADLINE, HEARING, MATTER, publication, search } from '../dados/publicacoes';
import {
  assignBody,
  assignedMessage,
  checkAssign,
  draftsFrom,
  newDraft,
  withDraftErrors,
} from '@/features/publicacoes/assign';
import {
  activityWhen,
  assignHref,
  communicationLabel,
  isTaken,
  listContextOf,
  matterTitle,
  originNote,
  pendingInMany,
  pendingWarning,
  publicationDate,
  publicationError,
  publicationHref,
  searchStatus,
  treatedLabel,
} from '@/features/publicacoes/rules';
import {
  highlightSegments,
  publicationPreview,
  publicationText,
  readingBlocks,
  type TextSegment,
} from '@/features/publicacoes/text';
import { ApiError } from '@/lib/errors';
import { setTimeZone } from '@/lib/format';

afterEach(() => setTimeZone('America/Sao_Paulo'));

const marked = (segments: TextSegment[]) =>
  segments.filter(({ kind }) => kind).map(({ kind, text }) => [kind, text]);
const joined = (segments: TextSegment[]) => segments.map(({ text }) => text).join('');

describe('texto da publicação', () => {
  test('converte HTML em texto e junta as linhas vazias, como no web', () => {
    expect(
      publicationText('<p>Intimação</p><p></p><p>Prazo: <b>15 dias</b></p><script>alert(1)</script>'),
    ).toBe('Intimação\n\nPrazo: 15 dias');
    expect(publicationText('Linha 1  \r\n\r\n\r\nLinha 2')).toBe('Linha 1\n\nLinha 2');
    expect(
      publicationText('<table><tr><td>Classe</td><td>Cível</td></tr><tr><td>Vara</td></tr></table>'),
    ).toBe('Classe Cível\nVara');
    expect(publicationText('<style>.a{color:red}</style>Vistos.<br/>Intime-se.')).toBe('Vistos.\nIntime-se.');
  });

  test('traduz os códigos dos acentos mesmo sem HTML e preserva o sinal de menor do texto', () => {
    expect(publicationText('Peti&ccedil;&atilde;o &amp; r&eacute;plica')).toBe('Petição & réplica');
    expect(publicationText('multa se o valor for <1000 ou se x < y')).toBe(
      'multa se o valor for <1000 ou se x < y',
    );
    expect(publicationText('')).toBe('');
  });

  test('a prévia sai em uma linha, curta, e não converte o texto inteiro à toa', () => {
    expect(publicationPreview('<p>Vistos.</p><p>Intime-se.</p>')).toBe('Vistos. Intime-se.');
    const long = publicationPreview('palavra '.repeat(6000));
    expect(long).toHaveLength(421);
    expect(long.endsWith('…')).toBe(true);
    // Um estilo enorme no começo não deixa a prévia vazia.
    expect(publicationPreview(`<style>${'a{}'.repeat(4000)}</style><p>Vistos.</p>`)).toBe('Vistos.');
  });
});

describe('destaques', () => {
  const text =
    'Intimação: manifeste-se no prazo de 15 (quinze) dias úteis. Audiência em 10/12/2026 às 14h30; sentença de 3 de novembro de 2026.';

  test('marca prazos e datas sem perder nada do texto', () => {
    const segments = highlightSegments(text, { rules: true });
    expect(marked(segments)).toEqual([
      ['deadline', 'prazo de 15 (quinze) dias úteis'],
      ['date', '10/12/2026 às 14h30'],
      ['date', '3 de novembro de 2026'],
    ]);
    expect(joined(segments)).toBe(text);
    expect(marked(highlightSegments('No prazo legal de cinco dias corridos.', { rules: true }))).toEqual([
      ['deadline', 'prazo legal de cinco dias corridos'],
    ]);
    // "Prazo de manifestação" não diz quantos dias.
    expect(marked(highlightSegments('Aguarde o prazo de manifestação.', { rules: true }))).toEqual([]);
  });

  test('marca o termo pesquisado, e no encontro de dois fica o que começa antes', () => {
    expect(marked(highlightSegments(text, { query: 'INTIMAÇÃO', rules: false }))).toEqual([
      ['match', 'Intimação'],
    ]);
    expect(marked(highlightSegments('Valor (R$ 1.000,00).', { query: '(R$', rules: false }))).toEqual([
      ['match', '(R$'],
    ]);
    expect(marked(highlightSegments(text, { query: '15', rules: true }))[0]).toEqual([
      'deadline',
      'prazo de 15 (quinze) dias úteis',
    ]);
    expect(marked(highlightSegments(text, { query: 'a', rules: false }))).toEqual([]);
  });

  test('divide o texto em linhas, com o respiro das linhas em branco e os destaques no lugar', () => {
    const blocks = readingBlocks(
      highlightSegments('Vistos.\nPrazo de 5 dias.\n\nIntime-se.', { rules: true }),
    );
    expect(blocks.map(({ above, segments }) => [above, joined(segments)])).toEqual([
      ['line', 'Vistos.'],
      ['line', 'Prazo de 5 dias.'],
      ['blank', 'Intime-se.'],
    ]);
    expect(marked(blocks[1].segments)).toEqual([['deadline', 'Prazo de 5 dias']]);
  });

  test('uma linha de muitas páginas vira pedaços curtos, cortados no fim das frases', () => {
    const line = 'Trata-se de ação de cobrança com prazo de 15 dias para resposta. '.repeat(300).trim();
    const blocks = readingBlocks(highlightSegments(line, { rules: true }));
    expect(blocks.length).toBeGreaterThan(8);
    expect(blocks.every(({ segments }) => joined(segments).length <= 1800)).toBe(true);
    expect(blocks.slice(1).every(({ above }) => above === 'piece')).toBe(true);
    expect(blocks[1].segments[0].text.startsWith('Trata-se')).toBe(true);
    expect(blocks.map(({ segments }) => joined(segments)).join('')).toBe(line);
    // Sem nenhum espaço também termina.
    expect(
      readingBlocks([{ text: 'x'.repeat(5000) }]).map(({ segments }) => joined(segments).length),
    ).toEqual([1800, 1800, 1400]);
  });
});

describe('regras', () => {
  test('o dia da publicação é o de Brasília em qualquer fuso', () => {
    setTimeZone('Asia/Tokyo');
    expect(publicationDate({ publishedAt: '2026-12-21T15:00:00.000Z' })).toBe('21/12/2026');
    expect(publicationDate({ publishedAt: '2026-12-22T01:30:00.000Z' })).toBe('21/12/2026');
  });

  test('nomes, observação de origem e quem tratou', () => {
    expect(matterTitle(MATTER)).toBe(
      'Ficha 0012 - 1000123-64.2026.8.26.0100 - Marina Prates x Banco Aurora S.A.',
    );
    expect(matterTitle({ ...MATTER, sublabel: null })).toBe('Ficha 0012 - Marina Prates x Banco Aurora S.A.');
    expect(originNote(publication())).toBe('Criada a partir da publicação de 21/12/2026 (TJSP).');
    expect(originNote(publication({ journal: null }))).toBe('Criada a partir da publicação de 21/12/2026.');
    expect(communicationLabel(publication())).toBeNull();
    expect(communicationLabel(publication({ communicationType: 'Edital' }))).toBe('Edital');
    const treated = { treatedByName: 'Rafael Costa', treatedAt: '2026-12-22T13:05:00.000Z' };
    expect(treatedLabel(publication({ status: 'REJECTED', ...treated }))).toBe(
      'Dispensada por Rafael Costa em 22/12/2026, 10:05',
    );
    expect(treatedLabel(publication(treated))).toBeNull();
  });

  test('quando a atividade acontece', () => {
    expect(activityWhen(DEADLINE)).toBe('Vence em 12/02/2027');
    expect(activityWhen(HEARING)).toBe('18/03/2027 às 14:30');
    expect(activityWhen({ ...HEARING, allDay: true })).toBe('18/03/2027');
    expect(activityWhen({ type: 'TASK', dueDate: '2027-01-08' })).toBe('Até 08/01/2027');
    expect(activityWhen({ type: 'TASK' })).toBe('Sem data');
  });

  test('avisa antes de concluir só quando há prazo ou audiência sem atividade', () => {
    const none = { activitiesCount: 0 };
    expect(pendingWarning([DEADLINE], none)).toBe(
      'O texto indica um prazo (vence em 12/02/2027). Concluir agora não cria nenhuma atividade na agenda.',
    );
    expect(pendingWarning([{ ...DEADLINE, dueDate: null }], none)).toContain('um prazo (Prazo para réplica)');
    expect(pendingWarning([HEARING], none)).toContain('O texto indica uma audiência.');
    expect(pendingWarning([DEADLINE, HEARING], none)).toContain('2 prazos ou audiências');
    expect(pendingWarning([{ type: 'TASK', title: 'Verificar', dueDate: '2027-01-08' }], none)).toBeNull();
    expect(pendingWarning([DEADLINE], { activitiesCount: 1 })).toBeNull();
    expect(pendingWarning([], none)).toBeNull();
  });

  test('os endereços levam a lista de origem, e valores estranhos caem no padrão', () => {
    expect(publicationHref('x1')).toBe('/publicacoes/x1');
    const list = { status: 'REJECTED', kind: 'INTIMATION', q: 'réplica', period: '30d' } as const;
    expect(publicationHref('x1', list)).toBe(
      '/publicacoes/x1?situacao=REJECTED&tipo=INTIMATION&q=r%C3%A9plica&periodo=30d',
    );
    expect(
      listContextOf({ situacao: 'REJECTED', tipo: 'INTIMATION', q: 'réplica', periodo: '30d' }, 'RECEIVED'),
    ).toEqual(list);
    expect(listContextOf({ situacao: 'EXCLUDED', tipo: 'x', periodo: '2d' }, 'ASSIGNED')).toEqual({
      status: 'ASSIGNED',
      kind: 'ALL',
      q: '',
      period: 'all',
    });
    expect(assignHref('x1')).toBe('/publicacoes/x1/atribuir');
    expect(assignHref('x1', { title: 'Réplica', dueDate: '2027-02-12' })).toBe(
      '/publicacoes/x1/atribuir?origem=lista&titulo=R%C3%A9plica&data=2027-02-12',
    );
  });

  test('situação do nome acompanhado: vale a primeira', () => {
    const now = Date.parse('2026-12-22T12:00:00.000Z');
    expect(searchStatus(search(), now)).toEqual({ label: 'Ativa', tone: 'success' });
    expect(searchStatus(search({ isActive: false, lastError: 'falha' }), now).label).toBe('Inativa');
    expect(searchStatus(search({ activeFrom: '2026-12-24T12:00:00.000Z', lastError: 'x' }), now).label).toBe(
      'Ativa a partir de 24/12/2026, 09:00',
    );
    expect(searchStatus(search({ lastError: 'DJEN fora do ar' }), now)).toEqual({
      label: 'Falha na busca',
      tone: 'danger',
    });
  });

  test('aviso de prazo em várias: só afirma o que se sabe', () => {
    expect(pendingInMany(1, 45)).toBe(
      'O texto de ao menos 1 das 45 publicações indica prazo. Concluir agora não cria nenhuma atividade na agenda.',
    );
    expect(pendingInMany(2, 2)).toMatch(/^O texto das 2 publicações indica prazo\./);
  });

  test('os erros do servidor usam as palavras do app', () => {
    const taken = new ApiError(409, 'PUBLICATION_ALREADY_ASSIGNED', 'Publicações atribuídas não podem…');
    expect(publicationError(taken)).toBe('Esta publicação já foi concluída.');
    expect(isTaken(taken)).toBe(true);
    // Excluída por outra pessoa: o servidor responde como se ela não existisse.
    const gone = new ApiError(404, 'NOT_FOUND', 'Publicação não encontrada.');
    expect(publicationError(gone)).toBe(gone);
    expect(isTaken(gone)).toBe(true);
    const other = new ApiError(403, 'FORBIDDEN', 'Seu perfil não permite esta ação.');
    expect(publicationError(other)).toBe(other);
    expect(isTaken(other)).toBe(false);
  });
});

describe('criar atividades e concluir', () => {
  const all = () => true;

  test('as sugestões do Assistente entram primeiro, sem repetir o mesmo tipo e dia', () => {
    const assistant = [{ ...DEADLINE, title: 'Réplica à contestação' }];
    const drafts = draftsFrom(assistant, [DEADLINE, HEARING], 'u-carla', all);
    expect(drafts.map(({ title, date, time }) => [title, date, time])).toEqual([
      ['Réplica à contestação', '2027-02-12', '09:00'],
      ['Audiência de conciliação', '2027-03-18', '14:30'],
    ]);
    const limited = draftsFrom([], [DEADLINE], 'u-carla', (type) => type === 'TASK');
    expect(limited[0].checked).toBe(false);
  });

  test('confere só o que está marcado', () => {
    const matter = { id: 'p1', label: 'Marina Prates' };
    const blank = newDraft('nova-0', 'u-carla', 'DEADLINE');
    expect(checkAssign({ matter: null, activities: [], workflowId: null })).toEqual({
      matter: 'Selecione o processo',
    });
    expect(checkAssign({ matter, activities: [blank], workflowId: null })).toEqual({
      'activities.nova-0.title': 'Obrigatório',
      'activities.nova-0.date': 'Informe a data do prazo',
    });
    expect(checkAssign({ matter, activities: [{ ...blank, checked: false }], workflowId: null })).toEqual({});
    const task = { ...blank, type: 'TASK' as const, title: 'Ligar para a cliente' };
    expect(checkAssign({ matter, activities: [task], workflowId: null })).toEqual({});
  });

  test('envia a data de cada tipo no campo certo e só as marcadas', () => {
    const [deadline, hearing] = draftsFrom([], [DEADLINE, HEARING], 'u-carla', all);
    expect(
      assignBody({
        matter: { id: 'p1', label: '' },
        activities: [
          { ...deadline, title: '  Réplica  ' },
          hearing,
          { ...deadline, key: 'x', checked: false },
        ],
        workflowId: 'w1',
      }),
    ).toEqual({
      matterId: 'p1',
      createActivities: [
        {
          type: 'DEADLINE',
          title: 'Réplica',
          responsibleId: 'u-carla',
          dueDate: '2027-02-12',
          startAt: null,
        },
        {
          type: 'HEARING',
          title: 'Audiência de conciliação',
          responsibleId: 'u-carla',
          dueDate: null,
          startAt: '2027-03-18T17:30:00.000Z',
        },
      ],
      workflowId: 'w1',
    });
  });

  test('a recusa do servidor aparece na linha certa, mesmo com linhas desmarcadas no meio', () => {
    const [deadline, hearing] = draftsFrom([], [DEADLINE, HEARING], 'u-carla', all);
    const refused = new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [
        { path: 'createActivities.0.startAt', message: 'Data/hora inválida' },
        { path: 'matterId', message: 'Processo não encontrado.' },
        { path: 'workflowId', message: 'Workflow não encontrado.' },
        { path: 'createActivities', message: 'Responsável não encontrado no escritório.' },
      ],
    });
    const mapped = withDraftErrors(refused, [{ ...deadline, checked: false }, hearing]) as ApiError;
    expect(mapped.fieldErrors).toEqual({
      [`activities.${hearing.key}.date`]: 'Data/hora inválida',
      matter: 'Processo não encontrado.',
      workflowId: 'Modelo de atividades não encontrado.',
      activities: 'Responsável não encontrado no escritório.',
    });
  });

  test('mensagem do resultado no número certo', () => {
    expect(assignedMessage(0)).toBe('Publicação concluída no processo.');
    expect(assignedMessage(1)).toBe('1 atividade criada e publicação concluída.');
    expect(assignedMessage(3)).toBe('3 atividades criadas e publicação concluída.');
  });
});
