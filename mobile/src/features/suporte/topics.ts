import type { IconName } from '@/components/Icon';

export interface HelpTopic {
  icon: IconName;
  title: string;
  text: string;
  /** Página da central de ajuda, depois de `/ajuda`. */
  path: string;
}

/**
 * Assuntos da central de ajuda, na ordem e com os textos da página Suporte do web, menos dois: "workflows" virou "fluxos
 * de trabalho", e o de documentos não fala em integração. "Planos e assinaturas" fica de fora: o app não trata de
 * contratação.
 */
export const HELP_TOPICS: HelpTopic[] = [
  {
    icon: 'calendar-alt',
    title: 'Agenda, atividades e fluxos de trabalho',
    text: 'Faça a distribuição de prazos, tarefas, audiências e rotinas.',
    path: '/agenda/',
  },
  {
    icon: 'address-book',
    title: 'Clientes e atendimentos',
    text: 'Mantenha o histórico de pessoas, empresas, atendimentos e acessos ao portal.',
    path: '/clientes/',
  },
  {
    icon: 'users',
    title: 'Conta, equipe e permissões',
    text: 'Organize o escritório, os convites, a visibilidade e as notificações.',
    path: '/escritorio/',
  },
  {
    icon: 'calculator',
    title: 'Cálculos jurídicos e previdenciários',
    text: 'Revise parâmetros, consulte a memória e compare cenários.',
    path: '/calculos/',
  },
  {
    icon: 'file-alt',
    title: 'Documentos e assinaturas',
    text: 'Guarde arquivos, gere modelos e envie documentos para assinatura.',
    path: '/documentos/',
  },
  {
    icon: 'wallet',
    title: 'Financeiro, honorários e cobranças',
    text: 'Acompanhe contas, lançamentos, faturas e cobranças do escritório.',
    path: '/financeiro/',
  },
  {
    icon: 'inbox',
    title: 'Migração e importação',
    text: 'Confira os formatos disponíveis e valide os dados antes de ampliar uma migração.',
    path: '/migracao/',
  },
  {
    icon: 'lock',
    title: 'Primeiros passos',
    text: 'Crie seu acesso e volte ao escritório quando precisar.',
    path: '/primeiros-passos/',
  },
  {
    icon: 'folder-open',
    title: 'Processos e monitoramento',
    text: 'Cadastre casos, acompanhe andamentos e administre as vagas de monitoramento.',
    path: '/processos/',
  },
  {
    icon: 'newspaper',
    title: 'Publicações',
    text: 'Configure os nomes pesquisados e encaminhe as publicações recebidas.',
    path: '/publicacoes/',
  },
  {
    icon: 'chart-column',
    title: 'Relatórios e indicadores',
    text: 'Escolha o conjunto de dados, filtre e exporte o relatório.',
    path: '/relatorios/',
  },
  {
    icon: 'question-circle',
    title: 'Resolução de problemas',
    text: 'Identifique a origem de problemas recorrentes de acesso e de visualização.',
    path: '/problemas-frequentes/',
  },
];
