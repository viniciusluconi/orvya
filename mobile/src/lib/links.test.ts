import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Linking } from 'react-native';
import { hrefFor, openAppLink, openExternalLink } from './links';

jest.mock('expo-router', () => ({ router: { navigate: jest.fn(), dismissTo: jest.fn() } }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));

test.each([
  // Avisos: atividades, agenda e comentários.
  ['/app/workspace?activity=abc123', '/atividades/abc123'],
  ['/app/calendar?activity=abc123', '/atividades/abc123'],
  ['/app/matters/m1?activity=abc123', '/atividades/abc123'],
  ['?activity=abc123', '/atividades/abc123'],
  ['/app/calendar?status=OVERDUE&view=list', '/agenda?situacao=atrasadas&visao=lista'],
  [
    '/app/calendar?view=list&date=2026-12-22&from=2026-12-22&to=2026-12-23',
    '/agenda?visao=lista&de=2026-12-22&ate=2026-12-23&dia=2026-12-22',
  ],
  ['/app/calendar?view=month&date=ontem', '/agenda?visao=mes'],
  ['/app/calendar', '/agenda'],
  ['/app', '/agenda'],
  ['/app/workspace', '/agenda'],
  ['/app/workspace/lists/l1', '/filas/l1'],
  // Processos.
  ['/app/matters', '/processos'],
  ['/app/matters/m1', '/processos/m1'],
  ['/app/matters/m1?tab=events&movementId=v9', '/processos/m1?secao=andamentos&andamento=v9'],
  ['/app/matters/m1?tab=documents', '/processos/m1?secao=documentos'],
  ['/app/matters/m1?tab=comments', '/processos/m1?secao=comentarios'],
  ['/app/matters/m1?tab=messages', '/processos/m1?secao=mensagens'],
  ['/app/matters/m1#comentarios', '/processos/m1?secao=comentarios'],
  ['/app/matters/m1?instance=i2', '/processos/m1'],
  ['/app/matters/m1/values', '/processos/m1?secao=financeiro'],
  ['/app/matters/m1/edit', '/processos/m1/editar'],
  ['/app/matters/new', '/processos/novo'],
  ['/app/matters/history', '/processos'],
  // Atendimentos e contatos.
  ['/app/consultations', '/atendimentos'],
  ['/app/consultations/c1', '/atendimentos/c1'],
  ['/app/consultations/c1#comentarios', '/atendimentos/c1?secao=comentarios'],
  ['/app/contacts/p1', '/contatos/p1'],
  ['/app/contacts/p1/data', '/contatos/p1'],
  ['/app/contacts/p1/comments', '/contatos/p1?secao=comentarios'],
  ['/app/contacts/p1/documents', '/contatos/p1?secao=documentos'],
  ['/app/contacts/p1/edit', '/contatos/p1/editar'],
  ['/app/contacts/new', '/contatos/novo'],
  ['/app/contacts/duplicates', '/contatos'],
  // Publicações.
  ['/app/publications', '/publicacoes'],
  ['/app/publications/settings', '/publicacoes/nomes'],
  ['/app/publications/x1?status=RECEIVED', '/publicacoes/x1'],
  [`/app/publications/djen_${'a1'.repeat(32)}`, `/publicacoes/djen_${'a1'.repeat(32)}`],
  // Financeiro e cobranças.
  ['/app/financial', '/financeiro'],
  ['/app/financial/entries', '/financeiro?aba=lancamentos'],
  ['/app/financial/cash-flow', '/financeiro'],
  ['/app/financial/honoraries', '/financeiro?aba=honorarios'],
  ['/app/financial/honoraries/expenses', '/financeiro?aba=despesas'],
  ['/app/billing/expenses', '/financeiro?aba=despesas'],
  ['/app/financial/bills', '/financeiro?aba=faturas'],
  ['/app/financial/bills/f1', '/financeiro/faturas/f1'],
  ['/app/financial/bills?bill=f1', '/financeiro/faturas/f1'],
  ['/app/financial?entry=l1', '/financeiro/lancamentos/l1'],
  ['/app/charges', '/cobrancas'],
  ['/app/financial/charges', '/cobrancas'],
  // Documentos, assinaturas e o resto do menu.
  ['/app/documents', '/documentos'],
  ['/app/documents/d1/edit', '/documentos/d1/editar'],
  ['/app/documents/templates', '/documentos'],
  ['/app/odsign', '/assinaturas'],
  ['/app/odsign?situacao=completed', '/assinaturas?situacao=completed'],
  ['/app/odsign/settings', '/assinaturas'],
  ['/app/odsign/envelopes', '/assinaturas'],
  ['/app/odsign/envelopes/e1', '/assinaturas/e1'],
  ['/app/captain/q1', '/assistente/q1'],
  ['/app/alerts', '/notificacoes'],
  ['/app/reports?tab=bi', '/paineis'],
  ['/app/profile/notifications', '/perfil/notificacoes'],
  ['/app/profile/security', '/perfil'],
  ['/app/config/teams', '/configuracoes'],
  ['/app/admin/office', '/configuracoes'],
  ['/app/support', '/suporte'],
  ['/app/search?q=souza', '/busca?q=souza'],
  ['https://app.orvya.net/app/matters/m1', '/processos/m1'],
])('%s abre %s', (link, href) => {
  expect(hrefFor(link)).toBe(href);
});

