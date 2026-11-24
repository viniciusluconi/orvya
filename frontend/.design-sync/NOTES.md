# design-sync — notas do repo (Orvya, frontend/)

Projeto Claude Design: "Orvya UI" (`projectId` em config.json). Shape: package (não há Storybook).

## Como o build funciona aqui (ler antes de re-sincronizar)

- `@orvya/ui` não tem build nem `.d.ts`: `package.json` aponta `main` para `src/index.ts`. `cfg.buildCmd` gera um "dist" falso em `packages/ui/.ds-dist/` (descartável; nunca commitar):
  1. `node .design-sync/build-dist.mjs`: `tsc --emitDeclarationOnly` sobre uma CÓPIA de `src/` (`.ds-dist/dts-src/`), `package.json` sintético e `index.mjs` re-exportando o `src/` real.
  2. `node .design-sync/build-css.mjs`: compila o CSS real do app (Vite + `@tailwindcss/vite`, raiz `apps/web`, `shadcn.css` + `global.css`) para `.ds-dist/css/ds.css` (= `cfg.cssEntry`). **Rode depois do passo 1**, porque o build-dist apaga `.ds-dist/` inteiro.
- Depois do conversor (`package-build.mjs` ou `resync.mjs`), **sempre** rode `node .design-sync/build-foundations.mjs ./ds-bundle`. Ele gera `tokens/` (identity.css, layout.css, theme.css) e os 3 cards de fundação (`components/foundations/{Colors,Typography,Spacing}`), que o conversor não produz e cuja pasta ele apaga a cada build.
- Comando do conversor: `--node-modules packages/ui/node_modules` (o `react` resolve ali). `cfg.entry` aponta para `.ds-dist/index.mjs`.
- O caminho de pnpm exigiu `COREPACK_ENABLE_STRICT=0 pnpm install --frozen-lockfile`.
- Playwright: o cache tem chromium-1248, que bate com `playwright@1.64.1`. Instale essa versão em `.ds-sync/` com `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`.
- O conjunto durável (vai para o git) é `.design-sync/{config.json,NOTES.md,conventions.md,previews/,build-*.mjs,check-classes.mjs}`. O `.design-sync/.cache/` e os diretórios gerados (`packages/ui/.ds-dist/`, `.ds-sync/`, `ds-bundle/`) ficam fora.
- **Re-sync com âncora:** `DesignSync(get_file, "_ds_sync.json")` devolve o conteúdo só na conversa, sem salvá-lo em disco. Grave-o em `.design-sync/.cache/remote-sync.json` e rode `resync.mjs --remote .design-sync/.cache/remote-sync.json`. O campo `anchor: "ok"` do veredito e uma lista `unchanged` coerente confirmam que a cópia está íntegra.
- **Validação depois do build-foundations:** `package-validate.mjs` acusa `✗ count mismatch: 77 previews vs 74 components` (exit 1), porque os 3 cards de fundação ficam em `components/` sem `.jsx`. É esperado: o portão de validação é o validate do driver (que roda antes do build-foundations) mais o render check (77/77 limpo). O manifesto do app confirmou 77 cards e 74 componentes.

## Por que cada truque existe

- **Cópia de src/ com anotação explícita de `forwardRef`:** sob pnpm, os sub-pacotes `@radix-ui/react-*` só são alcançáveis via o meta-pacote `radix-ui`. O tsc não consegue nomear o tipo inferido de `Checkbox` (TS2742) e **descarta o Form.d.ts inteiro em silêncio**. O build-dist anota cada `export const X = forwardRef<\n  Ref,\n  Props\n>(` na cópia; o tipo é o mesmo, só fica explícito. Se um novo componente cair em TS2742 com outro formato, ajuste a regex `FWD`. Confira se `types/components/Form.d.ts` existe.
- **Grupos:** o conversor agrupa pelo diretório do fonte, e todos os componentes ficam soltos em `src/components/`. O build-dist copia cada arquivo para `.ds-dist/src-groups/<grupo>/` segundo o mapa `GROUPS`, e `cfg.componentSrcMap` aponta para lá (`cfg.srcDir = "src-groups"`). **Componente novo:** adicione-o em `GROUPS` e rode `node .design-sync/build-dist.mjs --print-src-map` para obter a entrada do `componentSrcMap`.
- **Excluídos do card (continuam no bundle):** `CalendarTimeZone` (contexto), `TooltipProvider` e `IllustrationProvider`. Os primitivos `@orvya/ui/shadcn/*` não entram no sync porque os nomes colidem com a API principal (Button, Table, Tabs, Card…).
- **`cfg.provider = FeedbackProvider`:** toasts e confirm exigem esse provider, e ele também traz o TooltipProvider.
- **Tailwind pré-compilado:** só existem no CSS as classes usadas pelo app e pelo `packages/ui`. Previews só podem usar classes compiladas. Verificador: o script de checagem citado no fim. `w-40`, `w-96`, `max-w-xl`, `h-[420px]`, `bg-primary`, `font-bold`, `grid-cols-3` e `shadow-*` NÃO existem.

## Previews (fatos descobertos)

