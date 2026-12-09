// design-sync: stages a "published-like" build of @orvya/ui for the converter.
//
// @orvya/ui ships only TypeScript source (package.json main -> src/index.ts, no
// build script, no .d.ts). The design-sync converter needs a package dir whose
// package.json names a JS entry + a .d.ts tree. This script produces exactly that
// in packages/ui/.ds-dist/ without touching the package's own files:
//   .ds-dist/package.json      {name, version, module, types}
//   .ds-dist/index.mjs         re-exports ../src/index.ts (esbuild bundles the TS)
//   .ds-dist/types/**.d.ts     tsc --emitDeclarationOnly of src/, with the
//                              @orvya/ui/* self-aliases rewritten to relative paths
// Run from frontend/: node .design-sync/build-dist.mjs
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkgDir = join(root, 'packages/ui');
const out = join(pkgDir, '.ds-dist');
const types = join(out, 'types');

rmSync(out, { recursive: true, force: true });
mkdirSync(types, { recursive: true });

const tsc = join(root, 'node_modules/typescript/bin/tsc');
// Radix sub-packages (@radix-ui/react-*) are only reachable through the radix-ui
// meta package under pnpm, so tsc can't name an *inferred* type that references
// them (TS2742) and silently drops that whole file's .d.ts (Form.d.ts). So
// declarations are emitted from a staged copy of src/ (.ds-dist/dts-src/) in
// which every `export const X = forwardRef<Ref, Props>(` gets an explicit
// annotation - the type is unchanged, it's just spelled out. The JS entry still
// bundles the real, unmodified src/.
const stagedSrc = join(out, 'dts-src');
cpSync(join(pkgDir, 'src'), stagedSrc, { recursive: true });
const FWD = /export const (\w+) = forwardRef<\n[ \t]+([\w.]+),\n[ \t]+([^\n]+)\n>\(/g;
const walkSrc = (d) =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walkSrc(p) : [p];
  });
