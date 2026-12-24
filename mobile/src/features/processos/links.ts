import { router, type Href } from 'expo-router';
import type { MenuAction } from '@/components/Menu';
import { openForm, type RecordContext } from '@/features/comum/context';
import type { MatterEditGroup } from './formularios/matterForm';
import { mainClientOf } from './rules';
import type { MatterDetail } from './types';

export const openMatter = (id: string) => router.push(`/processos/${id}` as Href);
export const openActivity = (id: string) => router.push(`/atividades/${id}` as Href);
export const openContact = (id: string) => router.push(`/contatos/${id}` as Href);
export const openConsultation = (id: string) => router.push(`/atendimentos/${id}` as Href);

export const editMatter = (id: string, group: MatterEditGroup) =>
  router.push(`/processos/${id}/editar?grupo=${group}` as Href);

/** Recurso (`APPEAL`) ou desdobramento (`INCIDENT`) novo, nos menus de adicionar. */
export const instanceActions = (id: string): MenuAction[] => {
  const add = (kind: 'APPEAL' | 'INCIDENT') => () =>
    router.push(`/processos/${id}/recurso?tipo=${kind}` as Href);
  return [
    { label: 'Recurso', icon: 'layer-group', onPress: add('APPEAL') },
    { label: 'Desdobramento', icon: 'code-merge', onPress: add('INCIDENT') },
  ];
};

/** Matéria e valor do processo: um novo ou, com `demandId`, a edição de um. */
export const openDemandForm = (id: string, demandId?: string) =>
  router.push(`/processos/${id}/valor${demandId ? `?demanda=${demandId}` : ''}` as Href);

/** Andamento manual: um novo ou, com `movementId`, a edição de um. */
export const openMovementForm = (id: string, movementId = 'novo') =>
  router.push(`/processos/${id}/andamentos/${movementId}` as Href);

/** O que é criado a partir do processo já vem ligado a ele e ao cliente principal. */
export function contextOf(matter: MatterDetail): RecordContext {
  const client = mainClientOf(matter.parties);
  return {
    matter: { id: matter.id, label: matter.title },
    contact: client && { id: client.contactId, label: client.contactName },
  };
}

export const openHistory = (matter: MatterDetail) =>
  openForm('/historico', {}, { registro: 'MATTER', id: matter.id, titulo: matter.title });
