import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/**
 * Registro que um formulário edita, sempre do servidor a cada abertura. A chave fica fora das áreas do app: uma
 * atualização por trás não pode trocar nem tirar da tela o que a pessoa está editando. `select` tira o registro do que veio,
 * quando ele não tem endereço próprio na API.
 */
export const useFormBase = <T, R = T>(path: string, enabled = true, select?: (data: T) => R) =>
  useQuery({
    queryKey: ['form', path],
    queryFn: ({ signal }) => api.get<T>(path, undefined, { signal }),
    enabled,
    select,
    staleTime: Infinity,
    gcTime: 0,
  });
