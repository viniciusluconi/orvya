import { formatMoneyInput, moneyInputToDecimal, pastedMoneyToDecimal } from '@orvya/ui/masks';

/** Doze algarismos de reais e dois de centavos: o maior valor que o servidor guarda. */
const MAX_DIGITS = 14;

/** Quantos caracteres a mudança tirou do texto e o que ela pôs no lugar. */
function difference(before: string, text: string) {
  let start = 0;
  while (start < before.length && before[start] === text[start]) start++;
  let end = 0;
  while (end < Math.min(before.length, text.length) - start && before.at(-1 - end) === text.at(-1 - end))
    end++;
  return { removed: before.length - start - end, added: text.slice(start, text.length - end) };
}

/**
 * Valor de um campo de dinheiro depois de uma mudança: o decimal da API, `null` sem algarismos ou `undefined` quando passa
 * do limite. A digitação entra como centavos; o que é colado no lugar do valor vale como reais, como no web: "1500" é
 * 1.500,00, e não 15,00.
 *
 * O iPhone não avisa que um texto foi colado, mas uma tecla só põe ou tira um caractere. `shown` é o que o campo mostrava e
 * `typed`, o último texto do teclado, que numa digitação rápida ainda não passou pela tela.
 */
export function readMoney(text: string, shown: string, typed: string): string | null | undefined {
  const byKey = [shown, typed].some((before) => {
    const { removed, added } = difference(before, text);
    return removed + added.length <= 1;
  });
  const { removed, added } = difference(shown, text);
  // Colado junto de um valor que continua no campo, o texto segue a digitação.
  const asCents = byKey || text.length <= 1 || (!removed && Number(moneyInputToDecimal(shown)) > 0);
  const value = asCents
    ? moneyInputToDecimal(formatMoneyInput(text))
    : pastedMoneyToDecimal(removed ? text : added);
  return value && value.replace(/\D/g, '').length > MAX_DIGITS ? undefined : value;
}
