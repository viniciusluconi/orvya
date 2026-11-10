import { createContext } from 'react';
import type { ConfirmOptions, ToastApi } from './Feedback';

export const FeedbackCtx = createContext<{ toast: ToastApi; confirm: (options: ConfirmOptions) => Promise<boolean> } | null>(null);
