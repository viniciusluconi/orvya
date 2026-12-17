import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { ICON_PATHS } from '@orvya/ui';
import { NOTICE_ICONS } from '@orvya/shared';

/**
 * Cobertura do catálogo de ícones: todo nome passado a `<Icon name>` (literal, ternário, mapa local
 * como TOAST_ICON ou lista tipada com IconName) precisa existir em ICON_PATHS, senão a tela cai no
 * ícone de fallback.
 */
// Fontes lidos pelo Vite (sem APIs do Node, que não fazem parte dos tipos do app).
const sources: Record<string, string> = {
  ...import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
  ...import.meta.glob<string>(
    ['../../../../packages/ui/src/**/*.{ts,tsx}', '!../../../../packages/ui/src/**/*.test.{ts,tsx}'],
    { query: '?raw', import: 'default', eager: true },
  ),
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
  const path = ts.sys.resolvePath(
    file.startsWith('/src/') ? `${cwd}${file}` : `${cwd}/src/components/${file}`,
  );
  const source = program.getSourceFile(path);
  if (!source) return [];
  let target: ts.Node | undefined;
  const visit = (node: ts.Node) => {
    if (node.pos === expression.pos && node.end === expression.end && node.kind === expression.kind)
      target = node;
    if (!target) ts.forEachChild(node, visit);
  };
  visit(source);
  if (!target) return [];
  const type = program.getTypeChecker().getTypeAtLocation(target);
  const members = type.isUnion() ? type.types : [type];
  if (members.some((t) => !t.isStringLiteral() && !(t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined))))
    return [];
  return members.filter((t): t is ts.StringLiteralType => t.isStringLiteral()).map((t) => t.value);
}

/** Valores que a expressão pode produzir: literais, ternários, `??`, mapas e listas locais. */
const values = (
  node: ts.Expression,
  scope: Map<string, ts.Expression>,
  seen = new Set<string>(),
): string[] => {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text];
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  )
    return values(node.expression, scope, seen);
  if (ts.isConditionalExpression(node))
    return [...values(node.whenTrue, scope, seen), ...values(node.whenFalse, scope, seen)];
  if (
    ts.isBinaryExpression(node) &&
    [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)
  )
    return [...values(node.left, scope, seen), ...values(node.right, scope, seen)];
  if (ts.isObjectLiteralExpression(node))
    return node.properties.flatMap((property) =>
      ts.isPropertyAssignment(property) ? values(property.initializer, scope, seen) : [],
    );
  if (ts.isArrayLiteralExpression(node))
    return node.elements.flatMap((element) => values(element, scope, seen));
  if (ts.isElementAccessExpression(node) || ts.isPropertyAccessExpression(node))
    return values(node.expression, scope, seen);
  if (ts.isIdentifier(node) && scope.has(node.text) && !seen.has(node.text))
    return values(scope.get(node.text)!, scope, new Set(seen).add(node.text));
  return [];
};

/**
 * Nomes de ícone de uma constante tipada com IconName. Em objetos e tuplas mistos (ex.: `{ to: string; icon: IconName }`
 * ou `[IconName, string]`), só entram as posições tipadas como ícone, não os endereços e as classes ao lado.
 */
const typedNames = (type: ts.TypeNode, node: ts.Expression, scope: Map<string, ts.Expression>): string[] => {
  if (!/\bIconName\b/.test(type.getText())) return [];
  if (ts.isParenthesizedTypeNode(type) || ts.isTypeOperatorNode(type))
    return typedNames(type.type, node, scope);
  if (ts.isArrayTypeNode(type) && ts.isArrayLiteralExpression(node))
    return node.elements.flatMap((element) => typedNames(type.elementType, element, scope));
  if (ts.isTupleTypeNode(type) && ts.isArrayLiteralExpression(node))
    return node.elements.flatMap((element, index) =>
      type.elements[index] ? typedNames(type.elements[index], element, scope) : [],
    );
  if (ts.isObjectLiteralExpression(node)) {
    const properties = node.properties.filter(ts.isPropertyAssignment);
    if (ts.isTypeLiteralNode(type))
      return properties.flatMap((property) => {
        const member = type.members
          .filter(ts.isPropertySignature)
          .find((item) => item.name.getText() === property.name.getText());
        return member?.type ? typedNames(member.type, property.initializer, scope) : [];
      });
    if (ts.isTypeReferenceNode(type) && type.typeName.getText() === 'Record' && type.typeArguments?.[1])
      return properties.flatMap((property) =>
        typedNames(type.typeArguments![1], property.initializer, scope),
      );
  }
  return values(node, scope);
};

// Atalhos de @orvya/ui/icons (ChevronDown, CircleCheckIcon…) e o ícone de cada um.
const ADAPTERS = new Map(
  Object.entries(sources)
    .filter(([file]) => file.endsWith('/packages/ui/src/icons.tsx'))
    .flatMap(([, text]) =>
      [...text.matchAll(/^export const (\w+) = icon\('([a-z0-9-]+)'\);$/gm)].map(
        (match) => [match[1], match[2]] as const,
      ),
    ),
);

