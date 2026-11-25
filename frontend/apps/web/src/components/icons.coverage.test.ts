import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { ICON_GRID, ICON_PATHS, ICON_PATHS_FILLED } from '@orvya/ui';
import { ALWAYS_SOLID } from '@orvya/ui/icons';
import { NOTICE_ICONS } from '@orvya/shared';

/**
 * Cobertura do catálogo de ícones: todo nome passado a `<Icon name>` (literal, ternário, mapa local
 * como TOAST_ICON ou lista tipada com IconName) precisa existir em ICON_PATHS, senão a tela cai no
 * ícone de fallback.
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

// Atalhos de @orvya/ui/icons (ChevronDown, CircleCheckIcon…) e o ícone de cada um.
const ADAPTERS = new Map(Object.entries(sources).filter(([file]) => file.endsWith('/packages/ui/src/icons.tsx'))
  .flatMap(([, text]) => [...text.matchAll(/^export const (\w+) = icon\('([a-z0-9-]+)'\);$/gm)].map((match) => [match[1], match[2]] as const)));

function collect() {
  const used = new Map<string, Set<string>>();
  // Nomes exibidos com `filled`, que precisam do desenho cheio em ICON_PATHS_FILLED.
  const filled = new Map<string, Set<string>>();
  const unresolved: string[] = [];
  const add = (name: string, where: string, isFilled = false) => {
    used.set(name, (used.get(name) ?? new Set()).add(where));
    if (isFilled) filled.set(name, (filled.get(name) ?? new Set()).add(where));
  };
  for (const [file, text] of Object.entries(sources)) {
    if (!/\bIcon\b|\bIconName\b|\bfilled\b/.test(text)) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const where = (node: ts.Node) => `${file.replace(/^(\.\.\/)+/, '')}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
    const declarations = new Map<string, ts.Expression>();
    const parameterValues = new Map<string, string[]>();
    const pending: { node: ts.Expression; at: string; isFilled: boolean }[] = [];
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
      if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
        const tag = node.tagName.getText();
        // `filled`, `filled={cond}` ou `filled={true}` pedem o desenho cheio; só `filled={false}` dispensa.
        const isFilled = node.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText() === 'filled'
          && !(attribute.initializer && ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression?.kind === ts.SyntaxKind.FalseKeyword));
        if (tag === 'Icon') {
          for (const attribute of node.attributes.properties) {
            if (!ts.isJsxAttribute(attribute) || attribute.name.getText() !== 'name' || !attribute.initializer) continue;
            if (ts.isStringLiteral(attribute.initializer)) add(attribute.initializer.text, where(attribute), isFilled);
            else if (ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression) pending.push({ node: attribute.initializer.expression, at: where(attribute), isFilled });
          }
        } else if (isFilled && ADAPTERS.has(tag)) add(ADAPTERS.get(tag)!, where(node), true);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    for (const { node, at, isFilled } of pending) {
      // NoticeInput.icon vem de um enum Zod importado; conferir todos os nomes
      // desse enum em ICON_PATHS em vez de tratar o contrato como expressão livre.
      const noticeIcon = file.endsWith('/components/GlobalNoticeBanner.tsx') && node.getText() === 'notice.icon';
      const literals = noticeIcon ? Object.keys(NOTICE_ICONS) : values(node, declarations).concat(ts.isIdentifier(node) ? parameterValues.get(node.text) ?? [] : []);
      const found = literals.length ? literals : typedValues(file, node);
      found.forEach((name) => add(name, at, isFilled));
      // Expressão sem literal nem constante local: só é aceita se vier de uma lista tipada com IconName.
      if (!found.length && !/\bIconName\b/.test(text)) unresolved.push(`${at}: ${node.getText()}`);
    }
  }
  return { used, filled, unresolved };
}

describe('catálogo de ícones do app', () => {
  const { used, filled, unresolved } = collect();

  it('encontra os nomes usados no repositório', () => {
    expect(used.size).toBeGreaterThan(50);
    // Literal em ternário e lista tipada com IconName (StyleguidePage) também entram na varredura.
    expect([...used.keys()]).toEqual(expect.arrayContaining(['undo', 'check', 'sliders-h']));
    expect(unresolved).toEqual([]);
  });

  it('cobre todos os nomes passados a <Icon name>', () => {
    const missing = [...used].filter(([name]) => !(name in ICON_PATHS)).map(([name, where]) => `${name} (${[...where].join(', ')})`);
    expect(missing).toEqual([]);
  });

  it('tem o desenho cheio de todo ícone exibido com filled', () => {
    const missing = [...filled].filter(([name]) => !(name in ICON_PATHS_FILLED)).map(([name, where]) => `${name} (${[...where].join(', ')})`);
    expect(missing).toEqual([]);
    // Literais, ternários e atalhos (como CircleCheckIcon filled nos toasts) entram na varredura.
    expect([...filled.keys()]).toEqual(expect.arrayContaining(['star', 'star-half-alt', 'thumbs-up', 'check-circle', 'info-circle']));
    for (const name of Object.keys(ICON_PATHS_FILLED)) expect(name in ICON_PATHS, name).toBe(true);
    // Os sempre cheios (X, check e reticências verticais) têm o desenho do pacote Solid.
    expect([...ALWAYS_SOLID]).toEqual(expect.arrayContaining(['times', 'check', 'ellipsis-v']));
    for (const name of ALWAYS_SOLID) expect(name in ICON_PATHS_FILLED, name).toBe(true);
  });

  it('guarda cada desenho na grade quadrada de 640, como o gerador converte', () => {
    expect(ICON_GRID).toBe(640);
    // Nomes dos arquivos dos pacotes (com ph- no Phosphor e fl- no Fluent) e desenhos convertidos por
    // packages/ui/scripts/icons.mjs: só M, l, h, v, c, s, q, a e z, com uma casa decimal.
    for (const [name, d] of [...Object.entries(ICON_PATHS), ...Object.entries(ICON_PATHS_FILLED)]) {
      expect(name).toMatch(/^(?:ph-|fl-)?[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(d, name).toMatch(/^M[Mlhvcsqaz0-9 .-]+$/);
      expect(d, name).not.toMatch(/\.\d{2}/);
    }
    // Na escala original (512 de altura) e centrado na caixa: o "+" de 384 de largura vai de 136 a 504.
    expect(ICON_PATHS.plus).toBe('M504 296c4.4 0 8 3.6 8 8v32c0 4.4-3.6 8-8 8h-160v160c0 4.4-3.6 8-8 8h-32c-4.4 0-8-3.6-8-8v-160h-160c-4.4 0-8-3.6-8-8v-32c0-4.4 3.6-8 8-8h160v-160c0-4.4 3.6-8 8-8h32c4.4 0 8 3.6 8 8v160h160z');
    expect(ICON_PATHS['angle-down']).toBe('M311.5 390.9l-116-117.8c-4.7-4.7-4.7-12.3 0-17l7.1-7.1c4.7-4.7 12.3-4.7 17 0l100.4 102.3 100.4-102.2c4.7-4.7 12.3-4.7 17 0l7.1 7.1c4.7 4.7 4.7 12.3 0 17l-116 117.8c-4.7 4.6-12.3 4.6-17-0.1z');
  });

  it('desenha os ícones em SVG embutido, sem lucide-react nem fonte de ícones', () => {
    const cwd = ts.sys.getCurrentDirectory();
    const ui = JSON.parse(ts.sys.readFile(`${cwd}/../../packages/ui/package.json`)!);
    expect(ui.dependencies['lucide-react']).toBeUndefined();
    const css = ts.sys.readFile(`${cwd}/../../packages/ui/icons.css`)!;
    expect(css).not.toMatch(/@font-face/);
  });
});
