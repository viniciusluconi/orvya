import { useCallback, useEffect, useState, type SetStateAction } from 'react';
import type { ZodType } from 'zod';
import { useToast, type ToastId } from '@orvya/ui';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { VALIDATION_MESSAGE } from '@orvya/shared';
import { ApiError, errorMessage } from './api';

type ErrorToast = { error: (m: string, options?: { id?: ToastId }) => unknown };

/**
 * Aplica erros 422 da API nos campos do formulário e mostra o toast padrão (doc 01 §6). Com `toastId`,
 * o erro substitui o aviso "processando" da mesma operação.
 */
export function applyApiErrors<T extends FieldValues>(
  e: unknown,
  setError: UseFormSetError<T> | null,
  toast: ErrorToast,
  toastId?: ToastId,
) {
  if (e instanceof ApiError && e.code === 'VALIDATION_ERROR' && setError) {
    Object.entries(e.fieldErrors).forEach(([path, message], index) =>
      setError(path as Path<T>, { message }, { shouldFocus: index === 0 }),
    );
    toast.error(e.message || VALIDATION_MESSAGE, { id: toastId });
    return;
  }
  toast.error(errorMessage(e), { id: toastId });
}

/** Vínculo do registro: processo ou atendimento, trocados sempre juntos. */
const LINK = ['matterId', 'consultationId'];

/**
 * Corpo de uma edição só com o que difere do registro aberto: o resto pode ter sido alterado por outra pessoa enquanto
 * o formulário estava na tela, e mandá-lo de volta desfaria essa alteração.
 */
export function changedFields<T extends object>(body: T, opened: object): Partial<T> {
  const saved = opened as Record<string, unknown>;
  const same = (key: string, value: unknown) =>
    value === undefined || (value ?? null) === (saved[key] ?? null);
  const entries = Object.entries(body);
  const linkChanged = entries.some(([key, value]) => LINK.includes(key) && !same(key, value));
  return Object.fromEntries(
    entries.filter(([key, value]) => (LINK.includes(key) ? linkChanged : !same(key, value))),
  ) as Partial<T>;
}

/** Mensagem de erro de um campo (inclusive caminhos aninhados "a.b.0.c"). */
export function fieldError(errors: Record<string, any>, path: string): string | undefined {
  const v = path.split('.').reduce<any>((acc, k) => (acc ? acc[k] : undefined), errors);
  return v?.message;
}

/** Converte erros de validação do RHF/Zod em toast "Revise os campos indicados". */
export const onInvalid = (toast: ErrorToast) => () => toast.error(VALIDATION_MESSAGE);

/** Erros de formulário (validação Zod no cliente + 422 da API) com o toast padrão. */
export function useFormErrors() {
  const [state, setState] = useState<{ errors: Record<string, string>; focus: boolean }>({
    errors: {},
    focus: false,
  });
  const { errors } = state;
  const setErrors = useCallback((action: SetStateAction<Record<string, string>>) => {
    setState((previous) => ({
      errors: typeof action === 'function' ? action(previous.errors) : action,
      focus: true,
    }));
  }, []);
  const toast = useToast();
  useEffect(() => {
    // Limpar um erro durante a digitação não é uma nova tentativa de validação.
    if (!state.focus || !Object.keys(state.errors).length) return;
    const frame = requestAnimationFrame(() => {
      const layers = document.querySelectorAll<HTMLElement>('[data-overlay-layer]');
      const scope = layers[layers.length - 1] ?? document.querySelector('main') ?? document;
      const invalid = [...scope.querySelectorAll<HTMLElement>('[aria-invalid="true"]')].find((field) => {
        if (
          field.matches(':disabled, [type="hidden"]') ||
          field.closest('[hidden], [inert], [aria-hidden="true"]')
        )
          return false;
        for (let node: HTMLElement | null = field; node; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (style.display === 'none' || style.visibility === 'hidden') return false;
        }
        return true;
      });
      invalid?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [state]);
  const validate = <T>(schema: ZodType<T, unknown>, data: unknown): T | null => {
    const r = schema.safeParse(data);
    if (r.success) {
      setErrors({});
      return r.data;
    }
    setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path.join('.'), i.message])));
    toast.error(VALIDATION_MESSAGE);
    return null;
  };
  /** Com `toastId`, o erro substitui o aviso "processando" da operação. */
  const apiError = (e: unknown, toastId?: ToastId) => {
    if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') {
      setErrors(e.fieldErrors);
      toast.error(e.message || VALIDATION_MESSAGE, { id: toastId });
    } else toast.error(errorMessage(e), { id: toastId });
  };
  const clear = (k: string) =>
    setState((prev) => {
      if (!(k in prev.errors)) return prev;
      const next = { ...prev.errors };
      delete next[k];
      return { errors: next, focus: false };
    });
  return { errors, setErrors, validate, apiError, clear };
}

/**
 * Do corpo já validado, só o que a pessoa mudou desde que o formulário abriu (`saved`): o resto pode ter sido alterado
 * por outra pessoa enquanto ele estava aberto.
 */
export function changedInput<T extends object>(body: T, now: object, saved: object): Partial<T> {
  const [current, before] = [now, saved] as Record<string, unknown>[];
  const linkChanged = LINK.some((key) => current[key] !== before[key]);
  return Object.fromEntries(
    Object.entries(body).filter(([key]) => (LINK.includes(key) ? linkChanged : current[key] !== before[key])),
  ) as Partial<T>;
}
