import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import type { matterSchema } from '@orvya/shared';
import { MATTER_EDIT_GROUPS, mergeMatterEdit } from './matterEditing';
import type { MatterDetail } from './types';

const source = {
  type: 'LAWSUIT',
  title: 'Título original',
  instance: 'FIRST',
  cnjNumber: '10001236420268260100',
  courtId: 'court',
  courtDivision: '1ª',
  courtBranch: 'Vara Cível',
  courtForum: 'Foro Central',
  actionType: 'Cobrança',
  tribunalUrl: 'https://tribunal.example',
  subject: 'Objeto original',
  notes: 'Notas originais',
  claimValue: '123.00',
  convictionValue: null,
  distributedAt: '2026-10-01T00:00:00Z',
  responsibleId: 'owner',
  visibility: 'TEAM',
  teamId: 'team',
  parties: [{ contactId: 'contact', roleId: 'role', isClient: true, isMainClient: true }],
} as MatterDetail;
const parsed = {
  ...source,
  courtDivision: '1ª / Vara Cível / Foro Central',
  courtBranch: null,
  courtForum: null,
  notes: 'Novas notas',
  responsibleId: 'other',
  teamId: 'other-team',
  title: 'Título indevido',
} as unknown as z.output<typeof matterSchema>;

describe('edição por grupos do processo', () => {
  it('altera observações sem sobrescrever acesso, partes, valores ou juízo legado', () => {
    const result = mergeMatterEdit(source, parsed, MATTER_EDIT_GROUPS.notes.fields, 'Título indevido');
    expect(result).toMatchObject({
      notes: 'Novas notas',
      title: source.title,
      responsibleId: source.responsibleId,
      teamId: source.teamId,
      claimValue: source.claimValue,
      courtDivision: source.courtDivision,
      courtBranch: source.courtBranch,
      courtForum: source.courtForum,
    });
    expect(result.parties).toEqual([
      {
        contactId: 'contact',
        contactName: null,
        roleId: 'role',
        roleName: null,
        isClient: true,
        isMainClient: true,
      },
    ]);
  });
  it('preserva o juízo composto se apenas outro dado processual mudou', () => {
    expect(mergeMatterEdit(source, parsed, MATTER_EDIT_GROUPS.process.fields, source.title)).toMatchObject({
      courtDivision: '1ª',
      courtBranch: 'Vara Cível',
      courtForum: 'Foro Central',
    });
  });
  it('substitui o juízo composto somente se o usuário o editou', () => {
    expect(
      mergeMatterEdit(source, { ...parsed, courtDivision: '2ª Vara' }, ['courtDivision'], source.title),
    ).toMatchObject({ courtDivision: '2ª Vara', courtBranch: null, courtForum: null });
  });
  it('preserva o título fora da edição de partes e atualiza equipe junto com o acesso', () => {
    expect(mergeMatterEdit(source, parsed, MATTER_EDIT_GROUPS.access.fields, 'Outro título')).toMatchObject({
      title: source.title,
      responsibleId: 'other',
      teamId: 'other-team',
    });
    expect(mergeMatterEdit(source, parsed, ['parties'], 'Novo título')).toMatchObject({
      title: 'Novo título',
    });
  });
  it('limpa campos judiciais ao converter o tipo e mantém os demais dados', () => {
    expect(mergeMatterEdit(source, { ...parsed, type: 'CASE' }, ['type'], 'Outro título')).toMatchObject({
      type: 'CASE',
      cnjNumber: null,
      tribunalUrl: null,
      claimValue: null,
      convictionValue: null,
      distributedAt: null,
      responsibleId: 'owner',
      notes: source.notes,
    });
  });
});
