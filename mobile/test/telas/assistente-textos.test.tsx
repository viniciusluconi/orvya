import {
  answer,
  approval,
  conversation,
  DEADLINE,
  NOTICE,
  OLD_DRAFT,
  SKILLS,
  chat,
  tool,
} from '../dados/assistente';
import { attachmentsBody, checkFiles, MAX_TOTAL, roomFor } from '@/features/assistente/attachments';
import { areasOf, changedLines, changedPieces } from '@/features/assistente/changes';
import { cleanAssistantText, cleanNotice, isTechnical } from '@/features/assistente/cleanText';
import { creditsLeft, creditsRunningOut } from '@/features/assistente/credits';
import { addMention, canSend, EMPTY, putBack } from '@/features/assistente/draft';
import { assistantError, streamError } from '@/features/assistente/errors';
import { itemIcon, parseItems, settleItems, showsKind } from '@/features/assistente/itemBlock';
import { safeHref } from '@/features/assistente/links';
import { parseBlocks, parseInline, plainText, settleMarkdown } from '@/features/assistente/markdown';
import { markdownToHtml, markdownToText } from '@/features/assistente/markdownOutput';
import {
  activityOf,
  answerText,
  documentsOf,
  followUps,
  pendingOf,
  skipApprovals,
  toSegments,
} from '@/features/assistente/message';
import { pageOf } from '@/features/assistente/open';
import { readBase64 } from '@/features/assistente/readFile';
import { messageSources, splitSources } from '@/features/assistente/sources';
import { toSteps } from '@/features/assistente/steps';
import { isInstant, suggestionsFor } from '@/features/assistente/suggestions';
import { chatWhen, dayLabel, elapsed, groupChats } from '@/features/assistente/time';
import { matchSkills, triggerAt, withoutTrigger } from '@/features/assistente/triggers';
import type { Mention } from '@/features/assistente/types';
import type { Perms } from '@/lib/auth';
import { ApiError, NETWORK_MESSAGE, NetworkError } from '@/lib/errors';

jest.mock('@/features/assistente/readFile', () => ({ readBase64: jest.fn() }));

// Regras do Assistente que não dependem de tela.

const FULL = { can: () => true } as unknown as Perms;
const NO_MONEY = { can: (action: string) => action !== 'financial.access' } as unknown as Perms;
const file = (name: string, mime: string, size = 1000) => ({ uri: `file:///${name}`, name, mime, size });
const MARINA: Mention = { type: 'contact', id: 'c9', label: 'Marina Prates' };

