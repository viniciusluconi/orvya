import { Stack } from 'expo-router';
import type { ComponentType } from 'react';
import { ActionSheetIOS } from 'react-native';
import { answerAlert, CARLA, HELENA, MEMBERS, member, PAULO, RAFAEL, usage } from '../dados/configuracoes';
import { fireEvent, openScreen, person, Refusal, screen, server, waitFor } from '../telas';
import { InviteScreen, MemberFormScreen } from '@/features/configuracoes/usuarios/MemberFormScreen';
import { MemberScreen } from '@/features/configuracoes/usuarios/MemberScreen';
import { MembersScreen } from '@/features/configuracoes/usuarios/MembersScreen';

const ROUTES = {
  _layout: Stack as ComponentType,
  'configuracoes/usuarios/index': MembersScreen,
  'configuracoes/usuarios/novo': InviteScreen,
  'configuracoes/usuarios/[id]/index': MemberScreen,
  'configuracoes/usuarios/[id]/editar': MemberFormScreen,
};
const LIST = '/configuracoes/usuarios';
const READ_ONLY = person({ tenant: { readOnly: true } });

const open = (url = LIST, answers: Record<string, unknown> = {}, options = {}) =>
  openScreen(
    url,
    ROUTES,
    { 'GET /office/members': MEMBERS, 'GET /office/usage': usage(3, 5), ...answers },
    options,
  );

const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) });
const names = () =>
  MEMBERS.map((one) => one.name).filter((name) =>
    screen.queryByRole('button', { name: new RegExp(`^${name}`) }),
  );
const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }));
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
/** Ação da linha, como o VoiceOver a chama. */
const act = (name: string, actionName: string) =>
  fireEvent(row(name), 'accessibilityAction', { nativeEvent: { actionName } });
const actionsOf = (name: string) =>
  (row(name).props.accessibilityActions ?? []).map((action: { label: string }) => action.label);

afterEach(() => jest.restoreAllMocks());

