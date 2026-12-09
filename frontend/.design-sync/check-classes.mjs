// design-sync: lists className= classes used in .design-sync/previews/*.tsx that are missing from the compiled CSS.
// Usage (from frontend/): node .design-sync/check-classes.mjs ds-bundle/_ds_bundle.css .design-sync/previews
import { readFileSync, readdirSync } from 'node:fs';
const css = readFileSync(process.argv[2], 'utf8');
const dir = process.argv[3];
const esc = (c) => c.replace(/[^a-zA-Z0-9_-]/g, (m) => '\\' + m);
const classes = new Set();
for (const f of readdirSync(dir).filter((f) => f.endsWith('.tsx'))) {
  const s = readFileSync(`${dir}/${f}`, 'utf8');
  for (const m of s.matchAll(/(?:className=|const (?:th|td|tr) = )["'`]([^"'`]+)["'`]/g))
    for (const c of m[1].split(/\s+/)) if (c && !c.includes('${')) classes.add(c);
}
const missing = [...classes].filter((c) => !css.includes('.' + esc(c)));
console.log(missing.join('\n') || 'all present');
