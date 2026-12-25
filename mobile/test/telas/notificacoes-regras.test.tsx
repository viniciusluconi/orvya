import { destinationOf } from '@/features/notificacoes/access';
import { emptyTitle, tabsOf, unreadOf } from '@/features/notificacoes/filters';
import { needsCheck, suggestionLabel, suggestionPath, targetsOf } from '@/features/notificacoes/hearing';
import { areasOf, payloadOf } from '@/features/notificacoes/liveUpdates';
import { noticeColors } from '@/features/notificacoes/noticeColors';
import {
  alertContext,
  alertDay,
  alertPreview,
  alertText,
  alertTime,
  categoryIcon,
  categoryLabel,
  groupByDay,
} from '@/features/notificacoes/presentation';
import { nextBadge, planTap, readPush } from '@/features/notificacoes/pushRules';
import { withChanges } from '@/features/notificacoes/useAlertMarks';
import { screensOverSheets } from '@/features/notificacoes/useNotificationTaps';
import type { Perms } from '@/lib/auth';
import {
  alert,
  deadline,
  matter,
  movement,
  pushNotification,
  pushPayload,
  suggestion,
} from '../dados/notificacoes';
import { shadesOf } from '@/theme';
import { contrast } from '@/theme/legible';
import { ME } from '../telas';

describe('data e hora', () => {
  // 17/11/2026, 12h em Brasília.
  const now = Date.parse('2026-11-17T15:00:00Z');
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

  test.each([
    [ago(5), 'TODAY'],
    ['2026-11-17T03:30:00Z', 'TODAY'],
    ['2026-11-17T02:30:00Z', 'YESTERDAY'],
    ['2026-11-16T03:00:00Z', 'YESTERDAY'],
    ['2026-11-16T02:59:00Z', 'OLDER'],
    // O relógio do aparelho está atrás do servidor, e o aviso parece ser de amanhã.
    ['2026-11-18T04:00:00Z', 'TODAY'],
  ])('%s é %s', (at, day) => {
    expect(alertDay(at, now)).toBe(day);
  });

  test.each([
    [ago(0), 'agora'],
    [ago(-2), 'agora'],
    [ago(38), '38 min'],
    [ago(60), '11:00'],
    ['2026-11-17T02:30:00Z', '23:30'],
    ['2026-11-15T15:00:00Z', '15/11'],
    ['2025-12-30T15:00:00Z', '30/12/2025'],
  ])('%s aparece como %s', (at, text) => {
    expect(alertTime(at, now)).toBe(text);
  });

  test('agrupa em Hoje, Ontem e Anteriores, na ordem em que chegaram', () => {
    const rows = [ago(5), ago(60), '2026-11-17T02:30:00Z', '2026-11-10T12:00:00Z'].map((createdAt, index) =>
      alert(String(index), { createdAt }),
    );
    const groups = groupByDay(rows, now);
    expect(groups.map((group) => [group.title, group.data.map((row) => row.id)])).toEqual([
      ['Hoje', ['0', '1']],
      ['Ontem', ['2']],
      ['Anteriores', ['3']],
    ]);
    expect(new Set(groups.map((group) => group.key)).size).toBe(3);
  });
});

