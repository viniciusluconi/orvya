// Envelope de erro único da API (doc 04 §B.1).
export interface FieldError {
  path: string;
  message: string;
}
export interface ApiErrorBody {
  error: { code: string; message: string; details?: { fieldErrors?: FieldError[]; [k: string]: unknown }; requestId?: string };
}
export const VALIDATION_MESSAGE = 'Revise os campos indicados';
export const GENERIC_ERROR_MESSAGE = 'Não foi possível concluir a operação. Tente novamente.';

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}
export interface AdminPage<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
}
