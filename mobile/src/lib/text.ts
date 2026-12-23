/** Texto para comparar sem acento nem diferença de maiúsculas ("Ação" encontra "acao"). */
export const normalizeText = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
    .trim();