describe('lista', () => {
  test('mostra perfil, acessos, situação e validade do convite, e as vagas em uso', async () => {
    await open();
    expect(
      await screen.findByRole('button', {
        name: 'Carla Mendes (você), carla@exemplo.com.br, Coordenador, Admin · Financeiro · Honorários, Ativo',
      }),
    ).toBeTruthy();
    // O financeiro inclui os honorários.
    expect(row('Rafael').props.accessibilityLabel).toBe(
      'Rafael Prado, rafael@exemplo.com.br, Advogado com autonomia, Financeiro · Honorários, Ativo',
    );
    expect(row('Helena').props.accessibilityLabel).toBe(
      'Helena Duarte, helena@exemplo.com.br, Colaborador, Convite enviado, Válido até 10/01/2099',
    );
    expect(row('Lia').props.accessibilityLabel).toMatch(/Inativo, Convite cancelado$/);
    expect(row('Paulo').props.accessibilityLabel).toMatch(/Inativo$/);
    expect(screen.getByText('3 de 5 usuários')).toBeTruthy();
    expect(server.missing).toEqual([]);
  });

  test('convite vencido', async () => {
    await open(LIST, {
      'GET /office/members': [{ ...HELENA, inviteExpiresAt: '2020-01-01T12:00:00.000Z' }],
    });
    expect(await screen.findByText('Convite expirado')).toBeTruthy();
  });

  test('pesquisa por nome ou email, sem acento, e filtra os ativos', async () => {
    await open(LIST, { 'GET /office/members': [...MEMBERS, member({ id: 'm-ines', name: 'Inês Abreu' })] });
    await screen.findByText('Rafael Prado');
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Apenas ativos' }));
    expect(names()).toEqual(['Carla Mendes', 'Rafael Prado']);
    await fireEvent.changeText(screen.getByLabelText('Buscar usuário'), 'ines');
    expect(await screen.findByText('Inês Abreu')).toBeTruthy();
    await waitFor(() => expect(names()).toEqual([]));
    await fireEvent.changeText(screen.getByLabelText('Buscar usuário'), 'helena@');
    expect(await screen.findByText('Nenhum usuário encontrado')).toBeTruthy();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Apenas ativos' }));
    expect(names()).toEqual(['Helena Duarte']);
  });

  test('oferece em cada linha só o que a situação permite', async () => {
    await open();
    await screen.findByText('Rafael Prado');
    expect(actionsOf('Carla')).toEqual([]);
    expect(actionsOf('Rafael')).toEqual(['Desativar', 'Excluir usuário']);
    expect(actionsOf('Helena')).toEqual(['Reenviar convite', 'Cancelar convite', 'Excluir usuário']);
    expect(actionsOf('Paulo')).toEqual(['Reativar', 'Excluir usuário']);
    // Convite cancelado só volta com outro convite: o servidor recusa a reativação sem aceite.
    expect(actionsOf('Lia')).toEqual(['Reenviar convite', 'Excluir usuário']);
  });

  test('o toque longo abre as mesmas ações', async () => {
    const menu = jest
      .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
      .mockImplementation((options, choose) => choose(options.options.indexOf('Reativar')));
    await open(LIST, { 'PATCH /office/members/m-paulo': { ...PAULO, status: 'ACTIVE' } });
    await screen.findByText('Paulo Reis');
    await fireEvent(row('Paulo'), 'longPress');
    expect(menu.mock.calls[0][0]).toMatchObject({
      title: 'Paulo Reis',
      options: ['Reativar', 'Excluir usuário', 'Cancelar'],
    });
    expect(await screen.findByText('Acesso reativado.')).toBeTruthy();
    expect(server.sent('PATCH /office/members/m-paulo')[0].body).toEqual({ status: 'ACTIVE' });
  });

  test('sem vaga, explica como liberar uma, sem falar de plano nem oferecer compra', async () => {
    await open(LIST, { 'GET /office/usage': usage(5, 5) });
    expect(
      await screen.findByText(
        'O escritório está com todas as vagas de usuário ocupadas. Desative um usuário para liberar uma vaga.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Adicionar usuário' })).toBeNull();
    expect(screen.queryByText(/plano|upgrade/i)).toBeNull();
  });

  test('acima do limite, diz quantos precisam sair', async () => {
    await open(LIST, { 'GET /office/usage': usage(5, 3) });
    expect(await screen.findByText(/Desative 3 usuários para liberar uma vaga\.$/)).toBeTruthy();
    expect(screen.getByText('5 de 3 usuários')).toBeTruthy();
  });

  test('sem as vagas, a lista continua e o convite espera', async () => {
    await open(LIST, { 'GET /office/usage': new Refusal(422, 'ERRO', 'Não deu.') });
    expect(await screen.findByText('Não foi possível consultar as vagas')).toBeTruthy();
    expect(await screen.findByText('Rafael Prado')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Adicionar usuário' })).toBeNull();
    server.on({ 'GET /office/usage': usage(1, 1) });
    await press('Tentar novamente');
    expect(await screen.findByText('1 de 1 usuário')).toBeTruthy();
  });

  test('falha ao carregar mostra o erro com "Tentar novamente"', async () => {
    await open(LIST, { 'GET /office/members': new Refusal(422, 'ERRO', 'Tente em instantes.') });
    expect(await screen.findByText('Não foi possível carregar os dados.')).toBeTruthy();
    expect(screen.getByText('Tente em instantes.')).toBeTruthy();
    server.on({ 'GET /office/members': MEMBERS });
    await press('Tentar novamente');
    expect(await screen.findByText('Rafael Prado')).toBeTruthy();
  });

  test('escritório só para consulta: vê a lista, sem nenhuma ação', async () => {
    await open(LIST, { 'GET /office/usage': usage(5, 5) }, { me: READ_ONLY });
    expect(await screen.findByText('Rafael Prado')).toBeTruthy();
    expect(actionsOf('Rafael')).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Adicionar usuário' })).toBeNull();
    expect(screen.queryByText(/vagas de usuário ocupadas/)).toBeNull();
    await fireEvent.press(row('Rafael'));
    expect(await screen.findByText('Perfil de acesso')).toBeTruthy();
    for (const absent of ['Editar', 'Desativar', 'Excluir usuário'])
      expect(screen.queryByText(absent)).toBeNull();
  });
});