describe('textos do servidor', () => {
  test('tiram o nome dos serviços de fora e mantêm o sentido', () => {
    const cases: [string, string][] = [
      ['Conferindo com o ODSign', 'Conferindo as assinaturas'],
      ['Baixando o documento do ODSign', 'Baixando o documento assinado'],
      ['Sincronizando com o provedor', 'Atualizando as cobranças'],
      [
        'Envelope no ODSign com um documento do Orvya, um anexo ou a peça gerada aqui.',
        'Envelope na assinatura digital com um documento do Orvya, um anexo ou a peça gerada aqui.',
      ],
      [
        'Os destinatários recebem o convite assim que você confirmar, e o envio conta no plano do ODSign.',
        'Os destinatários recebem o convite assim que você confirmar.',
      ],
      [
        'No ODSign, o rascunho anterior continua como está (a API não exclui).',
        'O rascunho anterior continua na conta de assinatura digital.',
      ],
      [
        'Na conta ODSign, o envelope continua como está.',
        'Na conta de assinatura digital, o envelope continua como está.',
      ],
      [
        'O cancelamento vai para o provedor e não dá para desfazer. Parcelas já pagas continuam pagas.',
        'O cancelamento é enviado ao banco e não dá para desfazer. Parcelas já pagas continuam pagas.',
      ],
      [
        'A baixa manual vai para o provedor; o boleto deixa de valer.',
        'A baixa manual é enviada ao banco; o boleto deixa de valer.',
      ],
      [
        'A nota é emitida pela prefeitura via provedor e não dá para desfazer pelo Orvya.',
        'A nota é emitida pela prefeitura e não dá para desfazer pelo Orvya.',
      ],
      [
        'O contato não tem CPF nem CNPJ: o provedor pode recusar a emissão.',
        'O contato não tem CPF nem CNPJ: o banco pode recusar a emissão.',
      ],
      ['No Asaas, o carnê sai como boleto parcelado.', 'Nesta conta, o carnê sai como boleto parcelado.'],
      ['Conta principal (Efí Bank)', 'Conta principal'],
      ['Não foi possível concluir agora no ODSign.', 'Não foi possível concluir agora. Tente de novo.'],
    ];
    for (const [raw, clean] of cases) expect(cleanNotice(raw)).toBe(clean);
  });

  test('numa resposta, o provedor de internet e o nome de uma parte ficam como estão', () => {
    const text =
      'O provedor de internet foi condenado. A ré é a Asaas Gestão S.A., com contrato pelo ODSign.';
    expect(cleanAssistantText(text)).toBe(
      'O provedor de internet foi condenado. A ré é a Asaas Gestão S.A., com contrato pela assinatura digital.',
    );
  });

  test('reconhece o recado escrito para o próprio Assistente', () => {
    for (const text of [
      'Contato não encontrado: busque com buscar_contatos e mande o id.',
      'Mande a data em AAAA-MM-DD',
      'A conta da Anthropic atingiu o limite de uso.',
      'Informe matterId',
      'HTTP 500',
    ])
      expect(isTechnical(text)).toBe(true);
    for (const text of [
      '26 resultados, 18 atrasados',
      'Vence em 23/03/2026 (segunda-feira)',
      'Marina Prates',
    ])
      expect(isTechnical(text)).toBe(false);
  });

  test('os erros viram frases do app, sem plano, configuração do web nem fornecedor', () => {
    const error = (code: string, message = 'Texto do servidor', status = 422) =>
      assistantError(new ApiError(status, code, message));
    expect(error('CAPTAIN_UNAVAILABLE')).toBe('O Assistente não está disponível para o seu escritório.');
    expect(error('CAPTAIN_FEATURE_OFF')).toBe('Esta função do Assistente está desligada no seu escritório.');
    expect(error('PLAN_LIMIT_REACHED')).toBe(
      'O limite de uso do Assistente deste mês foi atingido. Ele volta no dia 1º do próximo mês.',
    );
    expect(error('PAYLOAD_TOO_LARGE')).toBe('Os anexos são grandes demais. Envie arquivos menores.');
    expect(error('TENANT_READ_ONLY')).toBe('O escritório está em modo somente leitura.');
    expect(error('UPSTREAM_ERROR', 'O Claude Code não respondeu.')).toBe(
      'O Assistente não conseguiu responder agora. Tente de novo.',
    );
    expect(error('OUTRO', 'O Claude Code não respondeu.')).toBe(
      'O Assistente não conseguiu responder agora. Tente de novo.',
    );
    expect(error('FORBIDDEN', 'Só os administradores do escritório usam o Assistente.')).toBe(
      'Só os administradores do escritório usam o Assistente.',
    );
    expect(
      assistantError(
        new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
          fieldErrors: [{ path: 'content', message: 'Escreva a mensagem.' }],
        }),
      ),
    ).toBe('Escreva a mensagem.');
    expect(assistantError(new NetworkError())).toBe(NETWORK_MESSAGE);
    expect(streamError('RATE_LIMITED')).toBe(
      'O Assistente está com muitos pedidos agora. Tente de novo em alguns minutos.',
    );
    expect(streamError(null)).toBe('O Assistente não conseguiu responder agora. Tente de novo.');
  });
});

