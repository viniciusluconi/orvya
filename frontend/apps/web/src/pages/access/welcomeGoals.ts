import type { SignupGoal } from '@orvya/shared';
import type { IconName, IllustrationName } from '@orvya/ui';
import { APP_NAV_ICONS } from '@/layouts/navIcons';

/**
 * Objetivos da configuração inicial: o que a pessoa quer resolver primeiro. Cada um traz o ícone do menu do app, a
 * ilustração da tela de confirmação, os recursos que o Orvya tem para ele (os mesmos das páginas de recursos do site),
 * a dica e o atalho da tela final. `feature` esconde o atalho quando a função está fora do plano.
 */
export type WelcomeGoal = {
  icon: IconName;
  illustration: IllustrationName;
  title: string;
  text: string;
  /** Completa "O Orvya tem o que você precisa para …". */
  purpose: string;
  features: readonly string[];
  tip: string;
  to: string;
  cta: string;
  feature?: string;
};

export const WELCOME_GOALS: Record<SignupGoal, WelcomeGoal> = {
  PUBLICATIONS: {
    icon: APP_NAV_ICONS.publications,
    illustration: 'publications',
    title: 'Receber as publicações',
    text: 'Acompanhar o DJEN pelo nome e pela OAB, sem perder intimação.',
    purpose: 'receber e tratar as publicações do DJEN',
    features: [
      'Pesquisa no Diário de Justiça Eletrônico Nacional pelos nomes e pela OAB cadastrados',
      'Caixa de entrada com as recebidas, concluídas e dispensadas',
      'Sugestão de prazo a partir do texto da publicação',
      'Publicação ligada ao processo quando o número CNJ já está no Orvya',
    ],
    tip: 'Comece por Publicações › Configurar publicações: cadastre os nomes e a OAB de quem deve receber as intimações.',
    to: '/app/publications',
    cta: 'Abrir Publicações',
    feature: 'publications',
  },
  MATTERS: {
    icon: APP_NAV_ICONS.matters,
    illustration: 'matters',
    title: 'Controlar processos e prazos',
    text: 'Reunir os processos, os andamentos e os prazos num lugar só.',
    purpose: 'manter os processos e os prazos em dia',
    features: [
      'Busca nos tribunais pelo número CNJ ou pela OAB, com partes e andamentos',
      'Andamentos novos que chegam sozinhos e avisam os responsáveis',
      'Prazos e audiências com responsável e lembretes',
      'Tudo do caso na ficha do processo: partes, documentos e atividades',
    ],
    tip: 'Em Processos, use Adicionar e informe o número CNJ: os dados encontrados no tribunal já vêm preenchidos.',
    to: '/app/matters',
    cta: 'Abrir Processos',
  },
  FINANCIAL: {
    icon: APP_NAV_ICONS.financial,
    illustration: 'finance',
    title: 'Organizar o financeiro',
    text: 'Saber quanto entrou, quanto falta receber e de quem.',
    purpose: 'organizar o financeiro do escritório',
    features: [
      'Entradas, saídas e transferências com categorias e anexos',
      'Honorários com valor fixo ou percentual no êxito, por cliente e processo',
      'Cobranças por boleto e Pix pela conta do escritório no Asaas ou na Efí Bank',
      'Fluxo de caixa com as entradas, as saídas e o saldo de cada mês',
    ],
    tip: 'No Financeiro, lance as primeiras entradas e saídas para acompanhar o fluxo de caixa do mês.',
    to: '/app/financial',
    cta: 'Abrir o Financeiro',
  },
  TASKS: {
    icon: 'tasks',
    illustration: 'tasks',
    title: 'Coordenar as tarefas da equipe',
    text: 'Distribuir atividades e acompanhar prazos e responsáveis.',
    purpose: 'coordenar o trabalho da equipe',
    features: [
      'Tarefas, prazos, eventos e audiências, cada um com os seus campos',
      'Responsável e envolvidos em cada atividade, com lembretes',
      'Workflows que criam as tarefas repetidas com as datas calculadas',
      'Seus compromissos no Google Agenda, no Outlook ou no Apple Calendar',
    ],
    tip: 'Na Área de trabalho e na Agenda, você vê o que vence hoje e o que está atrasado.',
    to: '/app/workspace',
    cta: 'Abrir a Área de trabalho',
  },
};

export const WELCOME_GOAL_KEYS = Object.keys(WELCOME_GOALS) as SignupGoal[];
