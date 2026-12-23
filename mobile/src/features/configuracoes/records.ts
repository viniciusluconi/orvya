import { ApiError } from '@/lib/errors';

/**
 * Um registro tirado da lista já carregada (usuários, equipes e etiquetas não têm endereço próprio na API). Sem ele na
 * lista, vale o mesmo erro de um registro que não existe.
 */
export const byId =
  <T extends { id: string }>(id: string) =>
  (items: T[]): T => {
    const found = items.find((item) => item.id === id);
    if (!found) throw new ApiError(404, 'NOT_FOUND', 'Registro não encontrado.');
    return found;
  };

/** Rótulos dos campos com erro, na ordem da tela, para o aviso no topo do formulário. */
export const invalidLabels = (errors: Record<string, string>, labels: Record<string, string>) =>
  Object.keys(labels)
    .filter((field) => errors[field])
    .map((field) => labels[field]);
