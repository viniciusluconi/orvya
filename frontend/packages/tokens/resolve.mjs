/** Grupos exportados em dist/layout.css: o frontend importa somente estas medidas; cores, fontes e raios vêm do tema shadcn. */
export const isLayoutToken = (name) =>
  /^(space|size|icon|control-h|z|transition|breakpoint|border)-/.test(name);

/** Mantém os nomes públicos: grupos semânticos prefixados e paleta sem prefixo. */
export function flattenTokens(tokens) {
  const flat = {};
  const walk = (object, prefix) => {
    for (const [key, value] of Object.entries(object)) {
      const name = prefix ? `${prefix}-${key}` : key;
      if (value && typeof value === 'object') walk(value, name);
      else flat[name] = value;
    }
  };
  for (const [group, value] of Object.entries(tokens)) walk(value, group === 'palette' ? '' : group);
  return flat;
}

/** Resolve aliases para consumidores sem CSS (ex.: relatórios PDF da API). */
export function resolveTokenValues(tokens) {
  const resolved = {};
  const visiting = new Set();
  const resolve = (name) => {
    if (Object.hasOwn(resolved, name)) return resolved[name];
    if (!Object.hasOwn(tokens, name)) throw new Error(`Token inexistente: ${name}`);
    if (visiting.has(name)) throw new Error(`Referência circular no token: ${name}`);
    visiting.add(name);
    const value = tokens[name];
    const alias = typeof value === 'string' && /^var\(--([\w-]+)\)$/.exec(value);
    resolved[name] = alias ? resolve(alias[1]) : value;
    visiting.delete(name);
    return resolved[name];
  };
  Object.keys(tokens).forEach(resolve);
  return resolved;
}