describe('ações', () => {
  test('desativar pergunta com o texto do web e encerra o acesso', async () => {
    const alert = answerAlert('Desativar');
    await open(LIST, { 'PATCH /office/members/m-rafael': { ...RAFAEL, status: 'INACTIVE' } });
    await screen.findByText('Rafael Prado');
    await act('Rafael', 'Desativar');
    expect(alert.mock.calls[0].slice(0, 2)).toEqual([
      'Desativar usuário',
      'Rafael Prado perderá o acesso ao escritório imediatamente e suas sessões serão encerradas. Os registros dele serão mantidos.',
    ]);
    expect(
      await screen.findByText('Acesso desativado. As sessões do usuário foram encerradas.'),
    ).toBeTruthy();
    expect(server.sent('PATCH /office/members/m-rafael')[0].body).toEqual({ status: 'INACTIVE' });
    // A lista e as vagas são conferidas de novo.
    await waitFor(() => expect(server.sent('GET /office/members')).toHaveLength(2));
    expect(server.sent('GET /office/usage')).toHaveLength(2);
  });

  test('desistir da pergunta não muda nada', async () => {
    answerAlert('Cancelar');
    await open();
    await screen.findByText('Rafael Prado');
    await act('Rafael', 'Desativar');
    await act('Rafael', 'Excluir usuário');
    expect(server.requests.filter(({ method }) => method !== 'GET')).toEqual([]);
  });

  test('cancelar o convite de quem ainda não aceitou', async () => {
    const alert = answerAlert('Cancelar convite');
    await open('/configuracoes/usuarios/m-helena', {
      'PATCH /office/members/m-helena': { ...HELENA, status: 'INACTIVE', inviteCancelled: true },
    });
    await press('Cancelar convite');
    expect(alert.mock.calls[0][1]).toBe(
      'O convite enviado para helena@exemplo.com.br deixará de valer. Para liberar o acesso depois, reenvie o convite.',
    );
    expect(await screen.findByText('Convite cancelado.')).toBeTruthy();
    expect(server.sent('PATCH /office/members/m-helena')[0].body).toEqual({ status: 'INACTIVE' });
  });

  test('reenviar o convite, uma vez só com dois toques', async () => {
    await open('/configuracoes/usuarios/m-helena', {
      'POST /office/members/m-helena/resend-invite': () =>
        new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 60)),
    });
    await press('Reenviar convite');
    await press('Reenviar convite');
    expect(await screen.findByText('Convite reenviado.')).toBeTruthy();
    expect(server.sent('POST /office/members/m-helena/resend-invite')).toHaveLength(1);
  });

  test.each([
    ['reativar', '/configuracoes/usuarios/m-paulo', 'Reativar', 'PATCH /office/members/m-paulo'],
    [
      'reenviar',
      '/configuracoes/usuarios/m-lia',
      'Reenviar convite',
      'POST /office/members/m-lia/resend-invite',
    ],
  ])('%s sem vaga: a recusa não fala de plano', async (_name, url, label, route) => {
    await open(url, {
      [route]: new Refusal(402, 'PLAN_LIMIT_REACHED', 'Faça o upgrade do seu plano.', {
        limit: 'maxUsers',
        used: 5,
        max: 5,
      }),
    });
    await press(label);
    expect(
      await screen.findByText(
        'O escritório está com todas as vagas de usuário ocupadas. Desative um usuário para liberar uma vaga.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/plano/i)).toBeNull();
  });

  test('excluir volta para a lista', async () => {
    const alert = answerAlert('Excluir usuário');
    await open();
    await fireEvent.press(await screen.findByText('Rafael Prado'));
    server.on({
      'DELETE /office/members/m-rafael': { removed: true, userId: 'u-rafael', reassignedTo: 'u-carla' },
      'GET /office/members': MEMBERS.filter((one) => one !== RAFAEL),
    });
    await press('Excluir usuário');
    expect(alert.mock.calls[0].slice(0, 2)).toEqual([
      'Excluir usuário do escritório',
      'Excluir o vínculo de Rafael Prado agora? O acesso será encerrado imediatamente. Os registros serão mantidos e as responsabilidades serão transferidas para um administrador. O acesso a outros escritórios será preservado.',
    ]);
    expect(await screen.findByText('Usuário excluído do escritório.')).toBeTruthy();
    await waitFor(() => expect(screen).toHavePathname(LIST));
    await waitFor(() => expect(screen.queryByText('Rafael Prado')).toBeNull());
  });

  test('a recusa do servidor vira aviso, e a pessoa continua onde está', async () => {
    answerAlert('Excluir usuário');
    await open('/configuracoes/usuarios/m-rafael', {
      'DELETE /office/members/m-rafael': new Refusal(
        422,
        'LAST_COORDINATOR',
        'O escritório precisa de pelo menos um coordenador ativo. Defina outro coordenador antes de continuar.',
      ),
    });
    await press('Excluir usuário');
    expect(await screen.findByText(/pelo menos um coordenador ativo/)).toBeTruthy();
    expect(screen).toHavePathname('/configuracoes/usuarios/m-rafael');
  });
});

