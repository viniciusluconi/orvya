import type { MatterLookupResult } from '@orvya/shared';
import { CNJ, CNJ_MASKED, matterDetail, party } from '../../../../test/dados/processos';
import { ApiError } from '@/lib/errors';
import type { MatterDetail } from '../types';
import {
  checkMatter,
  checkNewMatter,
  cnjOrEmpty,
  courtDataPatch,
  editBody,
  fieldErrorsOf,
  hasCompleteParties,
  newMatterValues,
  valuesOf,
  withFormFields,
  type MatterValues,
} from './matterForm';
import { clientParty, partiesOf } from './parties';

const ME = { id: 'u-carla', name: 'Carla Mendes' };

/** Registro antigo: o juízo em dois campos e uma parte sem polo. */
const matter = (changes: Partial<MatterDetail> = {}) =>
  matterDetail({
    title: 'Marina Prates x Banco Lagoa Clara',
    courtDivision: null,
    courtBranch: '2ª Vara Cível',
    courtForum: 'Foro Central',
    subject: 'Cobrança indevida',
    claimValue: '15800',
    parties: [
      party({ id: 'p1' }),
      party({
        id: 'p2',
        contactId: 'c2',
        contactName: 'Banco Lagoa Clara',
        roleId: 'r-interessado',
        roleName: 'Interessado',
        pole: null,
        isClient: false,
        isMainClient: false,
      }),
    ],
    ...changes,
  });

const filled = (changes: Partial<MatterValues> = {}) =>
  newMatterValues(ME, {
    parties: [
      { ...clientParty({ id: 'c1', name: 'Marina Prates' }, true), role: { id: 'r1', name: 'Autor' } },
    ],
    ...changes,
  });

describe('cadastro', () => {
  test('em branco, falta o cliente; o responsável já é a própria pessoa', () => {
    const { body, errors } = checkNewMatter(newMatterValues(ME));
    expect(body).toBeNull();
    expect(errors).toEqual({ parties: 'Informe ao menos um cliente' });
  });

  test('o corpo leva o número sem máscara, o título das partes e o contato novo pelo nome', () => {
    const { body } = checkNewMatter(
      filled({
        cnjNumber: CNJ_MASKED,
        parties: [
          ...filled().parties,
          {
            key: 'n1',
            contact: { id: null, name: 'Banco Lagoa Clara' },
            role: { id: null, name: 'Réu' },
            pole: 'PASSIVE',
            isClient: false,
            isMainClient: false,
          },
        ],
      }),
      'a1',
    );
    expect(body).toMatchObject({
      type: 'LAWSUIT',
      title: 'Marina Prates x Banco Lagoa Clara',
      cnjNumber: CNJ,
      responsibleId: 'u-carla',
      responsibleTeamId: null,
      fromConsultationId: 'a1',
    });
    expect(body?.parties[1]).toMatchObject({
      contactId: null,
      contactName: 'Banco Lagoa Clara',
      roleId: null,
      roleName: 'Réu',
      pole: 'PASSIVE',
    });
  });

  test('cada erro vai para o campo da tela, e o da parte, para a linha dela', () => {
    const { errors } = checkNewMatter(
      filled({
        cnjNumber: '1000123-00.2026.8.26.0100',
        tribunalUrl: 'tribunal.exemplo',
        responsible: null,
        visibility: 'TEAM',
        parties: [clientParty({ id: 'c1', name: 'Marina Prates' }, true)],
      }),
    );
    expect(errors).toEqual({
      cnjNumber: 'Número CNJ inválido',
      tribunalUrl: 'Link inválido',
      responsible: 'Selecione o responsável',
      team: 'Selecione a equipe',
      'parties.c1.role': 'Informe a qualificação',
    });
  });

  test('extrajudicial não envia nem confere o que é do tribunal', () => {
    const { body, errors } = checkNewMatter(
      filled({ type: 'CASE', cnjNumber: '123', tribunalUrl: 'x', claimValue: '10.00', instance: 'SECOND' }),
    );
    expect(errors).toEqual({});
    expect(body).toMatchObject({
      type: 'CASE',
      instance: null,
      cnjNumber: null,
      tribunalUrl: null,
      claimValue: null,
    });
  });

  test('uma equipe responsável vai no campo dela', () => {
    const { body } = checkNewMatter(filled({ responsible: { id: 'e1', label: 'Cível', kind: 'TEAM' } }));
    expect(body).toMatchObject({ responsibleId: null, responsibleTeamId: 'e1' });
  });

  test('número de outra tela só entra quando é válido', () => {
    expect(cnjOrEmpty(CNJ)).toBe(CNJ_MASKED);
    expect(cnjOrEmpty('123')).toBe('');
    expect(cnjOrEmpty(null)).toBe('');
  });
});

