import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { ICONS, LUCIDE_ICONS } from '@orvya/ui';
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

describe('mapa de ícones Lucide', () => {
  const { used, unresolved } = collect();

  it('encontra os nomes usados no repositório', () => {
    expect(used.size).toBeGreaterThan(50);
    // Literal em ternário e lista tipada com IconName (StyleguidePage) também entram na varredura.
    expect([...used.keys()]).toEqual(expect.arrayContaining(['undo', 'check', 'tune']));
    expect(unresolved).toEqual([]);
  });

  it('cobre todos os nomes passados a <Icon name>', () => {
    const missing = [...used].filter(([name]) => !(name in ICONS)).map(([name, where]) => `${name} (${[...where].join(', ')})`);
    expect(missing).toEqual([]);
  });

  it('aponta cada nome semântico para um ícone existente do Lucide 1.72.0', () => {
    const drawn = (name: string) => (LUCIDE_ICONS as Record<string, { displayName?: string; $$typeof?: symbol }>)[name];
    for (const [name, symbol] of Object.entries(ICONS)) expect(symbol in LUCIDE_ICONS, name).toBe(true);
    for (const name of Object.keys(LUCIDE_ICONS)) {
      expect(drawn(name)?.$$typeof, name).toBeDefined();
      expect(drawn(name)?.displayName, name).toMatch(/^[A-Z][A-Za-z0-9]*$/);
    }
    expect(drawn('add')?.displayName).toBe('Plus');
    expect(drawn('close')?.displayName).toBe('X');
    expect(drawn('keyboard_arrow_down')?.displayName).toBe('ChevronDown');
    expect(drawn('person')?.displayName).toBe('User');
    expect(drawn('notifications')?.displayName).toBe('Bell');
  });

  it('o app usa o lucide-react 1.72.0, sem a fonte do Font Awesome', () => {
    const cwd = ts.sys.getCurrentDirectory();
    const ui = JSON.parse(ts.sys.readFile(`${cwd}/../../packages/ui/package.json`)!);
    expect(ui.dependencies['lucide-react']).toBe('1.72.0');
    const css = ts.sys.readFile(`${cwd}/../../packages/ui/icons.css`)!;
    expect(css).not.toMatch(/@font-face|Font Awesome/);
  });
});