describe('textos', () => {
  test('número do processo sai pontuado, sem mexer em outros números', () => {
    expect(alertText('Processo 00012345620258260001: recurso.')).toBe(
      'Processo 0001234-56.2025.8.26.0001: recurso.',
    );
    expect(alertText('OAB 123456/SP · 10 processos.')).toBe('OAB 123456/SP · 10 processos.');
    expect(alertText('100012345620258260001')).toBe('100012345620258260001');
  });

  test.each([
    ['Envelope concluído: Contrato', 'Assinatura concluída: Contrato'],
    ['Envelope recusado: Contrato', 'Assinatura recusada: Contrato'],
    ['Envelope anulado: Contrato', 'Assinatura anulada: Contrato'],
    ['Envelope expirado: Contrato', 'Assinatura vencida: Contrato'],
    ['Ana Lima visualizou o envelope: Contrato', 'Ana Lima visualizou o documento para assinar: Contrato'],
    ['Um destinatário recusou o envelope.', 'Um destinatário recusou a assinatura.'],
    ['Reconecte o ODSign', 'Reconecte a assinatura eletrônica'],
    ['A conexão com o ODSign foi desfeita no ODSign', 'A conexão da assinatura eletrônica foi desfeita'],
    ['Certificado da Efí vencido: Conta', 'Certificado da conta de cobrança vencido: Conta'],
    [
      'Certificado da Efí vence em 10/01/2027: Conta',
      'Certificado da conta de cobrança vence em 10/01/2027: Conta',
    ],
    ['Monitoramento desligado: execução da pena no SEEU', 'Monitoramento desligado: execução da pena'],
  ])('"%s" vira "%s"', (from, to) => {
    expect(alertText(from)).toBe(to);
  });

  test.each([
    'O ODSign não aceitou mais a autorização do escritório. Conecte de novo com o botão Conectar com ODSign; os envelopes e vínculos continuam no Orvya.',
    'A conta ODSign desconectou o Orvya. Para voltar a enviar e acompanhar envelopes, conecte de novo com o botão Conectar com ODSign.',
    'Gere um novo certificado na Efí (API › Meus certificados) e envie nas configurações da conta para manter saldo e extrato.',
    'Souza (00012345620258260001). A execução da pena tramita no SEEU, que não tem consulta automática, então a busca automática foi desligada.',
  ])('nome de sistema não chega à pessoa: %s', (text) => {
    expect(alertText(text)).not.toMatch(/ODSign|Efí|API|SEEU|envelope/);
  });

  test('o que a pessoa digitou não muda', () => {
    expect(alertText('Tarefa atribuída a você: Reconecte o ODSign')).toContain('ODSign');
  });

  test('vínculo mostra registro, número e nome do processo, sem repetir', () => {
    const number = '0001234-56.2026.8.26.0001';
    expect(alertContext(deadline)).toBe(`Contestação · ${number} · ${matter.title}`);
    expect(alertContext({ contextLabel: matter.title, matter })).toBe(`${number} · ${matter.title}`);
    expect(alertContext({ contextLabel: 'Fatura nº 12 · Ana Lima' })).toBe('Fatura nº 12 · Ana Lima');
    expect(alertContext({})).toBe('');
  });

  test('andamento longo é cortado antes de ir para a lista', () => {
    expect(alertPreview('a'.repeat(5000))).toHaveLength(401);
    expect(alertPreview(null)).toBe('');
  });

  test('categoria fora da lista do web tem nome e ícone, e uma desconhecida não quebra', () => {
    expect([categoryLabel('DOCUMENT'), categoryIcon('DOCUMENT')]).toEqual(['Documentos', 'file-signature']);
    expect([categoryLabel('NOVA'), categoryIcon('NOVA')]).toEqual(['Outros', 'bell']);
  });
});

describe('abas', () => {
  const counts = { unread: 7, important: 2, byCategory: { TASK: 4, INTEGRATION: 0, DOCUMENT: 3 } };

  test('mostram as não lidas, e "Conexões" só aparece quando tem alguma', () => {
    const labels = (current: 'ALL' | 'INTEGRATION') => tabsOf(counts, current).map((tab) => tab.label);
    expect(labels('ALL')).not.toContain('Conexões');
    expect(labels('INTEGRATION')).toContain('Conexões');
    expect(tabsOf({ ...counts, byCategory: { INTEGRATION: 1 } }, 'ALL').map((tab) => tab.label)).toContain(
      'Conexões',
    );
    expect([unreadOf('ALL', counts), unreadOf('IMPORTANT', counts), unreadOf('TASK', counts)]).toEqual([
      7, 2, 4,
    ]);
    expect(unreadOf('TASK', undefined)).toBe(0);
  });

  test.each([
    ['ALL', 'ALL', 'Tudo em dia'],
    ['ALL', 'UNREAD', 'Nenhuma notificação não lida'],
    ['ALL', 'READ', 'Nenhuma notificação lida'],
    ['IMPORTANT', 'UNREAD', 'Nenhuma notificação importante não lida'],
    ['TASK', 'READ', 'Nenhuma notificação lida nesta categoria'],
  ] as const)('%s e %s, vazia: %s', (tab, reading, title) => {
    expect(emptyTitle(tab, reading)).toBe(title);
  });
});

test('a notificação alterada fica no lugar, até quando sai do filtro; a renovada pelo servidor vence', () => {
  const [first, second] = [alert('1'), alert('2', { createdAt: new Date(0).toISOString() })];
  const read = { ...second, readAt: '2026-12-22T10:00:00.000Z' };
  expect(withChanges([first, second], new Map([['2', read]]))[1].readAt).toBe(read.readAt);
  expect(withChanges([first], new Map([['2', read]])).map((row) => row.id)).toEqual(['1', '2']);
  const renewed = { ...second, createdAt: new Date().toISOString() };
  expect(withChanges([renewed], new Map([['2', read]]))[0].readAt).toBeNull();
});