describe('Markdown das respostas', () => {
  test('títulos, listas com níveis, tabela, citação, código e linha', () => {
    const blocks = parseBlocks(
      [
        '### Prazos',
        '',
        '1. Conferir',
        '   - Provas',
        '   - Rol de testemunhas',
        '2. Avisar',
        '',
        '> Fundamento: CPC, art. 219.',
        '',
        '| Atividade | Valor |',
        '|---|---:|',
        '| Contestação | R$ 10 |',
        '',
        '```',
        'texto **cru**',
        '```',
        '---',
        '- [ ] pendente',
        '- [x] feito',
      ].join('\n'),
    );
    expect(blocks.map((block) => block.t)).toEqual(['h', 'ol', 'quote', 'table', 'code', 'hr', 'ul']);
    const [heading, list, , table, code, , checks] = blocks;
    expect(heading).toMatchObject({ level: 3 });
    expect(list).toMatchObject({ start: 1 });
    expect(list.t === 'ol' && list.items[0].map((block) => block.t)).toEqual(['p', 'ul']);
    expect(table).toMatchObject({ align: [null, 'right'] });
    expect(code).toMatchObject({ v: 'texto **cru**' });
    expect(markdownToText('- [ ] pendente\n- [x] feito')).toBe('• ☐ pendente\n• ☑ feito');
    expect(checks.t).toBe('ul');
  });

  test('destaques, links e o que não é marca', () => {
    expect(parseInline('**prazo** !!vencido!! ++pago++ ~~velho~~ *leve*').map((node) => node.t)).toEqual([
      'strong',
      'text',
      'danger',
      'text',
      'success',
      'text',
      'del',
      'text',
      'em',
    ]);
    // Contas e nomes com sinais não viram destaque.
    expect(plainText(parseInline('C++ e 2 * 3 * 4, nome_do_arquivo'))).toBe(
      'C++ e 2 * 3 * 4, nome_do_arquivo',
    );
    expect(parseInline('C++ e 2 * 3 * 4, nome_do_arquivo')).toHaveLength(1);
    expect(parseInline('[Réplica](?activity=a1)')).toMatchObject([{ t: 'link', href: '?activity=a1' }]);
    expect(parseInline('veja https://www.cnj.jus.br/pje.')).toMatchObject([
      { t: 'text' },
      { t: 'link', href: 'https://www.cnj.jus.br/pje' },
      { t: 'text', v: '.' },
    ]);
    expect(parseInline('[lei](https://exemplo.com.br/a_(b))')).toMatchObject([
      { t: 'link', href: 'https://exemplo.com.br/a_(b)' },
    ]);
  });

  test('imagem não é baixada, HTML aparece como texto e destino estranho perde o link', () => {
    expect(plainText(parseInline('![logotipo](https://exemplo.com.br/x.png)'))).toBe('[logotipo]');
    expect(plainText(parseInline('<b>oi</b>'))).toBe('<b>oi</b>');
    expect(parseInline('[clique](javascript:alert(1)) fim')).toEqual([
      { t: 'text', v: 'clique' },
      { t: 'text', v: ' fim' },
    ]);
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('/app/superadmin/captain')).toBeNull();
    expect(safeHref('/app/matters/m1')).toBe('/app/matters/m1');
    expect(safeHref('mailto:marina@exemplo.com.br')).toBe('mailto:marina@exemplo.com.br');
  });

  test('enquanto chega, nada de marca pela metade', () => {
    const cases: [string, string][] = [
      ['Vence em **23/03', 'Vence em **23/03**'],
      ['Vence em **', 'Vence em '],
      ['Situação: !!atra', 'Situação: !!atra!!'],
      ['Veja [Répl', 'Veja Répl'],
      ['Veja [Réplica](?acti', 'Veja Réplica'],
      ['Texto\n\n###', 'Texto\n\n'],
      ['Texto\n-', 'Texto\n'],
      ['Texto\n\n| Atividade | Val', 'Texto\n'],
      ['```\n**cru', '```\n**cru'],
      ['Pronto.', 'Pronto.'],
    ];
    for (const [partial, settled] of cases) expect(settleMarkdown(partial)).toBe(settled);
  });

  test('texto para copiar e HTML da minuta', () => {
    const text = [
      '## Resumo',
      '',
      'O processo [Marina x Horizonte](/app/matters/m1) está **ativo** e ++em dia++.',
      '',
      '| Parte | Papel |',
      '|---|---|',
      '| Marina | Autora |',
      '',
      '```orvya',
      'Prazo: [Réplica](?activity=a1)',
      'Vence: !!hoje!!',
      '```',
    ].join('\n');
    expect(markdownToText(text)).toBe(
      [
        'Resumo',
        'O processo Marina x Horizonte está ativo e em dia.',
        'Parte | Papel\nMarina | Autora',
        'Prazo: Réplica\nVence: hoje',
      ].join('\n\n'),
    );
    expect(
      markdownToHtml('**Cláusula** <1> & [site](https://exemplo.com.br/?a=1&b=2) [caso](/app/matters/m1)'),
    ).toBe(
      '<p><strong>Cláusula</strong> &lt;1&gt; &amp; <a href="https://exemplo.com.br/?a=1&amp;b=2">site</a> caso</p>',
    );
  });
});

