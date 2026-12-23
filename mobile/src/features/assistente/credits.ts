import type { AssistantCredits } from './types';

/** Créditos inteiros sem casas, frações com uma ("12", "3,5"), sempre para baixo, como no web. */
export const formatCredits = (value: number) =>
  (Math.floor(Math.max(0, value) * 10) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 });

/** Saldo do escritório, para acompanhar o uso. Nada aqui leva a comprar mais. */
export const creditsLeft = ({ left, total }: AssistantCredits) =>
  `${formatCredits(left)} de ${formatCredits(total)} créditos neste mês`;

export const creditsRunningOut = ({ left, total }: AssistantCredits) =>
  `Restam ${formatCredits(left)} dos ${formatCredits(total)} créditos do Assistente neste mês. Quando acabarem, ele volta a responder no dia 1º.`;