- Lote 1 (escolha do usuário): os arquivos Button.tsx, Form.tsx, Modal.tsx, Table.tsx e Feedback.tsx, mais os tokens. Previews mínimos para os 9 que renderizavam em branco com o card básico: ProgressBar, Skeleton, DateInput, FormErrorSummary, Pagination, Coachmark, Dropdown, Popover e RichTextView.
- Lote 2 (segundo sync): Autocomplete, SearchableSelect, MultiSelectFilter, MoneyInput, TimeInput e Tooltip; SearchField ganhou o estado `Expanded`. Os demais (~35) seguem com card básico.
- Estados abertos (Autocomplete, SearchableSelect, MultiSelectFilter, Dropdown, Popover, Tooltip): o preview abre o componente num `useEffect` (`click()` no input ou botão, `focus()` no gatilho do Tooltip) e usa `cardMode: "single"` com viewport próprio.
- `Table`, `BulkBar`, `TableCount`, `Sub` e `TableSurface` precisam de viewport >= 1024px (`max-lg:` muda para o layout de cartões). Daí os overrides com `viewport: 1280x…`.
- `TableSurface`: os primitivos `@orvya/ui/shadcn/table` não estão no bundle. O preview usa `thead/tr/th/td` crus com as mesmas classes do shadcn.
- Toasts disparados no mount precisam de `setTimeout`, porque os effects rodam filho-primeiro, antes de o `<Toaster>` do provider assinar.
- Coachmark: o anel `position: fixed` desloca dentro do wrapper com `transform` do card. O preview compensa pelo offset do wrapper (artefato do harness, não do componente).
- ProgressBar: `label` é sempre o `aria-label`. Desde o segundo sync, `showLabel` e `showValue` (padrão `false`) exibem rótulo e percentual (com `aria-hidden`). A barra sozinha é `flex-1` e colapsa se for filha direta de um `flex-col`.
- A prop `soft` (TextInput, Select, Textarea, Autocomplete, SearchableSelect) foi **removida** no segundo sync. Era no-op, e os únicos usos eram 4 `Autocomplete` de "Processo" em modais de formulário, sem relação com o propósito documentado (filtros e toolbars, cujo visual vem do `.page-toolbar`).
- Os `.d.ts` dos campos omitem atributos HTML nativos (filtro do conversor para props do React DOM). O header de convenções avisa.

## Known render warns

- `[FONT_MISSING] "-apple-system"`, `"BlinkMacSystemFont"` ou `"system-ui"`: são só as reservas da pilha (`'Akzidenz-Grotesk BE', -apple-system, BlinkMacSystemFont, system-ui, sans-serif`). A família principal, `Akzidenz-Grotesk BE`, é enviada em `fonts/` (TrueType Regular, Medium e Bold, com as itálicas). Legítimo (desde 24/11/2026 a Akzidenz-Grotesk BE é a fonte única, no lugar da Source Sans 3).
- `[TOKENS_MISSING]` (`--shell-top-offset`, `--shell-header-h`, `--sidebar-width`, `--skeleton-width`, `--type-color`, `--color-bg`, `--sidebar-width-icon`, …): variáveis do shell do app, definidas em runtime ou por tela. Não afetam os componentes sincronizados.
- `[RENDER_THIN]` no Logo é falso positivo: o logotipo é um SVG sem texto (renderiza corretamente).
- Cards básicos com warn `[RENDER_THIN]`/`[RENDER_ERRORS]` (Disclosure, Kpi, FilterSection; SearchBox/DescriptionList com erro no floor card): são cards básicos não escritos. Somem quando ganharem preview.

## Re-sync risks

- `build-dist.mjs` depende do formato do código (regex `FWD`, nomes em `GROUPS`). Um refactor de `src/components/` pode reintroduzir o TS2742 (o Form.d.ts some) ou deixar um componente fora de um grupo. Confira a contagem `components: N` do build.
- `build-css.mjs` replica `apps/web/vite.config.ts` (aliases de `@orvya/tokens/*`). Se o app mudar a forma de carregar CSS (novo arquivo em `main.tsx`, outro `@source`), atualize o script.
- Os cards de tokens leem valores ao vivo do CSS, mas a lista de papéis e de classes é fixa em `build-foundations.mjs`. Um papel novo no tema não aparece sozinho.
- O resumo de uma linha dos componentes no README gerado perde acentos (o conversor remove caracteres não-ASCII da JSDoc). Os `.prompt.md` mantêm o texto completo.
- O header `conventions.md` cita classes e props verificadas neste build. Revalide a cada sync (a etapa de convenções faz isso).
- Verificador de classes dos previews: `node .design-sync/check-classes.mjs ds-bundle/_ds_bundle.css .design-sync/previews` (lista as classes de `className=` ausentes do CSS compilado).

## Cards de tokens: local decidido (2026-11-10, segundo sync)

- O primeiro sync colocou os cards em `tokens/cards/*/` e os registrou via `register_assets`. O `_ds_manifest.json` lido no início do segundo sync tinha 65 cards, todos em `components/`, e nenhum de tokens. O app só indexa marcadores `@dsCard` sob `components/` (a lista de componentes vem dos `.jsx`).
- **Decisão:** os cards passaram para `components/foundations/{Colors,Typography,Spacing}/<Nome>.html`, **sem `.jsx`**. O app registra o card (grupos Colors/Type/Spacing pelo marcador), mas não cria um componente `window.OrvyaUI.Colors`. Os arquivos CSS de referência continuam em `tokens/`. Os caminhos antigos `tokens/cards/**` foram apagados do projeto e desregistrados. **Confirmado** no manifesto depois do upload: 77 cards (grupos Colors, Type e Spacing presentes) e 74 componentes.
- O conversor apaga `components/` a cada build, então `build-foundations.mjs` precisa rodar **depois** dele, sempre.