describe('registros dentro da resposta', () => {
  const CODE =
    'Audiência: [Audiência de Conciliação](?activity=a1)\nQuando: **Hoje, 17h40**\nLevar os originais\n\n- Prazo: [Réplica](?activity=a2)\nVence: !!hoje!!';

  test('cada parágrafo é um registro, com o tipo, o nome e as linhas', () => {
    expect(parseItems(CODE)).toEqual([
      {
        kind: 'Audiência',
        title: '[Audiência de Conciliação](?activity=a1)',
        rows: [
          { label: 'Quando', value: '**Hoje, 17h40**' },
          { label: null, value: 'Levar os originais' },
        ],
      },
      {
        kind: 'Prazo',
        title: '[Réplica](?activity=a2)',
        rows: [{ label: 'Vence', value: '!!hoje!!' }],
      },
    ]);
    expect(showsKind('Audiência', 'Audiência de Conciliação')).toBe(false);
    expect(showsKind('Prazo', 'Réplica')).toBe(true);
    expect(itemIcon('Audiência')).toBe('gavel');
    expect(itemIcon('Intimação')).toBe('bullhorn');
    expect(itemIcon('Outra coisa')).toBe('file-alt');
  });

  test('enquanto o bloco chega, a marca aberta e o link pela metade não aparecem', () => {
    expect(settleItems('Prazo: [Réplica](?acti')).toBe('Prazo: Réplica');
    expect(settleItems('Prazo: Réplica\nVence: !!ho')).toBe('Prazo: Réplica\nVence: ho');
  });
});

