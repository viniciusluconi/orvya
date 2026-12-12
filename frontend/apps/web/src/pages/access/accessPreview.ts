import { createContext, useContext } from 'react';

/**
 * Prévia das telas de acesso (entrar, recuperar a senha, cadastro e configuração inicial) para o Super Admin
 * (Configurações › Cadastro › "Ver as telas de acesso").
 * As próprias telas do app são renderizadas com dados de exemplo: o que muda nelas aparece na prévia sem outro ajuste.
 * Com a prévia ligada, as telas não chamam a API nem saem da página; os botões só passam para a tela seguinte (`go`).
 */
export type AccessPreview = { screen: AccessPreviewScreen; go: (screen: AccessPreviewScreen) => void };

export const AccessPreviewCtx = createContext<AccessPreview | null>(null);

/** A prévia em que a tela está, ou `null` no uso normal do app. */
export const useAccessPreview = () => useContext(AccessPreviewCtx);

export const ACCESS_PREVIEW_GROUPS = [
  {
    title: 'Entrar e recuperar a senha',
    screens: [
      { id: 'login', label: 'Entrar' },
      { id: 'forgot-email', label: 'Recuperar: e-mail da conta' },
      { id: 'forgot-code', label: 'Recuperar: código por e-mail' },
      { id: 'forgot-password', label: 'Recuperar: nova senha' },
      { id: 'reset-link', label: 'Nova senha pelo link' },
    ],
  },
  {
    title: 'Cadastro pelo e-mail',
    screens: [
      { id: 'signup-identity', label: 'Nome, e-mail e celular' },
      { id: 'signup-volume', label: 'Tamanho da carteira' },
      { id: 'signup-password', label: 'Senha' },
      { id: 'signup-sending', label: 'Preparando a conta' },
      { id: 'signup-code', label: 'Código enviado por e-mail' },
    ],
  },
  {
    title: 'Cadastro pelo Google ou pela Apple',
    screens: [
      { id: 'google-identity', label: 'Nome e celular (Google)' },
      { id: 'apple-identity', label: 'Nome e celular (Apple)' },
      { id: 'provider-volume', label: 'Tamanho da carteira' },
    ],
  },
  {
    title: 'Configuração inicial do app',
    screens: [
      { id: 'welcome-goal', label: 'Objetivo' },
      { id: 'welcome-goal-done', label: 'Objetivo escolhido' },
      { id: 'welcome-oab', label: 'OAB para trazer os processos' },
      { id: 'welcome-confirm', label: 'Conferência dos dados' },
      { id: 'welcome-team', label: 'Convite da equipe' },
      { id: 'welcome-done', label: 'Tudo pronto' },
    ],
  },
  {
    title: 'Outras situações',
    screens: [
      { id: 'signup-existing', label: 'E-mail que já tem conta' },
      { id: 'signup-closed', label: 'Cadastro fechado' },
    ],
  },
] as const;

export type AccessPreviewScreen = (typeof ACCESS_PREVIEW_GROUPS)[number]['screens'][number]['id'];

export const ACCESS_PREVIEW_SCREENS: readonly { id: AccessPreviewScreen; label: string; group: string }[] =
  ACCESS_PREVIEW_GROUPS.flatMap((group) =>
    group.screens.map((screen) => ({ ...screen, group: group.title })),
  );

export const isAccessPreviewScreen = (value: string | null): value is AccessPreviewScreen =>
  ACCESS_PREVIEW_SCREENS.some((screen) => screen.id === value);

/** Endereço da tela de prévia (aberta num iframe da página do Super Admin). */
export const ACCESS_PREVIEW_FRAME = '/previa-do-cadastro';

/** Mensagem trocada entre a página do Super Admin e o iframe da prévia. */
export type AccessPreviewMessage = { type: 'orvya:access-preview'; screen: AccessPreviewScreen };
export const isAccessPreviewMessage = (data: unknown): data is AccessPreviewMessage =>
  !!data &&
  typeof data === 'object' &&
  (data as { type?: unknown }).type === 'orvya:access-preview' &&
  isAccessPreviewScreen(String((data as { screen?: unknown }).screen));
