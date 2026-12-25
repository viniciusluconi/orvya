import type { Color } from './themed';

let sheet: CSSStyleSheet | undefined;
let count = 0;

/** Na prévia do navegador, a troca de tema é de uma variável de CSS. */
export function dynamicColor(light: string, dark: string): Color {
  if (!sheet) {
    const element = document.createElement('style');
    document.head.appendChild(element);
    sheet = element.sheet!;
  }
  const name = `--cor-${++count}`;
  // As claras antes das escuras: na mesma ordem de importância, vale a regra que vem depois.
  sheet.insertRule(`:root { ${name}: ${light} }`, 0);
  sheet.insertRule(
    `@media (prefers-color-scheme: dark) { :root { ${name}: ${dark} } }`,
    sheet.cssRules.length,
  );
  return `var(${name})`;
}
