import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { ICONS, MATERIAL_SYMBOLS, MATERIAL_SYMBOLS_FILLED, MATERIAL_SYMBOLS_SOURCE } from '@orvya/ui';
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
  // Nomes exibidos com `filled`, que precisam da variante preenchida (FILL 1) do símbolo.
  const filled = new Map<string, Set<string>>();
  const unresolved: string[] = [];
  const add = (name: string, where: string, isFilled = false) => {
    used.set(name, (used.get(name) ?? new Set()).add(where));
    if (isFilled) filled.set(name, (filled.get(name) ?? new Set()).add(where));
  };
  for (const [file, text] of Object.entries(sources)) {
    if (!/\bIcon\b|\bIconName\b/.test(text)) continue;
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
      if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText() === 'Icon') {
        // `filled`, `filled={cond}` ou `filled={true}` pedem a variante preenchida; só `filled={false}` dispensa.
        const isFilled = node.attributes.properties.some((attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText() === 'filled'
          && !(attribute.initializer && ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression?.kind === ts.SyntaxKind.FalseKeyword));
        for (const attribute of node.attributes.properties) {
          if (!ts.isJsxAttribute(attribute) || attribute.name.getText() !== 'name' || !attribute.initializer) continue;
          if (ts.isStringLiteral(attribute.initializer)) add(attribute.initializer.text, where(attribute), isFilled);
          else if (ts.isJsxExpression(attribute.initializer) && attribute.initializer.expression) pending.push({ node: attribute.initializer.expression, at: where(attribute), isFilled });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    for (const { node, at, isFilled } of pending) {
      // NoticeInput.icon vem de um enum Zod importado; conferir todos os nomes
      // desse enum em ICONS em vez de tratar o contrato como expressão livre.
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

describe('mapa de ícones Material Symbols Rounded', () => {
  const { used, filled, unresolved } = collect();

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

  it('aponta cada nome para um símbolo do catálogo, no Material Symbols Rounded de tamanho óptico 24', () => {
    for (const [name, symbol] of Object.entries(ICONS)) expect(symbol in MATERIAL_SYMBOLS, name).toBe(true);
    // Desenhos compactados pelo gerador: coordenadas inteiras da grade de 960, só com os comandos M, L, H, V, Q, T e Z.
    for (const [name, d] of [...Object.entries(MATERIAL_SYMBOLS), ...Object.entries(MATERIAL_SYMBOLS_FILLED)]) expect(d, name).toMatch(/^[Mm][MmLlHhVvQqTtZz0-9 -]+$/);
    expect(MATERIAL_SYMBOLS_SOURCE).toMatchObject({ family: 'Material Symbols Rounded', axes: { FILL: 0, wght: 200, GRAD: 200, opsz: 24 }, exceptions: { close: { wght: 400, GRAD: 0 }, search: { wght: 600, GRAD: 0 } } });
    expect(MATERIAL_SYMBOLS_SOURCE.version).toMatch(/^v\d+$/);
    // Tamanho óptico 24 (o padrão), e não o 20, de traço fino e glifo pequeno nos 16–20 px da interface, nem o 48 dos
    // pacotes npm. Com o peso 200 e o GRAD 200 (desde 25/11/2026), o traço do "+" tem 66 unidades da grade de 960 (de
    // -448 a -514) e as pontas continuam arredondadas (q).
    expect(MATERIAL_SYMBOLS.add).toBe('M447-448H241q-13 0-23-10T208-481q0-14 10-23Q228-514 241-514h206v-206q0-13 10-23t23-10q14 0 23 10Q513-733 513-720v206h206q14 0 23 10t10 23q0 14-10 23Q733-448 719-448H513v206q0 14-10 23T480-209q-14 0-23-10Q447-228 447-242v-206Z');
    expect(MATERIAL_SYMBOLS.keyboard_arrow_down).toBe('M464-375q-7-3-15-10L270-565q-10-9-10-23-1-13 10-23 10-11 23-11 13 0 23 11L481-446l165-165q9-10 23-10 13-1 23 10 11 10 11 23 0 13-11 23L513-385q-8 7-15 10-8 3-17 3t-17-3Z');
  });

  it('tem a variante preenchida de todo ícone exibido com filled', () => {
    const missing = [...filled].filter(([name]) => !((ICONS as Record<string, string>)[name] in MATERIAL_SYMBOLS_FILLED)).map(([name, where]) => `${name} (${[...where].join(', ')})`);
    expect(missing).toEqual([]);
    expect([...filled.keys()]).toEqual(expect.arrayContaining(['star', 'star_half']));
    for (const name of Object.keys(ICONS).filter((name) => name.endsWith('_filled'))) expect(ICONS[name as keyof typeof ICONS] in MATERIAL_SYMBOLS_FILLED, name).toBe(true);
  });

  it('desenha os ícones em SVG embutido, sem lucide-react nem fonte de ícones', () => {
    const cwd = ts.sys.getCurrentDirectory();
    const ui = JSON.parse(ts.sys.readFile(`${cwd}/../../packages/ui/package.json`)!);
    expect(ui.dependencies['lucide-react']).toBeUndefined();
    const css = ts.sys.readFile(`${cwd}/../../packages/ui/icons.css`)!;
    expect(css).not.toMatch(/@font-face|Font Awesome/);
  });
});