describe('partes da resposta', () => {
  test('consultas seguidas formam um bloco, e cada alteração é um cartão', () => {
    const parts = [
      { type: 'text' as const, text: 'Vou conferir.' },
      tool('buscar_processos', 'Buscando processos', '1 resultado'),
      tool('ver_processo', 'Lendo o processo', null),
      tool('criar_atividade', 'Preparando', 'Aguardando a sua confirmação', approval()),
      { type: 'text' as const, text: '  ' },
    ];
    expect(toSegments(parts).map((segment) => segment.kind)).toEqual(['text', 'tools', 'approval']);
  });

  test('os cartões sem resposta são descartados quando a pessoa segue a conversa', () => {
    const waiting = answer('', {
      parts: [
        tool('criar_atividade', 'Preparando', 'x', approval()),
        tool('criar_atividade', 'Preparando', 'x', approval({ state: 'done', callId: 'chamada-2' })),
      ],
    });
    expect(pendingOf(waiting)).toHaveLength(1);
    // Antes de a resposta ser gravada o cartão não tem como ser respondido.
    expect(
      pendingOf(answer('', { parts: [tool('x', 'x', 'x', approval({ callId: undefined }))] })),
    ).toHaveLength(0);
    const skipped = skipApprovals(waiting);
    expect(skipped.parts.map((part) => part.type === 'tool' && part.approval?.state)).toEqual([
      'skipped',
      'done',
    ]);
    const done = answer('ok');
    expect(skipApprovals(done)).toBe(done);
  });

  test('o que ele faz agora depende da última parte que chegou', () => {
    const live = (parts: Parameters<typeof toSegments>[0]) =>
      activityOf(answer('', { parts, status: 'STREAMING' }), null);
    expect(live([])).toEqual({ kind: 'thinking' });
    expect(live([tool('code_execution', 'x', null)])).toEqual({ kind: 'thinking' });
    expect(live([tool('ver_processo', 'Lendo o processo', null)])).toEqual({ kind: 'none' });
    expect(live([tool('ver_processo', 'Lendo o processo', 'Cadastro')])).toEqual({
      kind: 'working',
      label: 'Analisando os resultados',
    });
    expect(live([{ type: 'text', text: 'Encontrei' }])).toEqual({ kind: 'writing' });
  });

  test('as etapas vão para o passado, somam as repetidas e escondem o que é técnico', () => {
    const steps = toSteps(
      [
        tool('buscar_processos', 'Buscando processos', '1 resultado'),
        tool('ver_processo', 'Lendo o processo', 'Marina x Horizonte'),
        tool('ver_processo', 'Lendo o processo', 'Cadastro, andamentos e atividades'),
        tool('code_execution', 'Executando', null),
        tool('buscar_contatos', 'Buscando contatos', 'Busque com buscar_contatos e mande o id.'),
        tool('baixar_envelope', 'Baixando o documento do ODSign', 'Contrato.pdf'),
        tool('outra_consulta', 'Conferindo com o ODSign', 'Consulta feita'),
        tool('listar_prazos', 'Consultando prazos e audiências', null),
      ],
      true,
    );
    expect(steps.map(({ label, state, note }) => [label, state, note])).toEqual([
      ['Buscou processos', 'done', '1 resultado'],
      ['Leu processos', 'done', '2 leituras'],
      ['Buscou contatos', 'done', null],
      ['Baixou o documento assinado', 'done', 'Contrato.pdf'],
      ['Conferiu as assinaturas', 'done', null],
      ['Consultando prazos e audiências', 'running', null],
    ]);
    expect(steps[1].details).toEqual(['Marina x Horizonte']);
    expect(toSteps([tool('x', 'Lendo a ata', null)], false)[0].state).toBe('unanswered');
  });

  test('as fontes saem do texto e aparecem uma vez cada', () => {
    const text =
      'O STJ entende assim ([Súmula 385](https://scon.stj.jus.br/sumula)).\n\n**Fontes:**\n- [Página do **STJ**](https://www.stj.jus.br/a)\n- [Súmula 385](https://scon.stj.jus.br/sumula)\n';
    expect(splitSources(text).text).toBe(
      'O STJ entende assim ([Súmula 385](https://scon.stj.jus.br/sumula)).',
    );
    const searched = answer(text, {
      parts: [tool('web_search', 'Pesquisando', 'x'), { type: 'text', text }],
    });
    expect(messageSources(searched)).toEqual([
      { title: 'Página do STJ', url: 'https://www.stj.jus.br/a', host: 'stj.jus.br' },
      { title: 'Súmula 385', url: 'https://scon.stj.jus.br/sumula', host: 'scon.stj.jus.br' },
    ]);
    expect(answerText(searched)).not.toContain('Fontes');
    // Sem pesquisa, um link no meio do texto é só um link.
    expect(messageSources(answer('[site](https://exemplo.com.br)'))).toEqual([]);
  });

  test('as continuações combinam com o que a resposta trouxe', () => {
    const read = answer('ok', { parts: [tool('ver_processo', 'Lendo', 'x'), { type: 'text', text: 'ok' }] });
    const court = [{ title: 'x', url: 'https://stj.jus.br/a', host: 'stj.jus.br' }];
    const law = [{ title: 'x', url: 'https://planalto.gov.br/a', host: 'planalto.gov.br' }];
    expect(followUps(read, [])[0]).toBe('Apresente os principais pontos em tópicos');
    expect(followUps(read, court)[0]).toBe('Resuma os entendimentos mais favoráveis');
    expect(followUps(read, law)[0]).toBe('Explique como isso se aplica na prática');
    expect(followUps(answer('ok', { proposals: [NOTICE] }), court)).toEqual([]);
    expect(followUps(answer('ok', { proposals: [OLD_DRAFT] }), [])[0]).toBe(
      'Apresente os principais pontos do documento',
    );
    expect(followUps(answer('ok'), [])).toEqual([]);
  });

  test('os documentos da conversa vêm do mais novo ao mais antigo, sem repetir', () => {
    const { messages } = conversation([
      answer('a', { proposals: [OLD_DRAFT, DEADLINE] }),
      answer('b', { id: 'r2', proposals: [NOTICE] }),
      answer('c', { id: 'r3', proposals: [NOTICE] }),
    ]);
    expect(documentsOf(messages).map((document) => document.title)).toEqual([
      'Notificação extrajudicial',
      'Minuta de acordo',
    ]);
  });

  test('na edição de um registro, só o que mudou é destacado', () => {
    expect(changedPieces('Contato por e-mail', 'Contato por WhatsApp')).toEqual([
      { text: 'Contato por ', changed: false },
      { text: 'WhatsApp', changed: true },
    ]);
    const lines = changedLines('um\ndois\ntrês\nquatro\ncinco', 'um\ndois\ntrês\nquatro novo\ncinco');
    expect(lines.map((line) => line?.map((piece) => piece.text).join('') ?? null)).toEqual([
      null,
      'quatro novo',
      null,
    ]);
    expect(changedLines('—', 'novo')).toEqual([[{ text: 'novo', changed: true }]]);
  });
});

