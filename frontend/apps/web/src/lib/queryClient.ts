import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api';

export function createAppQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (n, error) => !(error instanceof ApiError && error.status < 500) && n < 2,
        refetchOnWindowFocus: false,
      },
    },
  });
}
