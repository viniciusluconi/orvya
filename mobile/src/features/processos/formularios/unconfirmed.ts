import { ApiError, isOffline } from '@/lib/errors';

/**
 * Sem resposta a tempo, um cadastro pode ter sido gravado, e o servidor não reconhece a repetição: enviar de novo criaria
 * um registro igual. A pessoa confere antes de tentar outra vez.
 */
export const unconfirmed = (error: unknown): unknown =>
  isOffline(error) && error.timedOut
    ? new ApiError(
        0,
        'UNCONFIRMED',
        'Não foi possível confirmar se foi salvo. Confira a lista antes de tentar de novo.',
      )
    : error;
