import { Errors } from '../../../../core/errors';
export { AppError } from '../../../../core/errors';
export function badRequest(message: string, fields?: Record<string, string>) {
  return fields
    ? Errors.validation(Object.entries(fields).map(([path, message]) => ({ path, message })))
    : Errors.rule('SEARCH_CONFIGURATION', message);
}