describe('usuário', () => {
  test('mostra o perfil, os acessos e o que o perfil permite', async () => {
    await open('/configuracoes/usuarios/m-rafael');
    expect(await screen.findByText('Perfil de acesso')).toBeTruthy();
    expect(screen.getAllByText('Advogado com autonomia')).toHaveLength(2);
    expect(screen.getByText('Acesso ao módulo financeiro')).toBeTruthy();
    expect(screen.getByText('Acesso aos honorários')).toBeTruthy();
    expect(screen.queryByText('Administrador do escritório')).toBeNull();
    expect(screen.getByText('Avançado')).toBeTruthy();
    expect(screen.getByText('Adicionar prazos e audiências e editar os criados por ele')).toBeTruthy();
    expect(server.missing).toEqual([]);
  });

  test('na própria pessoa, só "Editar": o acesso dela quem encerra é outro administrador', async () => {
    await open('/configuracoes/usuarios/m-carla');
    expect(await screen.findByRole('button', { name: 'Editar' })).toBeTruthy();
    expect(screen.queryByText('Desativar')).toBeNull();
    expect(screen.queryByText('Excluir usuário')).toBeNull();
  });

  test('quem já saiu da lista', async () => {
    await open('/configuracoes/usuarios/m-ninguem');
    expect(await screen.findByText('Registro não encontrado')).toBeTruthy();
    expect(screen.queryByText('Editar')).toBeNull();
  });
});

