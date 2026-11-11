import { createContext } from 'react';
import type { ConfirmOptions, ToastApi, ToastPosition } from './Feedback';

export const FeedbackCtx = createContext<{
  toast: ToastApi;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  setToastPosition: (position: ToastPosition | undefined) => void;
} | null>(null);