function collect() {
  const used = new Map<string, Set<string>>();
  const unresolved: string[] = [];
  const add = (name: string, where: string) => {
    used.set(name, (used.get(name) ?? new Set()).add(where));
  };
  for (const [file, text] of Object.entries(sources)) {
    // Os catálogos gerados são definições, não consumidores: os valores dos mapas são traçados SVG (o do app e o
    // dos desenhos do chat do Assistente, de apps/web/scripts/captain-symbols.mjs).
    if (file.endsWith('/packages/ui/src/icon-paths.ts') || file.endsWith('/modules/captain/chat/symbols.ts'))
      continue;
    if (!/\bIcon\b|\bIconName\b/.test(text)) continue;
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const where = (node: ts.Node) =>
      `${file.replace(/^(\.\.\/)+/, '')}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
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
          if (types.every((type) => ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)))
            parameterValues.set(
              prop.name.getText(),
              types
                .map((type) => (type as ts.LiteralTypeNode).literal)
                .map((literal) => (literal as ts.StringLiteral).text),
            );
        }
      }
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        declarations.set(node.name.text, node.initializer);
        // Listas e mapas tipados com IconName contam como nomes usados.
        if (node.type)
          typedNames(node.type, node.initializer, declarations).forEach((name) => add(name, where(node)));
      }
      if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
        const tag = node.tagName.getText();
        if (tag === 'Icon') {
          for (const attribute of node.attributes.properties) {
            if (
              !ts.isJsxAttribute(attribute) ||
              attribute.name.getText() !== 'name' ||
              !attribute.initializer
            )
              continue;
            if (ts.isStringLiteral(attribute.initializer)) add(attribute.initializer.text, where(attribute));
            else if (ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression)
              pending.push({ node: attribute.initializer.expression, at: where(attribute) });
          }
        } else if (ADAPTERS.has(tag)) add(ADAPTERS.get(tag)!, where(node));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    for (const { node, at } of pending) {
      // NoticeInput.icon vem de um enum Zod importado; conferir todos os nomes
      // desse enum em ICON_PATHS em vez de tratar o contrato como expressão livre.
      const noticeIcon =
        file.endsWith('/components/GlobalNoticeBanner.tsx') && node.getText() === 'notice.icon';
      const literals = noticeIcon
        ? Object.keys(NOTICE_ICONS)
        : values(node, declarations).concat(
            ts.isIdentifier(node) ? (parameterValues.get(node.text) ?? []) : [],
          );
      const found = literals.length ? literals : typedValues(file, node);
      found.forEach((name) => add(name, at));
      // Expressão sem literal nem constante local: só é aceita se vier de uma lista tipada com IconName.
      if (!found.length && !/\bIconName\b/.test(text)) unresolved.push(`${at}: ${node.getText()}`);
    }
  }
  return { used, unresolved };
}

describe('catálogo de ícones do app', () => {
  const { used, unresolved } = collect();

  it('encontra os nomes usados no repositório', () => {
    expect(used.size).toBeGreaterThan(50);
    // Literal em ternário e lista tipada com IconName (StyleguidePage) também entram na varredura.
    expect([...used.keys()]).toEqual(expect.arrayContaining(['undo', 'check', 'sliders-h']));
    expect(unresolved).toEqual([]);
  });

  it('cobre todos os nomes passados a <Icon name>', () => {
    const missing = [...used]
      .filter(([name]) => !(name in ICON_PATHS))
      .map(([name, where]) => `${name} (${[...where].join(', ')})`);
    expect(missing).toEqual([]);
  });

  it('usa só desenhos de traço do Lucide, na grade de 24 sem a margem (o WhatsApp segue o logo do FA 4.7 e o ícone captain a marca do Assistente, preenchidos)', () => {
    for (const [name, entry] of Object.entries(ICON_PATHS)) {
      const { viewBox, d } = entry;
      const stroke = 'stroke' in entry && entry.stroke;
      if (name === 'whatsapp') {
        expect(viewBox).toBe('0 128 1536 1536');
        expect(stroke).toBe(false);
      } else if (name === 'captain') {
        // A grade 556 × 556 do glifo do Chatwoot cresceu para caber o brilho (duas estrelas no canto superior direito,
        // desde 17/12/2026): a mesma moldura de CAPTAIN_VIEWBOX em modules/captain/icons.tsx.
        expect(viewBox).toBe('0 -84 640 640');
        expect(stroke).toBe(false);
      } else {
        expect(viewBox, name).toBe('1 1 22 22');
        expect(stroke, name).toBe(true);
      }
      expect(d, name).toMatch(/^[Mm][MmLlHhVvCcSsQqTtAaZz0-9 .,+-]+$/);
    }
  });
});
