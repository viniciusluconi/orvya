import type { IllustrationAssets } from '@orvya/ui';
import type { UserGender } from '@orvya/shared';

const image = (gender: 'male' | 'female', file: string) => `/illustrations/${gender}/${file}.webp`;
const female = (file: string) => image('female', file);
const male = (file: string) => image('male', file);

const ASSETS: Record<UserGender, IllustrationAssets> = {
  FEMALE: {
    empty: female('07_dashboard_e_relatorios'),
    search: female('01_busca_de_processos'), matters: female('01_busca_de_processos'), appeals: female('01_busca_de_processos'),
    publications: female('02_publicacoes_e_notificacoes'), history: female('02_publicacoes_e_notificacoes'),
    calendar: female('03_agenda'),
    contacts: female('04_crm_e_contatos'), kanban: female('04_crm_e_contatos'), consultations: female('04_crm_e_contatos'),
    'alerts-ok': female('05_assinaturas_digitais'), signatures: female('05_assinaturas_digitais'),
    tasks: female('06_tarefas'), workflow: female('06_tarefas'),
    chart: female('07_dashboard_e_relatorios'), finance: female('07_dashboard_e_relatorios'), money: female('07_dashboard_e_relatorios'), values: female('07_dashboard_e_relatorios'),
    integrations: female('08_integracoes'), server: female('08_integracoes'),
    lock: female('09_equipe_e_permissoes'), team: female('09_equipe_e_permissoes'),
    documents: female('10_documentos_e_upload'), attach: female('10_documentos_e_upload'), suggestion: female('08_integracoes'),
  },
  MALE: {
    empty: male('01_trabalho_no_notebook'),
    search: male('02_busca_de_documentos'),
    signatures: male('03_documento_validado'), 'alerts-ok': male('03_documento_validado'),
    calendar: male('04_agenda'),
    tasks: male('05_tarefas_concluidas'), workflow: male('05_tarefas_concluidas'),
    contacts: male('06_usuarios_e_contatos'), kanban: male('06_usuarios_e_contatos'), consultations: male('06_usuarios_e_contatos'), team: male('06_usuarios_e_contatos'), lock: male('06_usuarios_e_contatos'),
    attach: male('07_upload_na_nuvem'), integrations: male('07_upload_na_nuvem'), server: male('07_upload_na_nuvem'),
    matters: male('08_rotina_juridica'), appeals: male('08_rotina_juridica'),
    documents: male('09_organizacao_de_arquivos'), publications: male('09_organizacao_de_arquivos'), history: male('09_organizacao_de_arquivos'),
    chart: male('10_ideias_e_planejamento'), finance: male('10_ideias_e_planejamento'), money: male('10_ideias_e_planejamento'), values: male('10_ideias_e_planejamento'), suggestion: male('10_ideias_e_planejamento'),
  },
};

/** Pacote do gênero informado; sem gênero, o feminino, para os estados vazios não ficarem só com ícones. */
export function illustrationsFor(gender?: UserGender | null): IllustrationAssets {
  return ASSETS[gender ?? 'FEMALE'];
}
