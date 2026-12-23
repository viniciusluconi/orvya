import type { AssistantCredits } from './types';

/** Créditos inteiros sem casas, frações com uma ("12", "3,5"), sempre para baixo. */
const amount = (value: number) =>
  (Math.floor(Math.max(0, value) * 10) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 });

/** Saldo do escritório, para acompanhar o uso. Nada aqui leva a comprar mais. */
export const creditsLeft = ({ left, total }: AssistantCredits) =>
  `${amount(left)} de ${amount(total)} créditos neste mês`;

export const creditsRunningOut = ({ left, total }: AssistantCredits) =>
  `Restam ${amount(left)} dos ${amount(total)} créditos do Assistente neste mês. Quando acabarem, ele volta a responder no dia 1º.`;
