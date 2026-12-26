import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { storage } from './storage';

interface PublicSettings {
  googleLoginEnabled?: boolean;
  /** Cadastro de novos escritórios aberto, no Super Admin. */
  signupEnabled?: boolean;
}

/** O que estava ligado na última abertura. */
const KEY = 'opcoes-de-acesso';

/** Entradas e cadastro que o servidor oferece agora, para as telas de quem ainda não entrou. */
export function usePublicSettings() {
  const { data } = useQuery({
    queryKey: ['public', 'settings'],
    queryFn: async (): Promise<PublicSettings> => {
      const { googleLoginEnabled, signupEnabled } = await api.get<PublicSettings>('/public/settings');
      const settings = { googleLoginEnabled, signupEnabled };
      storage.set(KEY, settings);
      return settings;
    },
    // Enquanto a resposta não chega, vale a última: os botões já abrem no lugar, sem empurrar o resto.
    placeholderData: () => storage.get<PublicSettings>(KEY),
    staleTime: Infinity,
  });
  return { google: data?.googleLoginEnabled === true, signup: data?.signupEnabled === true };
}
