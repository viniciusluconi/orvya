import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { FA_ICONS, ICONS, type FaGlyph } from '@orvya/ui';
import { NOTICE_ICONS } from '@orvya/shared';

/**
 * Cobertura do mapa de ícones: todo nome passado a `<Icon name>` (literal, ternário, mapa local
 * como TOAST_ICON ou lista tipada com IconName) precisa existir em ICONS, senão a tela cai no ícone
 * de fallback.
 */
// Fontes lidos pelo Vite (sem APIs do Node, que não fazem parte dos tipos do app).
const sources: Record<string, string> = {
  ...import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob<string>(['../../../../packages/ui/src/**/*.{ts,tsx}', '!../../../../packages/ui/src/**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true }),
};

// Props com uniões finitas e contratos importados (ex.: NoticeInput.icon) não
// têm inicializador local. Resolva seus valores pelo compilador, sem dispensar
// a verificação de que cada nome existe no mapa de ícones.
let program: ts.Program | undefined;
function typedValues(file: string, expression: ts.Expression): string[] {
  const cwd = ts.sys.getCurrentDirectory();
  if (!program) {
    const config = ts.readConfigFile(`${cwd}/tsconfig.json`, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, cwd);
    program = ts.createProgram(parsed.fileNames, parsed.options);
  }
  const path = ts.sys.resolvePath(file.startsWith('/src/') ? `${cwd}${file}` : `${cwd}/src/components/${file}`);
  const source = program.getSourceFile(path);
  if (!source) return [];
  let target: ts.Node | undefined;
  const visit = (node: ts.Node) => {
    if (node.pos === expression.pos && node.end === expression.end && node.kind === expression.kind) target = node;
    if (!target) ts.forEachChild(node, visit);
  };
  visit(source);
  if (!target) return [];
  const type = program.getTypeChecker().getTypeAtLocation(target);
  const members = type.isUnion() ? type.types : [type];
  if (members.some(t => !t.isStringLiteral() && !(t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)))) return [];
  return members.filter((t): t is ts.StringLiteralType => t.isStringLiteral()).map(t => t.value);
}

/** Valores que a expressão pode produzir: literais, ternários, `??`, mapas e listas locais. */
const values = (node: ts.Expression, scope: Map<string, ts.Expression>, seen = new Set<string>()): string[] => {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) return values(node.expression, scope, seen);
  if (ts.isConditionalExpression(node)) return [...values(node.whenTrue, scope, seen), ...values(node.whenFalse, scope, seen)];
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) return [...values(node.left, scope, seen), ...values(node.right, scope, seen)];
  if (ts.isObjectLiteralExpression(node)) return node.properties.flatMap((property) => (ts.isPropertyAssignment(property) ? values(property.initializer, scope, seen) : []));
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((element) => values(element, scope, seen));
  if (ts.isElementAccessExpression(node) || ts.isPropertyAccessExpression(node)) return values(node.expression, scope, seen);
  if (ts.isIdentifier(node) && scope.has(node.text) && !seen.has(node.text)) return values(scope.get(node.text)!, scope, new Set(seen).add(node.text));
  return [];
};

