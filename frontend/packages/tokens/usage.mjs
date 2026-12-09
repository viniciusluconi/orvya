import { flattenTokens } from './resolve.mjs';

/**
 * Verifica referências estáticas; valores de domínio e custom properties locais continuam permitidos.
 * `exported` restringe o catálogo ao que o destino realmente carrega (ex.: só `layout.css` no frontend):
 * um token presente em tokens.json, mas não emitido para o destino, é indefinido em tempo de execução.
 */
export function inspectTokenUsage(files, tokens, externalTokens = [], { exported = () => true } = {}) {
  const defined = new Set([...Object.keys(flattenTokens(tokens)).filter(exported), ...externalTokens]);
  for (const { source } of files) {
    for (const match of source.matchAll(/--([\w-]+)\s*:|['"]--([\w-]+)['"]/g))
      defined.add(match[1] ?? match[2]);
  }
  const problems = [];
  for (const { path, source } of files) {
    source.split('\n').forEach((line, index) => {
      // `shadcn/table.tsx` é a primitiva que o componente central embrulha: é onde o `<table>` cru mora.
      if (
        /<table(?=[\s>])/.test(line) &&
        !/\/(components\/(Table|ui\/table)|shadcn\/table)\.tsx$/.test(path.replaceAll('\\', '/'))
      )
        problems.push(`${path}:${index + 1}: use o componente Table central (components/ui/table)`);
      // D-22: as telas não usam CSS Modules; o GovBR-DS foi revertido (componentes br-*, ::part e variáveis --br-*).
      if (/\bfrom\s+['"][^'"]+\.module\.css['"]|\bimport\s+['"][^'"]+\.module\.css['"]/.test(line))
        problems.push(
          `${path}:${index + 1}: CSS Module fora do padrão (use Tailwind e as primitivas de packages/ui)`,
        );
      if (/<\/?br-[a-z]|::part\(|--br-[\w-]+/.test(line))
        problems.push(`${path}:${index + 1}: resíduo do GovBR-DS revertido`);
      if (line.includes('lint-allow-hex')) return;
      const colorSource = line.replace(/\[(?:stroke|fill)='#[\da-f]{3,8}'\]/gi, '');
      if (/(?<![\w&])#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})\b|\b(?:rgba?|hsla?)\(/i.test(colorSource))
        problems.push(`${path}:${index + 1}: cor fora dos tokens`);
      for (const match of line.matchAll(/var\(--([\w-]+)\)/g)) {
        // Variáveis `--radix-*` são definidas pelo Radix em tempo de execução nos próprios elementos.
        if (!defined.has(match[1]) && !match[1].startsWith('radix-'))
          problems.push(`${path}:${index + 1}: token inexistente --${match[1]}`);
      }
    });
  }
  return problems;
}