describe('para onde cada notificação leva', () => {
  const perms = (allowed: string[], features: string[] = []) =>
    ({
      can: (action: string) => allowed.includes(action),
      feature: (feature: string) => features.includes(feature),
    }) as unknown as Perms;

  test('abre o registro, explica o que o app não tem e respeita a permissão', () => {
    const none = perms([]);
    expect(destinationOf(deadline.link, none)).toEqual({ href: '/atividades/t-contestacao', reason: null });
    expect(destinationOf(null, none)).toEqual({ href: null, reason: null });
    expect(destinationOf('/app/lawsuit-search/results?search=1', none).reason).toBe('missing');
    expect(destinationOf('/app/publications', none).reason).toBe('forbidden');
    expect(destinationOf('/app/publications', perms(['publications.access'], ['publications'])).href).toBe(
      '/publicacoes',
    );
    expect(destinationOf('/app/financial/bills/f1', perms(['honoraries.access'])).reason).toBe('forbidden');
    expect(destinationOf('/app/financial/honoraries', perms(['honoraries.access'])).href).toBe(
      '/financeiro?aba=honorarios',
    );
    expect(destinationOf('/app/charges', none).reason).toBe('forbidden');
    expect(destinationOf('/app/odsign/envelopes/e1', none).reason).toBe('forbidden');
    expect(destinationOf('/app/reports', none).reason).toBe('forbidden');
    expect(destinationOf('/app/config/office', none).reason).toBe('forbidden');
  });
});

describe('conteúdo do aviso do iPhone', () => {
  test('lê os campos do Orvya na raiz do conteúdo, e não em `data`', () => {
    expect(readPush(pushNotification(pushPayload()))).toEqual({
      alertId: 'a-prazo',
      tenantId: 't-silva',
      link: '/app/calendar?activity=t-contestacao',
    });
  });

  test('andamento sem endereço abre os andamentos do processo', () => {
    expect(readPush(pushNotification(pushPayload({ link: null, movementMatterId: 'p-souza' })))?.link).toBe(
      '/app/matters/p-souza?tab=events',
    );
    expect(readPush(pushNotification(pushPayload({ link: null })))?.link).toBeNull();
  });

  test.each([[{}], [{ alertId: 'a1' }], [{ alertId: 1, tenantId: 't1' }], [{ alertId: '', tenantId: 't1' }]])(
    'conteúdo estranho não abre nada: %j',
    (payload) => {
      expect(readPush(pushNotification(payload))).toBeNull();
    },
  );

  test('aviso local ou sem gatilho não é do Orvya', () => {
    expect(readPush({ request: { trigger: null } } as never)).toBeNull();
    expect(readPush({ request: { trigger: { type: 'timeInterval', seconds: 1 } } } as never)).toBeNull();
  });
});

describe('aviso tocado', () => {
  const target = { alertId: 'a1', tenantId: 't-silva', link: null };
  const me = {
    ...ME,
    memberships: [...ME.memberships, { tenantId: 't-lima', tenantName: 'Lima', tenantStatus: 'ACTIVE' }],
  };

  test.each([
    ['do escritório aberto', target, undefined, 'open'],
    ['de outro escritório da pessoa', { ...target, tenantId: 't-lima' }, 'u-carla', 'switch'],
    ['de um escritório de que ela saiu', { ...target, tenantId: 't-outro' }, 'u-carla', 'list'],
    ['de quem usou este iPhone antes', target, 'u-outra', 'ignore'],
  ] as const)('%s', (_, tapped, owner, plan) => {
    expect(planTap(tapped, me, owner)).toBe(plan);
  });

  test('conta quantas telas fechar para sair das folhas', () => {
    const tree = (...names: string[]) => {
      const app = { name: '(app)', state: { routes: names.map((name) => ({ name })) } };
      return { routes: [{ name: '__root', state: { routes: [app] } }] };
    };
    expect(screensOverSheets(tree('(abas)', 'processos/[id]/index'))).toBe(0);
    expect(screensOverSheets(tree('(abas)', 'processos/[id]/index', 'atividades/(folha)/nova'))).toBe(1);
    expect(screensOverSheets(tree('(abas)', '(cheia)/prazos', 'atividades/[id]'))).toBe(2);
    expect(screensOverSheets(undefined)).toBe(0);
  });
});

