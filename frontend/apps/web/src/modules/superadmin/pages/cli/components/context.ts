import { createContext, useContext } from 'react';
import type { Cli } from '../lib/workspace';

/** A CLI desta tela, com as ações dos menus, da paleta e do teclado, para os componentes dela. */
export const CliContext = createContext<Cli | null>(null);
export const useCli = (): Cli => useContext(CliContext)!;
