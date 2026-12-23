import type { AccessProfile } from '@orvya/shared';

export interface ProfileInfo {
  level: string;
  usage: string;
  can: string[];
  cannot: string[];
}

/** O que cada perfil de acesso permite, com os textos do web (um teste compara com apps/web/src/modules/admin/profiles.ts). */
export const PROFILE_INFO: Record<AccessProfile, ProfileInfo> = {
  COLLABORATOR: {
    level: 'Básico',
    usage:
      'Indicado para estagiários, secretários, administrativo/financeiro ou advogados com prazos e audiências sob total supervisão.',
    can: [
      'Concluir tarefas e eventos dos quais é responsável',
      'Adicionar e editar tarefas e eventos criados por ele',
    ],
    cannot: [
      'Editar ou excluir informações, tarefas e eventos de outros usuários',
      'Ver e tratar publicações',
      'Adicionar ou editar prazos e audiências',
      'Ser administrador do sistema',
    ],
  },
  SUPERVISED_LAWYER: {
    level: 'Intermediário',
    usage: 'Indicado para escritórios com controle centralizado de prazos e audiências.',
    can: [
      'Concluir tarefas e eventos em que é responsável ou envolvido',
      'Adicionar e editar tarefas e eventos criados por ele',
      'Adicionar, editar e concluir prazos e audiências criados por ele',
      'Ver e tratar publicações',
    ],
    cannot: [
      'Editar ou excluir informações, tarefas e eventos de outros usuários',
      'Concluir, editar e excluir prazos e audiências delegados a ele',
    ],
  },
  AUTONOMOUS_LAWYER: {
    level: 'Avançado',
    usage: 'Indicado para advogados com autonomia sobre seus prazos e audiências.',
    can: [
      'Concluir tarefas e eventos em que é responsável ou envolvido',
      'Adicionar, editar e concluir tarefas e eventos criados por ele ou dos quais é responsável',
      'Adicionar prazos e audiências e editar os criados por ele',
      'Concluir e editar prazos e audiências de que é responsável',
      'Ver e tratar publicações',
    ],
    cannot: ['Editar ou excluir informações, tarefas e eventos de outros usuários'],
  },
  COORDINATOR: {
    level: 'Total',
    usage: 'Indicado para coordenadores de equipe, sócios e advogados com total autonomia.',
    can: [
      'Adicionar, editar, excluir e concluir qualquer tarefa, evento, prazo e audiência',
      'Editar e excluir informações de outros usuários',
      'Ver e tratar publicações',
    ],
    cannot: [],
  },
};
