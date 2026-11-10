import { createContext } from 'react';
import type { Me } from './auth';

/** A identidade do contexto não depende dos módulos atualizados pelo Fast Refresh. */
export const AuthCtx = createContext<Me | null>(null);
