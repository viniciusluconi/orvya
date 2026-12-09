/**
 * Limites de envio de arquivos. `multer` guarda os arquivos em memória na API, por isso o teto de um
 * envio inteiro é o `client_max_body_size` do nginx (30 MiB), e não 20 × 25 MiB: acima dele o nginx
 * responde 413 em HTML antes de a requisição chegar à API.
 */
export const UPLOAD_PROXY_MAX_BYTES = 30 * 1024 * 1024;
export const UPLOAD_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const UPLOAD_MAX_FILES = 20;
/** 1 MiB abaixo do nginx: reserva para os delimitadores e cabeçalhos do multipart. */
export const UPLOAD_MAX_TOTAL_BYTES = 29 * 1024 * 1024;
export const UPLOAD_TOO_LARGE_MESSAGE =
  'O envio ultrapassa o limite de 29 MB. Envie menos arquivos por vez ou reduza o tamanho deles.';

/** Propriedades do `FileDrop` nos envios de documentos e anexos. */
export const UPLOAD_LIMITS = {
  maxFiles: UPLOAD_MAX_FILES,
  maxSize: UPLOAD_MAX_FILE_BYTES,
  maxTotalSize: UPLOAD_MAX_TOTAL_BYTES,
} as const;
