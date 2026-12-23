/** Sequências como 123456 ou 654321 (ou letras como abcd) deixam a senha fácil de adivinhar. */
function hasSequence(value: string): boolean {
  const codes = [...value.toLowerCase()].map((char) => char.codePointAt(0) ?? 0);
  return codes.some((_, start) => {
    const steps = [1, 2, 3].map((offset) => codes[start + offset] - codes[start + offset - 1]);
    return Math.abs(steps[0]) === 1 && steps.every((step) => step === steps[0]);
  });
}

/** Dicas de senha forte do web. Nenhuma impede de salvar: a regra é só o mínimo de 6 caracteres. */
export const PASSWORD_TIPS: { label: string; met: (value: string) => boolean }[] = [
  { label: 'Maiúsculas e minúsculas', met: (value) => /\p{Ll}/u.test(value) && /\p{Lu}/u.test(value) },
  { label: 'Números', met: (value) => /\d/.test(value) },
  { label: 'Símbolos, como !@#$', met: (value) => /[^\p{L}\p{N}\s]/u.test(value) },
  { label: 'Nada de 123456', met: (value) => value.length >= 4 && !hasSequence(value) },
];