for (const f of walkSrc(stagedSrc).filter((p) => /\.tsx?$/.test(p))) {
  const s = readFileSync(f, 'utf8');
  const next = s.replace(
    FWD,
    (m, name, ref, props) =>
      `export const ${name}: import('react').ForwardRefExoticComponent<Omit<${props.trim()}, 'ref'> & import('react').RefAttributes<${ref}>> = forwardRef<${ref}, ${props.trim()}>(`,
  );
  if (next !== s) writeFileSync(f, next);
}
const baseTs = JSON.parse(readFileSync(join(pkgDir, 'tsconfig.json'), 'utf8'));
writeFileSync(
  join(out, 'tsconfig.json'),
  JSON.stringify(
    {
      extends: '../tsconfig.json',
      compilerOptions: {
        baseUrl: '.',
        paths: Object.fromEntries(
          Object.entries(baseTs.compilerOptions.paths).map(([k, v]) => [
            k,
            v.map((p) => p.replace(/^src\//, 'dts-src/').replace(/^src$/, 'dts-src')),
          ]),
        ),
      },
      include: ['dts-src'],
    },
    null,
    2,
  ),
);
try {
  execFileSync(
    process.execPath,
    [
      tsc,
      '-p',
      join(out, 'tsconfig.json'),
      '--noEmit',
      'false',
      '--declaration',
      '--emitDeclarationOnly',
      '--noUnusedLocals',
      'false',
      '--noUnusedParameters',
      'false',
      '--rootDir',
      stagedSrc,
      '--outDir',
      types,
    ],
    { stdio: 'pipe' },
  );
} catch (e) {
  // Type errors don't stop declaration emit; report them and continue.
  process.stderr.write(String(e.stdout ?? '') + String(e.stderr ?? ''));
}

// Self-aliases (tsconfig paths) -> relative specifiers so the .d.ts tree resolves standalone.
const alias = [
  [/^@orvya\/ui\/icons$/, 'icons'],
  [/^@orvya\/ui\/(shadcn|lib|hooks|components)\/(.+)$/, '$1/$2'],
  [/^@orvya\/ui\/(shadcn|lib|hooks|components)$/, '$1'],
];
const walk = (d) =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
let files = 0;
for (const f of walk(types).filter((p) => p.endsWith('.d.ts'))) {
  const src = readFileSync(f, 'utf8');
  const next = src.replace(/(from\s+|import\(\s*)(['"])(@orvya\/ui\/[^'"]+)\2/g, (m, pre, q, spec) => {
    for (const [rx, to] of alias) {
      if (!rx.test(spec)) continue;
      let rel = relative(dirname(f), join(types, spec.replace(rx, to)))
        .split('\\')
        .join('/');
      if (!rel.startsWith('.')) rel = './' + rel;
      return `${pre}${q}${rel}${q}`;
    }
    return m;
  });
  if (next !== src) writeFileSync(f, next);
  files++;
}

const pj = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
writeFileSync(
  join(out, 'package.json'),
  JSON.stringify(
    {
      name: pj.name,
      version: pj.version,
      private: true,
      type: 'module',
      module: 'index.mjs',
      types: 'types/index.d.ts',
    },
    null,
    2,
  ) + '\n',
);
writeFileSync(join(out, 'index.mjs'), "export * from '../src/index.ts';\n");
console.error(`build-dist: ${files} .d.ts files -> ${relative(root, out)}`);

// Picker groups. The converter derives a component's group from its source
// file's directory; @orvya/ui keeps every composition flat in src/components/,
// so each grouped component's source file is copied (unchanged) into
// .ds-dist/src-groups/<group>/ and pinned there via cfg.componentSrcMap
// (cfg.srcDir = "src-groups"). Keep this map and the config's componentSrcMap
// in sync: `node .design-sync/build-dist.mjs --print-src-map` prints the map.
export const GROUPS = {
  actions: ['Button', 'IconButton', 'Icon'],
  forms: [
    'Field',
    'TextInput',
    'PasswordInput',
    'ColorInput',
    'Textarea',
    'SearchField',
    'Select',
    'Checkbox',
    'Radio',
    'RadioGroup',
    'Switch',
    'Segmented',
    'FormRow',
    'FormStack',
    'FormErrorSummary',
    'MaskedInput',
    'MoneyInput',
    'DateInput',
    'TimeInput',
    'Autocomplete',
    'MultiAutocomplete',
    'SearchableSelect',
    'MultiSelectFilter',
    'SearchBox',
    'MiniCalendar',
    'RepeatableRows',
  ],
  layout: ['Card', 'Section', 'PageHeader', 'Toolbar', 'Disclosure', 'DescriptionList', 'Kpi', 'KpiRow'],
  navigation: ['Tabs', 'TabPanel', 'Pagination', 'SecondarySidebar'],
  feedback: ['FeedbackProvider', 'Banner', 'EmptyState', 'ErrorState', 'ProgressBar', 'Spinner', 'Skeleton'],
  'data-display': [
    'Table',
    'TableSurface',
    'TableCount',
    'BulkBar',
    'Sub',
    'Chip',
    'Badge',
    'Counter',
    'Avatar',
  ],
  overlays: ['Modal', 'Panel', 'Popover', 'Dropdown', 'FilterPanel', 'FilterSection', 'Tooltip'],
  'rich-text': ['RichTextEditor', 'RichTextView', 'FileDrop', 'MentionInput', 'MentionText'],
  engagement: ['AddLink'],
  brand: ['Illustration', 'Logo'],
};
const compDir = join(pkgDir, 'src/components');
const fileOf = (name) =>
  readdirSync(compDir).find(
    (f) =>
      /\.tsx$/.test(f) &&
      new RegExp(`^export (const|function|class) ${name}\\b`, 'm').test(
        readFileSync(join(compDir, f), 'utf8'),
      ),
  );
const srcMap = {};
for (const [group, names] of Object.entries(GROUPS)) {
  for (const name of names) {
    const f = fileOf(name);
    if (!f) {
      console.error(`build-dist: ! ${name} not found in src/components`);
      continue;
    }
    mkdirSync(join(out, 'src-groups', group), { recursive: true });
    cpSync(join(compDir, f), join(out, 'src-groups', group, f));
    srcMap[name] = `src-groups/${group}/${f}`;
  }
}
if (process.argv.includes('--print-src-map')) console.log(JSON.stringify(srcMap, null, 2));
