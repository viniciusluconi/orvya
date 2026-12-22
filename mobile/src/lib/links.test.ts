import { hrefFor } from './links';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));

test.each([
  ['/app/workspace?activity=abc123', '/atividades/abc123'],
  ['/app/calendar?activity=abc123', '/atividades/abc123'],
  ['/app/calendar?status=OVERDUE&view=list', '/agenda?situacao=atrasadas'],
  ['/app/calendar', '/agenda'],
  ['/app/workspace', '/inicio'],
  ['/app/matters/m1?tab=events&movementId=v9', '/processos/m1?secao=andamentos&andamento=v9'],
  ['/app/matters/m1?tab=documents', '/processos/m1?secao=documentos'],
  ['/app/matters/m1#comentarios', '/processos/m1?secao=comentarios'],
  ['/app/consultations/c1#comentarios', '/atendimentos/c1?secao=comentarios'],
  ['/app/contacts/p1', '/contatos/p1'],
  ['/app/contacts/p1/documents', '/contatos/p1?secao=documentos'],
  ['/app/publications', '/publicacoes'],
  ['/app/publications/x1?status=RECEIVED', '/publicacoes/x1'],
  ['/app/financial/bills/f1', '/financeiro/faturas/f1'],
  ['/app/financial/bills?bill=f1', '/financeiro/faturas/f1'],
  ['/app/financial?entry=l1', '/financeiro/lancamentos/l1'],
  ['/app/odsign/envelopes/e1', '/assinaturas/e1'],
  ['/app/alerts', '/notificacoes'],
])('%s abre %s', (link, href) => {
  expect(hrefFor(link)).toBe(href);
});

test.each([
  [null],
  [''],
  ['https://exemplo.com/app/matters/m1'],
  ['/superadmin/accounts'],
  ['/app/odsign/settings'],
  ['/app/financial/accounts/a1/charge-provider'],
  ['/app/lawsuit-search/results?search=1'],
])('%s não tem tela no app', (link) => {
  expect(hrefFor(link)).toBeNull();
});

test('identificador estranho não vira rota', () => {
  expect(hrefFor('/app/matters/..%2F..%2Fsair')).toBe('/processos');
  expect(hrefFor('/app/workspace?activity=../x')).toBe('/inicio');
});