test('cada alteração autorizada atualiza as telas do tipo de registro dela', () => {
  expect(areasOf('criar_atividade')).toEqual(['activities']);
  expect(areasOf('atualizar_processo')).toEqual(['matters']);
  expect(areasOf('excluir_contato')).toEqual(['contacts']);
  expect(areasOf('emitir_cobranca')).toEqual(['billing', 'financial']);
  expect(areasOf('emitir_nota_fiscal')).toEqual(['billing', 'financial']);
  expect(areasOf('enviar_envelope')).toEqual(['odsign']);
  expect(areasOf('outra_coisa')).toEqual([]);
});

describe('caixa de mensagem', () => {
  const at = (text: string) => triggerAt(text, text.length);

  test('@ e / abrem as listas só no começo de uma palavra', () => {
    expect(at('veja @maria da silva')).toMatchObject({ kind: 'mention', query: 'maria da silva', start: 5 });
    expect(at('@')).toMatchObject({ kind: 'mention', query: '' });
    expect(at('/resu')).toMatchObject({ kind: 'skill', query: 'resu', start: 0 });
    expect(at('marina@exemplo.com.br')).toBeNull();
    expect(at('em 12/03')).toBeNull();
    expect(at('https://exemplo')).toBeNull();
    expect(at('@um dois três quatro cinco seis')).toBeNull();
  });

  test('a escolha tira do texto só o que foi digitado para ela', () => {
    const text = 'Avise @mar sobre a audiência';
    const trigger = triggerAt(text, 10)!;
    expect(trigger.query).toBe('mar');
    expect(withoutTrigger(text, trigger)).toBe('Avise sobre a audiência');
    expect(withoutTrigger('/resu', at('/resu')!)).toBe('');
  });

  test('as habilidades são achadas sem acento, no nome ou na descrição', () => {
    expect(matchSkills(SKILLS, 'publicacao').skills).toEqual([]);
    expect(matchSkills(SKILLS, 'publicacoes').skills.map((skill) => skill.id)).toEqual(['publicacoes']);
    expect(matchSkills(SKILLS, 'analise')).toMatchObject({ deep: true });
    expect(matchSkills(SKILLS, '').skills).toHaveLength(SKILLS.length);
  });

  test('só envia com algo escrito, uma habilidade ou um anexo', () => {
    expect(canSend(EMPTY)).toBe(false);
    expect(canSend({ ...EMPTY, content: '  @ ' })).toBe(false);
    expect(canSend({ ...EMPTY, mentions: [MARINA] })).toBe(false);
    expect(canSend({ ...EMPTY, content: 'Oi' })).toBe(true);
    expect(canSend({ ...EMPTY, skill: SKILLS[1] })).toBe(true);
    expect(canSend({ ...EMPTY, files: [file('a.pdf', 'application/pdf')] })).toBe(true);
  });

  test('cita até seis registros, sem repetir, e a pergunta recusada volta com tudo', () => {
    const many = Array.from({ length: 9 }, (_, n) => ({ ...MARINA, id: `c${n}` }));
    expect(many.reduce(addMention, EMPTY).mentions).toHaveLength(6);
    expect(addMention(addMention(EMPTY, MARINA), MARINA).mentions).toHaveLength(1);
    const refused = { ...EMPTY, content: 'Primeira', mentions: [MARINA], skill: SKILLS[0], deep: true };
    expect(putBack(refused, EMPTY)).toBe(refused);
    expect(putBack(refused, { ...EMPTY, content: 'Segunda' })).toMatchObject({
      content: 'Primeira\n\nSegunda',
      mentions: [MARINA],
      skill: SKILLS[0],
      deep: true,
    });
  });

  test('os anexos respeitam o tipo, a quantidade e o tamanho que o servidor aceita', () => {
    const pdf = file('contrato.pdf', 'application/pdf', 600_000);
    expect(checkFiles([], [pdf, file('notas.md', 'application/octet-stream')])).toMatchObject({
      accepted: [{ name: 'contrato.pdf' }, { name: 'notas.md', mime: 'text/markdown' }],
      error: null,
    });
    expect(checkFiles([], [file('peca.docx', 'application/msword')]).error).toBe(
      '«peca.docx»: o Assistente lê imagens (PNG, JPEG, WebP, GIF), PDF e arquivos de texto.',
    );
    const four = Array.from({ length: 4 }, (_, n) => file(`${n}.txt`, 'text/plain', 10));
    expect(checkFiles(four, [file('5.txt', 'text/plain', 10)]).error).toBe(
      'Anexe até 4 arquivos por mensagem.',
    );
    expect(checkFiles([pdf, pdf], [pdf])).toEqual({
      accepted: [],
      error: 'Os anexos são grandes demais. Eles podem somar até 1,4 MB por mensagem.',
    });
    expect(roomFor([pdf])).toBe(MAX_TOTAL - 600_000);
  });

  test('o tipo da imagem enviada é o do conteúdo dela', async () => {
    jest.mocked(readBase64).mockResolvedValueOnce('/9j/4AAQ').mockResolvedValueOnce('JVBERi0x');
    const files = [file('tela.png', 'image/png'), file('contrato.pdf', 'application/pdf')];
    expect(await attachmentsBody(files)).toEqual([
      { name: 'tela.png', type: 'image/jpeg', data: '/9j/4AAQ' },
      { name: 'contrato.pdf', type: 'application/pdf', data: 'JVBERi0x' },
    ]);
    jest.mocked(readBase64).mockRejectedValueOnce(new Error('sumiu'));
    await expect(attachmentsBody([files[0]])).rejects.toThrow('Não foi possível ler os arquivos anexados.');
  });
});