describe('número no ícone', () => {
  test.each([
    ['com um escritório, são as não lidas dele', { current: 9, previous: 5, unread: 3, offices: 1 }, 3],
    ['com mais de um, desconta o que foi lido aqui', { current: 9, previous: 5, unread: 3, offices: 2 }, 7],
    [
      'na primeira conferência, vale o número que o servidor mandou',
      { current: 9, previous: undefined, unread: 3, offices: 2 },
      9,
    ],
    ['nunca fica abaixo do que este escritório tem', { current: 1, previous: 5, unread: 4, offices: 2 }, 4],
    [
      'aviso novo não é somado: o servidor já mandou o total',
      { current: 6, previous: 3, unread: 4, offices: 2 },
      6,
    ],
  ])('%s', (_, input, expected) => {
    expect(nextBadge(input)).toBe(expected);
  });
});

describe('tempo real', () => {
  test('cada evento atualiza só o que mudou', () => {
    expect(areasOf('ready', null)).toEqual(['alerts']);
    expect(areasOf('alert.read', { category: 'TASK' })).toEqual(['alerts']);
    expect(areasOf('alert.created', { category: 'TASK' })).toEqual([
      'alerts',
      'activities',
      'workspace',
      'task-lists',
    ]);
    expect(areasOf('alert.created', { category: 'MOVEMENT', matterId: 'p1', link: '/app/alerts' })).toEqual([
      'alerts',
      'matters',
    ]);
    expect(areasOf('alert.created', { link: '/app/odsign/envelopes/e1' })).toEqual(['alerts', 'odsign']);
    // Sem nenhum campo (fatura vencida em lote), ainda atualiza as notificações.
    expect(areasOf('alert.created', null)).toEqual(['alerts']);
    expect(areasOf('message', null)).toEqual([]);
  });

  test('conteúdo ilegível não derruba a leitura', () => {
    expect(payloadOf('{"type":"alert.created","payload":{"category":"TASK"}}')).toEqual({ category: 'TASK' });
    for (const data of ['', 'x', 'null', '{}', '{"payload":1}']) expect(payloadOf(data)).toBeNull();
  });
});

describe('aviso da plataforma', () => {
  test('usa as cores escolhidas só quando dá para ler', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 0);
    expect(noticeColors({ textColor: '#ffffff', backgroundColor: '#2563eb' })).toEqual({
      text: '#ffffff',
      background: '#2563eb',
    });
    const unreadable = noticeColors({ textColor: '#ffffff', backgroundColor: '#ffff00' });
    const [text, background] = [shadesOf(unreadable.text), shadesOf(unreadable.background)];
    for (const scheme of ['light', 'dark'] as const)
      expect(contrast(text[scheme], background[scheme])).toBeGreaterThan(4.5);
    expect(noticeColors({ textColor: 'white', backgroundColor: 'red' })).toEqual(unreadable);
  });
});

describe('sugestão de audiência', () => {
  test('o texto traz só o que o andamento informou', () => {
    expect(suggestionLabel(suggestion())).toBe('Criar audiência · 14/01/2027 · 14:00 · Virtual');
    expect(suggestionLabel(suggestion({ action: 'CANCEL', date: null, time: null, modality: null }))).toBe(
      'Cancelar audiência',
    );
  });

  test('pede conferência com baixa confiança, até alguém dizer que está certa', () => {
    expect(needsCheck(suggestion({ confidence: 0.4 }))).toBe(true);
    expect(needsCheck(suggestion({ confidence: 0.4, feedback: 'UP' }))).toBe(false);
    expect(needsCheck(suggestion())).toBe(false);
  });

  test('só oferece as audiências que a pessoa pode alterar', () => {
    const activities = [
      { id: 'h1', title: 'Audiência una', startAt: '2027-01-10T17:00:00.000Z', canApply: true },
      { id: 'h2', title: 'Outra', startAt: null, canApply: false },
    ];
    expect(targetsOf(suggestion({ activities }))).toEqual([
      { value: 'h1', label: '10/01/2027, 14:00 · Audiência una' },
    ]);
  });

  test('o voto vai para a notificação ou, sem ela, para o processo', () => {
    expect(suggestionPath({ matter, alertId: 'a1' }, 'v1')).toBe('/alerts/a1/hearing-suggestions/v1');
    expect(suggestionPath({ matter }, 'v1')).toBe('/matters/p-souza/hearing-suggestions/v1');
  });
});

test('o aviso de andamento lido não perde o vínculo', () => {
  expect(alertContext(movement)).toContain(matter.title);
});