describe('edição por grupo', () => {
  test('sem mexer em nada, o corpo repete o processo gravado, com o juízo nos campos de origem', () => {
    const saved = matter();
    const body = editBody(saved, valuesOf(saved), ['process']);
    expect(body).toMatchObject({
      title: 'Marina Prates x Banco Lagoa Clara',
      courtDivision: null,
      courtBranch: '2ª Vara Cível',
      courtForum: 'Foro Central',
      claimValue: '15800',
      distributedAt: '2026-02-25',
    });
    // O polo que a tela deduz para mostrar não é gravado por outro grupo.
    expect(body.parties[1]).toMatchObject({ contactId: 'c2', pole: null });
  });

  test('só os campos do grupo mudam', () => {
    const saved = matter();
    const values = { ...valuesOf(saved), claimValue: '20000.00', subject: 'Outro assunto' };
    const body = editBody(saved, values, ['values']);
    expect(body).toMatchObject({ claimValue: '20000.00', subject: 'Cobrança indevida' });
  });

  test('mudar o juízo junta os três campos num só', () => {
    const saved = matter();
    const body = editBody(saved, { ...valuesOf(saved), courtDivision: '5ª Vara Cível' }, ['process']);
    expect(body).toMatchObject({ courtDivision: '5ª Vara Cível', courtBranch: null, courtForum: null });
  });

  test('virar extrajudicial tira também os valores da causa', () => {
    const saved = matter({ convictionValue: '900' });
    const { body } = checkMatter(editBody(saved, { ...valuesOf(saved), type: 'CASE' }, ['process']), []);
    expect(body).toMatchObject({
      type: 'CASE',
      cnjNumber: null,
      courtId: null,
      distributedAt: null,
      claimValue: null,
      convictionValue: null,
    });
  });

  test('editar as partes grava o polo mostrado na tela e o título novo', () => {
    const saved = matter();
    const body = editBody(saved, valuesOf(saved), ['parties']);
    expect(body.parties[1]).toMatchObject({ pole: 'PASSIVE' });
    expect(body.title).toBe('Marina Prates x Banco Lagoa Clara');
  });

  test('processo importado sem cliente ou sem qualificação não salva nenhum outro grupo', () => {
    expect(hasCompleteParties(matter())).toBe(true);
    expect(hasCompleteParties(matter({ parties: [] }))).toBe(false);
    expect(hasCompleteParties(matter({ parties: [party({ isClient: false })] }))).toBe(false);
    expect(hasCompleteParties(matter({ parties: [party({ roleId: null, roleName: null })] }))).toBe(false);
  });
});

describe('recusa do servidor', () => {
  const parties = partiesOf(matter().parties);

  test('os caminhos com colchetes apontam para a linha certa', () => {
    expect(
      fieldErrorsOf(
        [
          { path: 'parties[1].contactId', message: 'Contato não encontrado' },
          { path: 'parties[0].roleId', message: 'Qualificação inválida' },
          { path: 'courtId', message: 'Tribunal inválido' },
          { path: 'responsibleId', message: 'Responsável inválido' },
        ],
        parties,
      ),
    ).toEqual({
      'parties.p2.contact': 'Contato não encontrado',
      'parties.p1.role': 'Qualificação inválida',
      court: 'Tribunal inválido',
      responsible: 'Responsável inválido',
    });
  });

  test('o erro continua com o código, e o que não é de campo segue como veio', () => {
    const refused = new ApiError(422, 'VALIDATION_ERROR', 'Revise os campos indicados', {
      fieldErrors: [{ path: 'teamId', message: 'Equipe inválida' }],
    });
    const translated = withFormFields(refused, parties) as ApiError;
    expect(translated.code).toBe('VALIDATION_ERROR');
    expect(translated.fieldErrors).toEqual({ team: 'Equipe inválida' });
    const other = new ApiError(403, 'FORBIDDEN', 'Você não tem permissão para esta ação.');
    expect(withFormFields(other, parties)).toBe(other);
  });
});

describe('dados do tribunal', () => {
  const found: MatterLookupResult = {
    cnjNumber: CNJ,
    court: { id: 't1', code: 'TJSP', name: 'Tribunal de Justiça - SP' },
    instance: 'SECOND',
    courtDivision: '3ª Câmara',
    actionType: 'Apelação Cível',
    subject: 'Contratos bancários',
    claimValue: '9000.00',
    distributedAt: '2026-08-01',
    parties: [
      {
        contactId: null,
        contactName: 'marina prates',
        roleId: 'r1',
        roleName: 'Apelante',
        pole: 'ACTIVE',
        isClient: false,
      },
      {
        contactId: null,
        contactName: 'Banco Lagoa Clara',
        roleId: null,
        roleName: 'Apelado',
        pole: 'PASSIVE',
        isClient: false,
      },
    ],
  };
  const before = newMatterValues(ME, { cnjNumber: CNJ_MASKED });

  test('preenche tudo o que a pessoa não mexeu durante a busca', () => {
    const patch = courtDataPatch(before, before, found);
    expect(patch).toMatchObject({
      instance: 'SECOND',
      courtDivision: '3ª Câmara',
      actionType: 'Apelação Cível',
      subject: 'Contratos bancários',
      claimValue: '9000.00',
      distributedAt: '2026-08-01',
      court: { id: 't1', label: 'TJSP' },
    });
    expect(patch.parties).toHaveLength(2);
  });

  test('não passa por cima do que ela preencheu enquanto esperava, nem do assunto escrito antes', () => {
    const during = {
      ...before,
      claimValue: '1.00',
      parties: [clientParty({ id: 'c9', name: 'Outra' }, true)],
    };
    const patch = courtDataPatch(before, during, found);
    expect(patch).not.toHaveProperty('claimValue');
    expect(patch).not.toHaveProperty('parties');
    const typed = { ...before, subject: 'Minha anotação' };
    expect(courtDataPatch(typed, typed, found)).not.toHaveProperty('subject');
  });

  test('quem já estava na tela não se repete e só ganha a qualificação que faltava', () => {
    const typed = { ...before, parties: [clientParty({ id: 'c1', name: 'Marina Prates' }, true)] };
    const { parties } = courtDataPatch(typed, typed, found);
    expect(parties).toHaveLength(2);
    expect(parties?.[0]).toMatchObject({
      contact: { id: 'c1' },
      role: { id: 'r1', name: 'Apelante' },
      isClient: true,
      isMainClient: true,
    });
    expect(parties?.[1]).toMatchObject({ contact: { id: null, name: 'Banco Lagoa Clara' }, pole: 'PASSIVE' });
  });
});