test.each([
  [null],
  [''],
  ['?q=1'],
  ['https://exemplo.com/app/matters/m1'],
  ['https://app.orvya.net.exemplo.com/app/matters/m1'],
  ['/application'],
  ['/superadmin/accounts'],
  ['/app/assinaturas/e1'],
  ['/app/odsign/new'],
  ['/app/financial/accounts/a1/charge-provider'],
  ['/app/financial/settings'],
  ['/app/lawsuit-search/results?tab=individual&search=1'],
  ['/app/integrations/calendar'],
  ['/app/plan'],
  ['/app/workflows'],
])('%s não tem tela no app', (link) => {
  expect(hrefFor(link)).toBeNull();
});

test('identificador estranho não vira rota', () => {
  expect(hrefFor('/app/matters/..%2F..%2Fsair')).toBe('/processos');
  expect(hrefFor('/app/workspace?activity=../x')).toBe('/agenda');
  expect(hrefFor('/app/matters/%E0%A4%A')).toBe('/processos');
});

test('abre a tela e diz quando ela não existe no app', () => {
  expect(openAppLink('/app/matters/m1')).toBe(true);
  expect(router.navigate).toHaveBeenCalledWith('/processos/m1');
  expect(openAppLink('/app/plan')).toBe(false);
  expect(router.navigate).toHaveBeenCalledTimes(1);
});

test('a tela de uma aba volta às abas que já existem, em vez de abrir outras por cima', () => {
  expect(openAppLink('/app/calendar?view=week')).toBe(true);
  expect(openAppLink('/app/publications')).toBe(true);
  expect(router.dismissTo).toHaveBeenNthCalledWith(1, '/agenda?visao=semana');
  expect(router.dismissTo).toHaveBeenNthCalledWith(2, '/publicacoes');
  // O detalhe não é uma aba, mesmo começando igual.
  openAppLink('/app/publications/p1');
  expect(router.navigate).toHaveBeenLastCalledWith('/publicacoes/p1');
});

test('endereço de fora só abre em esquemas conhecidos', async () => {
  const system = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await openExternalLink('https://exemplo.com');
  await openExternalLink('mailto:suporte@exemplo.com.br');
  await openExternalLink('javascript:alert(1)');
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://exemplo.com');
  expect(system).toHaveBeenCalledTimes(1);
  expect(system).toHaveBeenCalledWith('mailto:suporte@exemplo.com.br');
});