function collect() {
  const used = new Map<string, Set<string>>();
  const unresolved: string[] = [];
  const add = (name: string, where: string) => used.set(name, (used.get(name) ?? new Set()).add(where));
  for (const [file, text] of Object.entries(sources)) {
    if (!/\bIcon\b|\bIconName\b/.test(text)) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const where = (node: ts.Node) => `${file.replace(/^(\.\.\/)+/, '')}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
    const declarations = new Map<string, ts.Expression>();
    const parameterValues = new Map<string, string[]>();
    const pending: { node: ts.Expression; at: string }[] = [];
    const visit = (node: ts.Node) => {
      // Props com união literal são contratos fechados, mesmo sem uma variável
      // inicializada no corpo do componente (ex.: icon?: 'edit' | 'add').
      if (ts.isParameter(node) && node.type && ts.isTypeLiteralNode(node.type)) {
        for (const prop of node.type.members) {
          if (!ts.isPropertySignature(prop) || !prop.type || !prop.name) continue;
          const types = ts.isUnionTypeNode(prop.type) ? prop.type.types : [prop.type];
          if (types.every(type => ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)))
            parameterValues.set(prop.name.getText(), types.map(type => (type as ts.LiteralTypeNode).literal).map(literal => (literal as ts.StringLiteral).text));
        }
      }
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        declarations.set(node.name.text, node.initializer);
        // Listas e mapas tipados com IconName contam como nomes usados.
        if (node.type && /\bIconName\b/.test(node.type.getText())) values(node.initializer, declarations).forEach((name) => add(name, where(node)));
      }
      if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText() === 'Icon') {
        for (const attribute of node.attributes.properties) {
          if (!ts.isJsxAttribute(attribute) || attribute.name.getText() !== 'name' || !attribute.initializer) continue;
          if (ts.isStringLiteral(attribute.initializer)) add(attribute.initializer.text, where(attribute));
          else if (ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression) pending.push({ node: attribute.initializer.expression, at: where(attribute) });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    for (const { node, at } of pending) {
      // NoticeInput.icon vem de um enum Zod importado; conferir todos os nomes
      // desse enum em ICONS em vez de tratar o contrato como expressão livre.
      const noticeIcon = file.endsWith('/components/GlobalNoticeBanner.tsx') && node.getText() === 'notice.icon';
      const literals = noticeIcon ? Object.keys(NOTICE_ICONS) : values(node, declarations).concat(ts.isIdentifier(node) ? parameterValues.get(node.text) ?? [] : []);
      const found = literals.length ? literals : typedValues(file, node);
      found.forEach((name) => add(name, at));
      // Expressão sem literal nem constante local: só é aceita se vier de uma lista tipada com IconName.
      if (!found.length && !/\bIconName\b/.test(text)) unresolved.push(`${at}: ${node.getText()}`);
    }
  }
  return { used, unresolved };
}

describe('mapa de ícones Font Awesome', () => {
  const { used, unresolved } = collect();

  it('encontra os nomes usados no repositório', () => {
    expect(used.size).toBeGreaterThan(50);
    // Literal em ternário e lista tipada com IconName (StyleguidePage) também entram na varredura.
    expect([...used.keys()]).toEqual(expect.arrayContaining(['undo', 'check', 'tune']));
    expect(unresolved).toEqual([]);
  });

  it('cobre todos os nomes passados a <Icon name>', () => {
    // `chart_simple` não está no mapa: o próprio `Icon` desenha o SVG do Font Awesome 6 (ver `IconName`).
    const drawnByIcon = new Set(['chart_simple']);
    const missing = [...used].filter(([name]) => !(name in ICONS) && !drawnByIcon.has(name)).map(([name, where]) => `${name} (${[...where].join(', ')})`);
    expect(missing).toEqual([]);
  });

  it('usa somente nomes, caracteres e estilos presentes no Font Awesome Free 5.15.4', () => {
    const root = `${ts.sys.getCurrentDirectory()}/../../packages/ui/node_modules/@fortawesome/fontawesome-free`;
    const manifest = JSON.parse(ts.sys.readFile(`${root}/package.json`)!);
    expect(manifest.version).toBe('5.15.4');
    // Metadados oficiais (icons.yml): nome → unicode e estilos disponíveis.
    const yml = ts.sys.readFile(`${root}/metadata/icons.yml`)!;
    const catalog = new Map<string, { char: string; styles: string[] }>();
    for (const [, name, body] of yml.matchAll(/^([a-z0-9-]+):\n((?:[ ]+.*\n?)+)/gm)) {
      const unicode = body.match(/^  unicode: '?([0-9a-f]+)'?/m)?.[1];
      const styles = body.match(/^  styles:\n((?:    - .*\n?)+)/m)?.[1].match(/- (\w+)/g)?.map(style => style.slice(2)) ?? [];
      if (unicode) catalog.set(name, { char: String.fromCodePoint(parseInt(unicode, 16)), styles });
    }
    expect(catalog.size).toBeGreaterThan(1000);
    for (const [name, symbol] of Object.entries(ICONS)) expect(symbol in FA_ICONS, name).toBe(true);
    for (const [name, glyph] of Object.entries(FA_ICONS) as [string, FaGlyph][]) {
      const official = catalog.get(glyph.name);
      expect(official, `${name}: ${glyph.name}`).toBeDefined();
      expect(official!.char, name).toBe(glyph.char);
      expect(official!.styles, name).toContain(glyph.style);
      // Regular sempre que existir, exceto chevrons, "fechar" e as variantes preenchidas (`*_filled`), que ficam em Solid.
      const solidOnly = /^(angle|chevron|caret)-/.test(glyph.name) || glyph.name === 'times' || name.endsWith('_filled');
      expect(glyph.style, name).toBe(!solidOnly && official!.styles.includes('regular') ? 'regular' : 'solid');
    }
    expect(FA_ICONS.add).toMatchObject({ name: 'plus', style: 'solid' });
    expect(FA_ICONS.close).toMatchObject({ name: 'times', style: 'solid' });
    expect(FA_ICONS.keyboard_arrow_down).toMatchObject({ name: 'angle-down', style: 'solid' });
    expect(FA_ICONS.person).toMatchObject({ name: 'user', style: 'regular' });
    expect(FA_ICONS.notifications).toMatchObject({ name: 'bell', style: 'regular' });
  });

  it('o app usa a 5.15.4 (Regular e Solid) e o site segue com a 3.2.1', () => {
    const cwd = ts.sys.getCurrentDirectory();
    const ui = JSON.parse(ts.sys.readFile(`${cwd}/../../packages/ui/package.json`)!);
    expect(ui.dependencies['@fortawesome/fontawesome-free']).toBe('5.15.4');
    // No monorepo original o site fica em apps/website; neste repositório, em website/ na raiz (fora de frontend/).
    const siteDir = [`${cwd}/../website`, `${cwd}/../../../website`].find(dir => ts.sys.fileExists(`${dir}/package.json`));
    if (!siteDir) return; // contêiner que monta só frontend/: o site não está visível
    const site = JSON.parse(ts.sys.readFile(`${siteDir}/package.json`)!);
    expect(site.dependencies['font-awesome']).toBe('3.2.1');
    const app = ts.sys.readFile(`${cwd}/../../packages/ui/fontawesome.css`)!;
    expect(app.match(/@font-face/g)).toHaveLength(2);
    expect(app).toContain("'Font Awesome 5 Free'");
    expect(app).toContain('fa-regular-400.woff2');
    expect(app).toContain('fa-solid-900.woff2');
    expect(app).not.toMatch(/fa-brands|fontawesome-webfont/);
    const siteCss = ts.sys.readFile(`${siteDir}/public/icons.css`)!;
    expect(siteCss).toContain('3.2.1');
  });
});
