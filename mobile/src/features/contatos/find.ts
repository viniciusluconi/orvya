import { isValidEmail, onlyDigits } from '@orvya/shared';
import { api } from '@/lib/api';
import type { DuplicateMatch } from './types';

/** Telefone ou e-mail completo num texto pesquisado; `null` para nomes, documentos e números de processo. */
export function channelIn(term: string): { email: string } | { phone: string } | null {
  if (isValidEmail(term)) return { email: term };
  if (/[^\d\s()+.-]/.test(term)) return null;
  const digits = onlyDigits(term).replace(/^0+/, '');
  const national = digits.length > 11 && digits.startsWith('55') ? digits.slice(2) : digits;
  return national.length >= 8 && national.length <= 11 ? { phone: national } : null;
}

/**
 * Contatos com o telefone ou o e-mail pesquisado. A pesquisa do servidor só olha nome, apelido e documento; um número colado
 * do registro de chamadas é procurado pelo caminho que aponta os contatos repetidos, que compara o valor inteiro.
 */
export async function findByChannel(term: string, signal: AbortSignal): Promise<DuplicateMatch[]> {
  const channel = channelIn(term);
  return channel ? api.get<DuplicateMatch[]>('/contacts/duplicates', channel, { signal }) : [];
}