describe('convite e edição', () => {
  test('convida com o perfil e os acessos escolhidos', async () => {
    await open(LIST, { 'POST /office/members': HELENA });
    await press('Adicionar usuário');
    expect(await screen.findByText('O convite chega por e-mail e vale por 7 dias.')).toBeTruthy();
    // Colaborador, o perfil inicial, não pode administrar.
    expect(screen.queryByRole('checkbox', { name: 'Administrador do escritório' })).toBeNull();
    await type('Nome', ' Helena Duarte ');
    await type('Email', 'Helena@Exemplo.com.br');
    await fireEvent.press(screen.getByRole('radio', { name: 'Coordenador' }));
    expect(screen.getByText('Total')).toBeTruthy();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Administrador do escritório' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: /^Acesso aos honorários/ }));
    await press('Enviar convite');
    expect(await screen.findByText('Convite enviado para Helena@Exemplo.com.br.')).toBeTruthy();
    expect(server.sent('POST /office/members')[0].body).toEqual({
      name: 'Helena Duarte',
      email: 'helena@exemplo.com.br',
      profile: 'COORDINATOR',
      isAdmin: true,
      canAccessFinancial: false,
      canAccessHonoraries: true,
    });
    await waitFor(() => expect(screen).toHavePathname(LIST));
    expect(server.missing).toEqual([]);
  });

  test('voltar a Colaborador tira a administração do envio', async () => {
    await open('/configuracoes/usuarios/novo', { 'POST /office/members': HELENA });
    await screen.findByLabelText('Nome');
    await type('Nome', 'Helena Duarte');
    await type('Email', 'helena@exemplo.com.br');
    await fireEvent.press(screen.getByRole('radio', { name: 'Coordenador' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Administrador do escritório' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Colaborador' }));
    await press('Enviar convite');
    await waitFor(() => expect(server.sent('POST /office/members')).toHaveLength(1));
    expect(server.sent('POST /office/members')[0].body).toMatchObject({
      profile: 'COLLABORATOR',
      isAdmin: false,
    });
  });

  test('confere o nome e o email, e mostra no campo a recusa do servidor', async () => {
    await open('/configuracoes/usuarios/novo', {
      'POST /office/members': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'email', message: 'Este e-mail já possui acesso ao escritório.' }],
      }),
    });
    await press('Enviar convite');
    expect(await screen.findByText('Informe o nome.')).toBeTruthy();
    expect(screen.getByText('E-mail inválido.')).toBeTruthy();
    expect(server.sent('POST /office/members')).toEqual([]);
    await type('Nome', 'Helena Duarte');
    await type('Email', 'helena@exemplo.com.br');
    await press('Enviar convite');
    expect(await screen.findByText('Este e-mail já possui acesso ao escritório.')).toBeTruthy();
    expect(screen).toHavePathname('/configuracoes/usuarios/novo');
  });

  test('a última vaga foi ocupada enquanto a pessoa preenchia', async () => {
    await open('/configuracoes/usuarios/novo', {
      'POST /office/members': new Refusal(402, 'PLAN_LIMIT_REACHED', 'Faça o upgrade do seu plano.'),
    });
    await screen.findByLabelText('Nome');
    await type('Nome', 'Helena Duarte');
    await type('Email', 'helena@exemplo.com.br');
    await press('Enviar convite');
    expect(await screen.findByText(/^O escritório está com todas as vagas/)).toBeTruthy();
    expect(screen.queryByText(/plano/i)).toBeNull();
  });

  test('edita o perfil e os acessos; o nome e o email são da própria pessoa', async () => {
    await open('/configuracoes/usuarios/m-rafael', { 'PATCH /office/members/m-rafael': RAFAEL });
    await press('Editar');
    expect(await screen.findByText('O próprio usuário altera o nome no perfil.')).toBeTruthy();
    expect(screen.queryByLabelText('Nome')).toBeNull();
    expect(screen.getByRole('radio', { name: 'Advogado com autonomia' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Acesso ao módulo financeiro' })).toBeChecked();
    await fireEvent.press(screen.getByRole('radio', { name: 'Advogado supervisionado' }));
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Acesso ao módulo financeiro' }));
    await press('Salvar');
    expect(await screen.findByText('Usuário atualizado.')).toBeTruthy();
    expect(server.sent('PATCH /office/members/m-rafael')[0].body).toEqual({
      profile: 'SUPERVISED_LAWYER',
      canAccessFinancial: false,
    });
    await waitFor(() => expect(screen).toHavePathname('/configuracoes/usuarios/m-rafael'));
  });

  test('o acesso que outro administrador acabou de retirar não volta ao salvar', async () => {
    await open('/configuracoes/usuarios/m-rafael', { 'PATCH /office/members/m-rafael': RAFAEL });
    expect(await screen.findByText('Acesso ao módulo financeiro')).toBeTruthy();
    server.on({ 'GET /office/members': [CARLA, { ...RAFAEL, canAccessFinancial: false }] });
    await press('Editar');
    const financial = await screen.findByRole('checkbox', { name: 'Acesso ao módulo financeiro' });
    expect(financial).not.toBeChecked();
    // Outra mudança, já com o formulário aberto, também fica como está: só vai o que esta pessoa mudou.
    await fireEvent.press(screen.getByRole('radio', { name: 'Advogado supervisionado' }));
    await press('Salvar');
    expect(await screen.findByText('Usuário atualizado.')).toBeTruthy();
    expect(server.sent('PATCH /office/members/m-rafael')[0].body).toEqual({ profile: 'SUPERVISED_LAWYER' });
  });

  test('salvar sem mudar nada fecha sem enviar', async () => {
    await open('/configuracoes/usuarios/m-rafael');
    await press('Editar');
    await screen.findByText('O próprio usuário altera o nome no perfil.');
    await press('Salvar');
    await waitFor(() => expect(screen).toHavePathname('/configuracoes/usuarios/m-rafael'));
    expect(server.requests.filter(({ method }) => method !== 'GET')).toEqual([]);
  });

  test('deixar de administrar pergunta antes; confirmado, estas telas fecham na hora', async () => {
    const alert = answerAlert('Cancelar');
    await open('/configuracoes/usuarios/m-carla', { 'PATCH /office/members/m-carla': CARLA });
    await press('Editar');
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Administrador do escritório' }));
    server.on({ 'GET /auth/me': person({ membership: { isAdmin: false } }) });
    await press('Salvar');
    expect(alert.mock.calls[0].slice(0, 2)).toEqual([
      'Deixar de ser administrador?',
      'Você perderá o acesso às configurações do escritório. Só outro administrador poderá devolver esse acesso.',
    ]);
    expect(server.sent('PATCH /office/members/m-carla')).toEqual([]);
    alert.mockRestore();
    answerAlert('Deixar de ser administrador');
    await press('Salvar');
    expect(await screen.findByText('Acesso restrito')).toBeTruthy();
    expect(server.sent('PATCH /office/members/m-carla')[0].body).toEqual({ isAdmin: false });
  });

  test('a recusa sobre a administração aparece junto da opção', async () => {
    await open('/configuracoes/usuarios/m-rafael/editar', {
      'PATCH /office/members/m-rafael': new Refusal(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
        fieldErrors: [{ path: 'isAdmin', message: 'O perfil Colaborador não pode ser administrador.' }],
      }),
    });
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Administrador do escritório' }));
    await press('Salvar');
    expect(await screen.findByText('O perfil Colaborador não pode ser administrador.')).toBeTruthy();
  });
});