describe('conversa nova e lista', () => {
  const labels = (...args: Parameters<typeof suggestionsFor>) =>
    suggestionsFor(...args).map((suggestion) => suggestion.label);

  test('as sugestões começam pelo registro aberto e não oferecem o que a pessoa não vê', () => {
    expect(labels({ type: 'matter', id: 'm1', label: 'x' }, SKILLS, FULL).slice(0, 4)).toEqual([
      'Resumir este processo',
      'Próximos prazos e audiências',
      'O que mudou recentemente?',
      'Redigir uma petição, notificação ou contrato',
    ]);
    const contact = { type: 'contact' as const, id: 'c9', label: 'x' };
    expect(labels(contact, SKILLS, FULL)).toContain('Cobranças em aberto');
    expect(labels(contact, SKILLS, NO_MONEY)).not.toContain('Cobranças em aberto');
    expect(labels(null, SKILLS, FULL)).toEqual([
      'Minha semana',
      'Triagem de publicações',
      'Resumir processo',
      'Redigir uma petição, notificação ou contrato',
      'Calcular um prazo',
      'Ver o panorama de um cliente',
    ]);
    expect(labels(null, [], FULL)).toEqual([]);
    expect(SKILLS.filter(isInstant).map((skill) => skill.id)).toEqual(['agenda']);
  });

  test('a página de origem usa o endereço do web', () => {
    expect(pageOf({ type: 'matter', id: 'm1', label: 'x' })).toEqual({ path: '/app/matters/m1', full: true });
    expect(pageOf({ type: 'activity', id: 'a1', label: 'x' })?.path).toBe('/app/calendar?activity=a1');
    expect(pageOf(null)).toBeUndefined();
  });

  test('as conversas se agrupam por época, com as fixadas primeiro', () => {
    const today = '2026-12-22';
    const on = (id: string, at: string, pinned = false) => chat({ id, lastMessageAt: at, pinned });
    const groups = groupChats(
      [
        on('fixada', '2026-01-10T12:00:00+00:00', true),
        // 23h30 de ontem em São Paulo, já dia 22 no servidor.
        on('hoje', '2026-12-22T12:00:00+00:00'),
        on('ontem', '2026-12-22T02:30:00+00:00'),
        on('semana', '2026-12-16T12:00:00+00:00'),
        on('mes', '2026-12-01T12:00:00+00:00'),
        on('velha', '2025-08-01T12:00:00+00:00'),
      ],
      today,
    );
    expect(groups.map(({ title, data }) => [title, data[0].id])).toEqual([
      ['Fixadas', 'fixada'],
      ['Hoje', 'hoje'],
      ['Ontem', 'ontem'],
      ['Últimos 7 dias', 'semana'],
      ['Últimos 30 dias', 'mes'],
      ['Mais antigas', 'velha'],
    ]);
    expect(chatWhen(on('x', '2026-12-22T17:32:00+00:00'), today)).toBe('14:32');
    expect(chatWhen(on('x', '2026-12-08T17:32:00+00:00'), today)).toBe('8 de dezembro');
    expect(dayLabel('2025-12-08', today)).toBe('8 de dezembro de 2025');
    expect(elapsed(8)).toBe('8 s');
    expect(elapsed(65)).toBe('1 min 05 s');
  });

  test('os créditos aparecem como acompanhamento, sempre para baixo', () => {
    const credits = { total: 500, used: 439.55, left: 60.45, low: true, blocked: false };
    expect(creditsLeft(credits)).toBe('60,4 de 500 créditos neste mês');
    expect(creditsRunningOut(credits)).toBe(
      'Restam 60,4 dos 500 créditos do Assistente neste mês. Quando acabarem, ele volta a responder no dia 1º.',
    );
  });
});
