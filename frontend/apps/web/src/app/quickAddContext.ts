import { createContext } from 'react';
import type { QuickAddContext, QuickAddKind } from './quickAdd';

export const QuickAddCtx = createContext<(kind: QuickAddKind, context?: QuickAddContext) => void>(() => undefined);
