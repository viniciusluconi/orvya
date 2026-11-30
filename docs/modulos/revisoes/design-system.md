# Revisão: Design system e componentes compartilhados

## O que o design system faz

A interface inteira do Orvya (aplicativo do escritório, Super Admin, Portal do Cliente e telas públicas) sai de um só
conjunto de tokens e componentes, aplicando a [identidade visual v1.0](../../identidade-visual/README.md):

- **Tokens** (`frontend/packages/tokens/tokens.json`, grupo `identity`): geram `dist/identity.css` (navegador) e
  `dist/flat.json` (PDFs do engine e, por cópia, os e-mails). `frontend/apps/web/src/styles/shadcn.css` liga os papéis
  do tema (claro e escuro sobre Marinho) e aponta todas as paletas do Tailwind para as escalas da marca;
  `styles/global.css` guarda só layout, foco, toasts e utilitários (`.page-toolbar`, `.list-actions`, `.muted`…). O
  `lint-hex.mjs` (verificação `frontend-lint`) recusa cor solta fora da paleta.
- **Componentes de uso geral** (`frontend/packages/ui/src`, exportados por `index.ts`), sobre as primitivas shadcn de
  `src/shadcn`: `Button`/`IconButton`/`RowActionButton`; `DragHandle` (alça das listas reordenáveis); `CopyButton` e `copyText` (cópia para a área de transferência); campos (`Field`, `TextInput`, `Select`, `Textarea`, `Checkbox` único,
  `RadioGroup` simples ou em cartões, `Radio` nativo entre células de uma matriz, `Switch`, `Segmented`, `PasswordInput`, `CodeInput`, `ColorInput`, `MaskedInput`/`MoneyInput`, `DateInput`,
  `TimeInput`, `Autocomplete`, `MentionInput`, `RichTextEditor`, `FileDrop`); busca e filtros
  (`SearchBox`, `SearchField`, `FilterButton`/`FilterPanel`/`FilterTrigger`/`FilterChips`, `MultiSelectFilter`);
  listagens (`Table`, `TableSurface`, `RowMenu`, `BulkBar`, `Pagination`, `COLUMN_WIDTH`); estrutura (`PageHeader` e seu `PageTitle`,
  `BackLink`, `Card`, `Kpi`/`KpiRow`, `Tabs`/`TabPanel`, `SecondarySidebar`, `FormSection`, `Disclosure`,
  `DescriptionList`, `Toolbar`, `PeriodNav`, `CodeBlock`); estados (`Spinner`, `Skeleton`, `PageLoading`, `EmptyState`,
  `ErrorState`, `Banner`, `ProgressBar`); selos (`Badge`, `Chip`, `ActionChip`/`ActionChipButton`, `StatusDot`, `Counter`, `Avatar`, `EntityIcon`); sobreposições
  (`Modal`, `FormModal`, gaveta por `placement="drawer"`, `Popover`, `Dropdown`, `Tooltip`, `useConfirm`, `useToast`,
  `useDraftGuard`); marca e ilustrações (`Logo`, `LogoSymbol`, `SuperAdminLogo`, `Illustration`, `Icon` com a escala
  `--icon-*`).
- **Composições do aplicativo** (`frontend/apps/web/src/components`): `ErrorCard` (traduz erros da API para o
  `ErrorState`), `StatusBadge` (dicionários de situação → `Badge`), `AddButton` (a ação de cadastro das páginas, no app e
  no painel, sempre "Adicionar …"), `SectionAction` (editar/adicionar no título de um cartão), `PageActionLink` (link
  secundário com ícone no cabeçalho, para outra área), `BulkTable`, `HeaderSearch` (a única busca que expande),
  `NavigationBreadcrumb`, `ThemeToggle`. No BI, `DashboardFilters` (`modules/dashboards/charts.tsx`) monta o
  `FilterButton` das três telas de estatística.
- **Shells** (`frontend/apps/web/src/layouts`): `AppShell`, `SuperAdminShell`, `PortalShell`, `PublicLayout`, o menu
  lateral comum (`ShellSidebar`) e as peças do cabeçalho e do rodapé comuns (`ShellUser`: botão da pessoa e versão).
- **Kit do Super Admin**: `modules/superadmin/kit` (só os hooks `useUrlTab` e `useListParams`) e `modules/superadmin/ui.tsx`
  (permissões do painel, filtros na URL, `adminListing` para a `Table`/`Pagination`, `TenantLink`, avisos de operação,
  teste de conexão, `CsvButton`). Nenhuma peça visual de uso geral mora no kit.

## Pontos de entrada

- Galeria: `/dev/styleguide` (`frontend/apps/web/src/pages/StyleguidePage.tsx`), com todos os componentes que ficaram.
- Telas: `frontend/apps/web/src/modules/*` (aplicativo), `modules/superadmin/*` (painel), `modules/portal/*` (portal) e
  `frontend/apps/web/src/pages/public/*` (login, cadastro, convite, recuperação, celular e instalação). O site e a central de ajuda são externos.
- Testes dos componentes compartilhados: `components/designSystem.test.tsx`, `components/designSystem.states.test.tsx`,
  `components/copyButton.test.tsx`, `components/ui.test.tsx`, `components/ui.audit.test.tsx`, `components/formModal.test.tsx`, `components/feedback.test.tsx`,
  `components/drawerSlide.test.tsx`, `components/Select.test.tsx`, `components/moneyInput.test.tsx`,
  `components/calendar.test.tsx`, `components/Autocomplete.test.tsx`, `components/MentionInput.test.tsx`,
  `components/ModalNavigation.test.tsx`, `components/icons.coverage.test.ts`, `components/illustrations.test.tsx`,
  `components/font-weights.test.ts`, `lib/ux-integrity.test.tsx`, `modules/dashboards/DashboardFilters.test.tsx`,
  `modules/superadmin/kit/listing.test.tsx` e `kit/tabs.test.tsx`, os testes dos shells em `layouts/` e `packages/tokens/{resolve,usage}.test.mjs`.

## Regras importantes

- Um componente por função: o que é de uso geral fica em `packages/ui`; o kit do Super Admin só compõe o que é do
  painel. Nenhum módulo recria botão, campo, máscara, data, busca, filtro, tabela, paginação, selo, cartão, modal,
  gaveta, abas, cabeçalho ou estados de carregamento, vazio e erro. Primitivas shadcn (`@orvya/ui/shadcn/*`) só em
  widgets próprios (grade da agenda, matrizes, linha do tempo dos andamentos, gráficos).
- Identidade v1.0 vigente: cinzas puros, Azul Profundo nos botões primários e os papéis correspondentes no tema escuro.
  Controles compactos de 38 px (`--control-h-md`), raio de 8 px e superfícies de 8 px. Botões de 14 px em Medium (500),
  sem caixa alta (regra de `styles/global.css`), com 20 px de padding lateral naqueles com fundo; ícones só nos botões sem
  texto, salvo setas e carregamento. Campos usam a borda do tema e o anel de foco. Menus flutuantes usam o raio de 2 px e
  a mesma sombra curta. Selos com contorno, texto de 11 px em caixa alta, com a opção `solid` onde o status pede fundo
  cheio. Cabeçalhos de tabela em 11 px no 600 (`global.css`). Ícones Lucide (traço de 2 px, desde 29/11/2026),
  dimensionados pelo papel na escala `--icon-*`. Tipografia Inter (texto) e Inter Display (títulos), desde 29/11/2026,
  compartilhada no aplicativo, no painel, no portal, nas telas públicas, nos e-mails e nos PDFs. Consulte a escala no
  guia de identidade visual, que vale sobre os números do enunciado das revisões.
- Busca: `SearchBox` de 300 px nas páginas (limitado à largura disponível), papel `searchbox`. Desde 29/11/2026 a busca
  das páginas (`appearance="filled"`, o padrão) tem o desenho do botão Filtrar ao lado (fundo cinza claro sem borda, que
  escurece no hover e com o foco); a do cabeçalho (`appearance="outline"`) fica sem fundo, só com a borda
  `--search-border` e a moldura de foco dos campos. No cabeçalho o mesmo campo é uma `combobox`: no desktop cresce de 280
  para até 480 px no hover e mantém a largura com foco; no celular abre em `Modal`. Nenhuma busca de página expande no
  hover. Filtros da página num só botão (`FilterButton`/`FilterPanel`), com
  as etiquetas removíveis (`FilterChips`/`Chip filter`) abaixo.
- Arquivos: a escolha de arquivos é sempre o `FileDrop`, na caixa de arrastar (padrão) ou em texto (`variant="link"`, o
  "Adicionar anexo" das abas da atividade), com os mesmos limites e mensagens de recusa; `disabled` trava a escolha
  durante um envio. Nenhuma tela monta `<input type="file">` com validação própria de limites.
- Dicas: sempre o `Tooltip` de `@orvya/ui`; `side="right"` para os alvos do menu lateral recuado (aviso do plano e
  lembrete da OAB). A primitiva `shadcn/tooltip` fica só dentro de `packages/ui`.
- Formulários: `Select` (desde 25/11/2026) mantém o `<select>` nativo como campo (valor, `register`, `reset`, foco de erro e FormData) e abre, pelo clique do mouse ou por espaço, Enter, F4 e Alt+seta, o menu compartilhado (`DropdownMenu`), com o nome do rótulo do `Field` (ou o `aria-label`); no toque fica a lista do aparelho. O cadastro opcional (`onCreate`) é um botão "+" ao lado do campo, e `leadingIcon` é só decorativo. `Autocomplete` consulta registros remotos, com a pesquisa dentro da própria lista, que não substitui a busca de página. Valores em reais usam `MoneyInput`; CPF, CNPJ, CEP e telefone usam `MaskedInput`. Use `phoneWithDdi` apenas nos campos que já aceitam número internacional.
- Rodapés: o par "Cancelar/Fechar/Voltar + ação" de modais e gavetas é o `ModalActions` (com `danger` na ação destrutiva). Os botões ficam só em texto: neutros em cinza, ação principal em azul e destrutivas em vermelho. Só rodapés com três ou mais ações ou ações condicionais montam os botões. Ação desligada com motivo usa `title` no próprio `Button` (fica `aria-disabled`, focável e com a dica), nunca um `Tooltip` em volta de um `span`.
- Listagens no celular: a ordenação fica no seletor **Ordenar por**, sem um segundo botão de ordenação fora da tela. Quando há seleção em lote, **Selecionar todos desta página** fica visível e seleciona ou desmarca só a página atual.
- Estados: carregamento com `Spinner` ("Carregando…"), `Skeleton` ou `PageLoading` na navegação. O vazio de busca e filtros
  usa `EmptyState filtered`: o componente fornece a orientação "Verifique os filtros selecionados." e a ilustração padrão,
  preservando o título e a ação da tela. Use `compact` em abas, cartões e listas. Falha de carregamento com `ErrorState`/`ErrorCard`
  (título, motivo, referência para o suporte e "Tentar novamente"), nunca um vazio nem um texto solto.
- Selos: `StatusBadge` só para situações de verdade (códigos dos dicionários); papéis, tipos e rótulos próprios usam o
  `Badge` com o tom explícito. `StatusDot` é a bolinha de situação, sempre com texto ao lado ou `label`.
- Acessibilidade: o nome acessível contém o rótulo visível (o `Field` nomeia o controle pelo rótulo; `aria-label` só
  para desambiguar, contendo o rótulo); a ajuda "ⓘ" é um `IconButton` `icon-xs` (alcançável pelo teclado); texto de
  apoio de modal vai em `description`; escolha de um entre vários é `RadioGroup`; ação destrutiva pede confirmação.
- Textos: reticência tipográfica ("…") nos avisos de andamento e no placeholder padrão ("Pesquise algo…"); placeholders
  de seleção sem reticências ("Selecione o tribunal"); "Tentar novamente" para repetir; voltas pelo `BackLink` com o
  nome do destino.
- Carregamento: a primitiva `@orvya/ui/shadcn/spinner` é só o desenho, decorativo (`aria-hidden`, sem `role` nem rótulo,
  parado com "reduzir movimento"); quem anuncia é o `Spinner` de `@orvya/ui` ("Carregando…") ou o `aria-busy` do botão.
- Cadastro: a ação de criar das páginas e dos vazios é o `AddButton` com "Adicionar <coisa>" no aplicativo e no Super
  Admin; o título do modal ou da gaveta que abre continua "Novo/Nova <coisa>". Contadores no canto de um botão (sino,
  chat de suporte) são o `Counter solid` com `CORNER_COUNTER`, até 99+.
- Copiar: sempre o `CopyButton` (só ícone ao lado do valor, com o nome "Copiar <o quê>", ou com texto); fora de botão
  (item de menu, ação em lote, valor buscado na API), `copyText`. Os dois dão o mesmo retorno: ✓ no botão por 1,5 s, aviso
  "<O quê> copiado." e, na falha, "Não foi possível copiar. Selecione o texto e copie manualmente." Nada chama
  `navigator.clipboard` direto.
- Links de ação no meio do texto ou abaixo de um campo: `Button variant="link" size="inline"` (Azul Profundo, AA), nunca
  um `<button>` solto nem a primitiva shadcn com classes próprias.

## Integridade

### Revisão de 29/11/2026 21:28 (horário de Brasília)

**Status: íntegro.** Revisão feita com o repositório em plena mudança de identidade, no mesmo dia: a fonte passou de
Orvya Sans para Aleo, Commissioner e por fim **Inter/Inter Display**; os ícones passaram de SF Symbols para **Lucide**; a
busca das páginas ganhou o desenho do botão Filtrar; os modais passaram a rolar como página; e checklists, comentários
manuais e atividades vinculadas saíram do produto (migration `2026_11_29_100000_remove_checklists_comments_linked_activities`).
Valem o código, os tokens e a decisão datada no próprio componente, e não os números do enunciado (36 px, raios de 6/10 px,
Roboto, Font Awesome, pílulas, busca das páginas com as cores do cabeçalho), como nas revisões anteriores. As cópias antigas
do catálogo (`AdminPageHeader`/`DetailHeader`, `AdminCard`/`KeyValues`, `AdminEmpty`, `ToneBadge`,
`SearchInput`/`FilterSearchInput`, `FilterBar`/`FilterMenu`, `ActionModal`, `Drawer`/`DataTable` do kit, `AdminTable`,
`PageTabs`) não voltaram: o kit do Super Admin continua só com `useUrlTab`, `useListParams` e as composições de `ui.tsx`.
As primitivas shadcn usadas fora de `packages/ui` são só as das exceções registradas (matrizes, grade da agenda, linha do
tempo dos andamentos, cartões de plano e menus dos shells). Sem mudança de contrato de API nem de regra de negócio.

| Achado | Correção e cobertura |
| --- | --- |
| (alta) Envio do logotipo do escritório inacessível pelo teclado: sem logotipo, a única entrada era um `<label>` clicável ligado a um `<input hidden>`, que não recebe foco. | Sem logotipo, a caixa é um botão "Enviar logotipo" (foco visível, `aria-describedby` com os formatos, travado durante o envio); com logotipo, ficam "Trocar logotipo" e "Remover logotipo". `OfficeTab.test` cobre foco, abertura do seletor e os nomes dos botões. |
| (média) Anexos da atividade recriavam a escolha de arquivos: botão próprio, `<input type="file">` e uma cópia da validação de limites com mensagens diferentes (toast) das demais telas. | O `FileDrop` ganhou `disabled` e `className` e a variante em texto passa a ser usada no "Adicionar anexo" (mesmo desenho das ações das abas, mesmos limites, recusas na lista do componente e soltar arquivos sobre o texto). A cópia saiu. Teste novo em `designSystem.states.test.tsx` (nome pelo texto visível, Enter, recusa por tamanho, `disabled` focável sem abrir nem aceitar); `ActivityFormModal.test` usa o novo nome; exemplos na galeria. |
| (média) Dica à direita recriada com a primitiva `shadcn/tooltip` no aviso do plano do menu recuado e no lembrete da OAB (com anel de foco próprio). | `Tooltip` de `@orvya/ui` ganhou `side`; os dois usos migraram, e o botão do lembrete usa o foco global. Teste em `feedback.test.tsx` (lado, descrição pelo teclado, Escape). |
| (média) Guia de identidade e registro desatualizados: tipografia em Orvya Sans e ícones SF Symbols com um script `sf-symbols.mjs` que não existe mais; e-mails, cálculos e menu lateral citando a fonte antiga; `GoogleSignIn.css` com hex num comentário, que reprovava o lint de tokens. | Guia (Tipografia, Ícones, e-mails), `calculos.md`, `odsign.md` e as regras deste registro atualizados para Inter/Inter Display e Lucide; comentário sem hex (`frontend-lint` voltou a passar). Saíram os CSS de fonte sem uso (`aleo.css`, `commissioner.css`, `orvya-sans.css`); os WOFF2 antigos continuam publicados para os e-mails já enviados. |
| (média) Documentação do `SearchBox` descrevia a busca das páginas sem fundo, contra a aparência `filled` em uso; o teste conferia o desenho antigo. | Doc do componente e teste cobrem as duas aparências (páginas no desenho do Filtrar, cabeçalho só com a borda), com a largura fixa de 300 px; exemplo `outline` na galeria. |
| (baixa) Testes dos componentes compartilhados presos ao desenho anterior: degradê da IA conferido no `fill` (os ícones agora são de traço), largura do modal no `role="dialog"` (agora no painel dentro do diálogo que rola como página) e foco da confirmação no diálogo (agora no corpo). | Testes atualizados para o contrato atual: degradê no `stroke` com o `linearGradient` correspondente, largura no `dialog-panel` com `data-page-scroll`, foco no `modal-body` da confirmação que ficou. |
| (baixa) Testes de telas presos a mudanças de hoje: opção "Comentários nas atividades" (removida), selo dos envelopes do ODSign com ícone (removido), agenda com 4 atividades por dia no mês (agora 3) e busca `q` (saiu da agenda). | `ProfilePage.test` confere a ausência da opção; `odsign.test` confere tom, selo cheio só no Concluído e nenhum ícone (doc do `StatusCell` corrigida); `CalendarPage.test` usa o limite de cada visão e confere a preservação dos filtros no "+ N". |
| (fora do design system, mas reprovando verificações) `@orvya/shared` perdeu `SearchApiSourceUpdate`, `searchApiPeriodSchema` e `searchApiQuerySchema`, usados pelo engine; testes do engine e do backend presos à fonte anterior e às funções removidas das atividades; `schema.prisma` do engine sem os campos novos de `User` e `TenantAttribution`. | Exportações restauradas com as regras de `SearchApi/Schemas.php`. `fonts.test` procura na própria fonte um sinal que falte na Inter (o ○ agora sai nela) e `reports.test` confere a paginação por propriedades (no máximo uma página por ficha a mais e fichas iguais por página), sem depender das métricas. No backend, os testes de checklist, comentários e atividades vinculadas passaram a conferir a ausência (404, campos fora do detalhe, vínculo ignorado sem revelar a atividade oculta, e-mail da agenda sem "Atividade principal" nem checklist); a paridade com o zod pula os schemas retirados e o campo `parentActivityId`, como já fazia com o catálogo de flags. Engine com `signupProcessVolume`, `signupGoal`, os campos da Apple e `measurementDisabledAt`. Estilo de dois arquivos do backend ajustado pelo Pint. |

**Verificações:** passaram `frontend-types`, `frontend-lint` (tokens, 689 arquivos), `frontend-tests` (950 testes do
aplicativo em 153 arquivos, além dos pacotes), `frontend-build`, `e2e-types`, `services-tests` (engine 101, realtime e
court-browser), `backend-style` (após o Pint), `backend-static` e `backend-tests` (os 1.629 testes da suíte completa, com
PostgreSQL e RLS, Redis e MinIO de teste, depois das correções; as 2 últimas falhas foram reexecutadas isoladamente). A
acessibilidade foi revisada pelo código e por testes de interação, sem medição de contraste tela a tela nem navegador; os
cenários Playwright foram conferidos por tipos. A aceitação final usa uma única cópia do código.

### Revisão de 27/11/2026 22:05 (horário de Brasília)

**Status: íntegro.** Retomada depois da revisão cancelada; nada dela ficou pendente no código (o diff desta sessão
começou vazio). O bloqueio das revisões anteriores, o `EACCES` do Vitest do engine em `node_modules/.vite-temp`, não se
reproduziu: `services-tests` passou já na primeira execução. Conferidos os tokens, os exports de `@orvya/ui`, o kit do
Super Admin (só `useUrlTab`, `useListParams` e as composições de `ui.tsx`), os shells, a galeria e as telas do aplicativo,
do painel, do portal e públicas. As cópias antigas do catálogo (`AdminPageHeader`/`DetailHeader`, `AdminCard`/`KeyValues`,
`AdminEmpty`, `ToneBadge`, `SearchInput`/`FilterSearchInput`, `FilterBar`/`FilterMenu`, `ActionModal`, `Drawer`/`DataTable`
do kit, `AdminTable`, `PageTabs`) não voltaram. Como nas revisões anteriores, valem o [guia vigente](../../identidade-visual/README.md)
e os tokens (Ubuntu, controles de 38 px e raio de 8 px, selos contornados), e não os valores do enunciado (36 px, 6/10 px,
Roboto, pílulas). Sem mudança de backend, contrato de API ou regra de negócio.

| Achado | Correção e cobertura |
| --- | --- |
| (média) As telas de BI (Visão geral, Gestão estratégica e Análise de atividades) tinham uma barra de filtros própria: "Filtrar por" solto, `Select` e `MultiAutocomplete` lado a lado com larguras fixas inline, fora do padrão de um só botão de filtros. | `DashboardFilters` (em `dashboards/charts.tsx`) monta o `FilterButton` com período (o padrão da tela não conta como filtro), responsáveis e cliente em `fields`, aplicados juntos, e as etiquetas removíveis (`FilterChips`/`Chip filter`). As consultas e os parâmetros enviados à API não mudaram. `DashboardFilters.test.tsx` cobre aplicar, contar, remover etiquetas e a tela só com cliente; o teste pegou e levou à correção de um período contado como filtro numa tela sem período. A Análise de atividades ganhou o `BackLink` para o BI. |
| (média) A primitiva `shadcn/spinner` tinha `role="status"` e `aria-label="Loading"` (em inglês); cada uso no catálogo os anulava à mão, e o andamento da busca pela OAB e a foto do perfil não, o que criava um "status" aninhado lido como "Loading". | A primitiva ficou decorativa por padrão (`aria-hidden`, parada com "reduzir movimento"); saíram as anulações repetidas de `Button`, `Banner`, `Spinner`, `ConfirmDialog` e `MentionInput`. Teste em `designSystem.test.tsx`: um único `status`, em português, e o ícone do botão em carregamento escondido. |
| (média) Duas alças de arrastar diferentes: planos do Super Admin (`Button` ghost `icon-sm`, "Arrastar …") e atividades do workflow (primitiva `icon-xs`, "Reordenar atividade …"). | `DragHandle` em `packages/ui` (botão só de ícone de 38 px, hover das ações de linha, sem dica flutuante, com os atributos do dnd-kit), usado nos dois; o nome é sempre "Reordenar …". Teste em `designSystem.test.tsx` e exemplo na galeria. |
| (média) Botão de cadastro do Super Admin divergente do aplicativo: "Novo plano", "Novo cupom", "Novo escritório", "Novo aviso", "Nova notícia" e "Novo modelo", alguns como `Button` comum com ícone, contra "Adicionar …" no `AddButton` do app e do próprio painel ("Adicionar usuário"). | Todos passam ao `AddButton` com "Adicionar plano/cupom/escritório/aviso/notícia/modelo", nas páginas e nos vazios. Os títulos dos diálogos seguem "Novo …". Atualizados `NoticesPanel.test`, `SettingsPage.test`, `CouponsTab.test` e os cenários Playwright `30-superadmin`, `35-superadmin-review` e `40-superadmin-panel`. |
| (baixa) Botões com texto levavam ícone como filho (Atendimento: "Assumir conversa", "Devolver", "Enviar modelo"; modelos do WhatsApp: "Sincronizar", "Recomendados"; Planos: "Abrir no site"), que o `global.css` só escondia. | Ícones retirados; a regra "botão com texto não leva ícone" fica no próprio markup. Os `icon={…}` que o `Button` já descarta quando há texto (cerca de 90 usos) ficaram, porque a regra é aplicada pelo componente. |
| (baixa) Cartões montados na primitiva `shadcn/card` (fluxo de caixa, planos do painel e endereços do contato), enquanto as outras matrizes usam o `Card` do catálogo. | `Card flush` nas duas matrizes e `Card compact` nos endereços, com a mesma medida (a `TableSurface` já rola na horizontal). |
| (baixa) "Voltar ao processo" nos valores do processo era um `PageActionLink` com seta, recriando o link de volta. | `PageHeader back` com o `BackLink` ("Processo"), como nas demais páginas de detalhe. |
| (baixa) O contador do botão do chat de suporte era um selo próprio (20 px, borda, "9+"), diferente do contador de canto do sino. | `Counter solid` com `CORNER_COUNTER` (até 99+), o mesmo do sino; o total continua no nome do botão. `SupportChat.test` segue verde. |

**Verificações:** passaram `backend-style`, `backend-static`, `backend-tests` (1.611 testes, PostgreSQL com RLS, Redis e
MinIO de teste), `frontend-types`, `frontend-lint` (tokens, 699 arquivos), `frontend-tests` (990 testes do aplicativo em
155 arquivos, além dos pacotes), `frontend-build`, `services-tests` (engine 101, realtime e court-browser) e `e2e-types`.
Os cenários Playwright foram conferidos por tipos, não executados no navegador; a acessibilidade foi revisada pelo
código e por testes de interação, sem medição de contraste tela a tela. A aceitação final usa uma única cópia do código.

### Continuação de 27/11/2026 06:39 (horário de Brasília)

O botão **Abrir calendário** recebia foco pelo teclado, mas só o campo informava se o calendário estava aberto. O botão de ícone do `TextInput` agora expõe o tipo de painel, o estado expandido e sua relação com o diálogo quando o campo controla um popup. O teste de `CalendarInput` verifica o botão antes e depois de abrir o diálogo por F4. `frontend-tests` passou (972 testes do aplicativo, além dos pacotes).

**Status: validação pendente no executor.** Conferidos o guia vigente e o diff acumulado. A execução isolada de `services-tests` voltou a falhar antes de coletar os testes: `EACCES` na criação da configuração temporária pelo Vite em `services/engine/node_modules/.vite-temp/`. Na validação conjunta desta retomada, `finish` informou a mesma falha, e somente ela: as outras oito verificações passaram. As correções de interface e a cobertura constam nas entradas abaixo. Não foi feita alteração no produto para contornar a permissão do executor. Após o ajuste da área temporária pela equipe do executor, repetir `services-tests` e `finish`.

### Continuação de 27/11/2026 05:08 (horário de Brasília)

No painel de notificações do sino, uma falha na página seguinte substituía até as notificações já carregadas pelo estado de erro. Se a lista não enchesse o painel, o preenchimento automático podia repetir a consulta sem intervenção. O painel agora preserva as notificações, mostra `ErrorCard` após a lista e usa **Tentar novamente** para pedir o mesmo cursor. A falha na primeira página continua com o erro da lista inteira. O teste de interação em `NotificationsPanel.test.tsx` cobre falha, rolagem e recuperação sem desmontar a primeira notificação. Passaram `frontend-types` e `frontend-tests` (972 testes do aplicativo, além dos pacotes).

**Status: aguardando validação dos serviços.** Releitura do guia vigente e conferência do diff acumulado. As correções de interface e os testes de regressão estão nas três entradas abaixo. Nesta retomada, `run_check(services-tests)` reproduziu o `EACCES` antes da coleta de testes: ao carregar `vitest.config.mts`, o Vite tentou gravar um módulo em `/work/services/engine/node_modules/.vite-temp/`. A repetição isolada confirmou o bloqueio. O `review-checks` roda como `checker`, com `TMPDIR=/tmp/checker` e dependências protegidas contra escrita (`infra/review/checks-daemon.sh`); mesmo assim, o Vite tenta gravar o módulo compilado dentro de `node_modules`. A correção necessária é no executor: dar ao Vitest uma área temporária gravável por execução, preservando as dependências somente leitura. Em `scripts/checks.sh`, as etapas de realtime e court-browser só começam após o Vitest do engine passar; logo, não há resultado delas nesta execução. A validação final desta retomada (`finish`) confirmou que essa foi a única falha entre as nove verificações e não aceitou a conclusão. Nenhuma configuração foi alterada para pular a verificação. Depois do ajuste no executor, repetir `services-tests` e `finish`.

### Continuação de 27/11/2026 03:44 (horário de Brasília)

**Status: validação dos serviços bloqueada.** Conferidos o guia vigente, o registro das correções e o diff acumulado. A repetição isolada de `services-tests` falhou na inicialização do Vitest: o processo recebeu `EACCES` ao gravar a configuração compilada em `/work/services/engine/node_modules/.vite-temp/`. Nenhum teste dos serviços chegou a executar. Na cópia única da validação final desta retomada, `finish` apontou somente `services-tests`, com o mesmo `EACCES`, e não aceitou a conclusão. Os resultados das outras oito verificações e os testes de regressão da interface constam abaixo. Na conferência dos atalhos do `MiniCalendar`, a grade bloqueava dias fora de `min`/`max`, mas os atalhos não. Ambos agora usam a mesma comparação de datas; cada atalho é um botão compacto do kit, não um botão dentro do estilo de selo. O teste em `calendar.test.tsx` confirma que só os cliques dentro dos limites inclusivos chegam a `onSelect`. `frontend-tests` passou com 971 testes do app, além dos pacotes. Para validar a suíte sem contornar o teste, o diretório temporário precisa ser gravável pelo usuário do executor.

### Continuação de 27/11/2026 02:22 (horário de Brasília)

Conferidos o diff acumulado, o guia de identidade vigente e o registro abaixo. No `CalendarInput` de mês, o campo nativo respeitava `min` e `max`, mas a lista flutuante permitia escolher meses fora do intervalo. A lista agora limita a navegação de ano e desabilita os meses fora dos limites informados pela tela. O teste de interação abre por F4, atravessa a virada do ano e seleciona o último mês válido. `frontend-tests` passou (970 testes do app, além dos pacotes).

**Validação integral:** A nova execução isolada de `services-tests` reproduziu o `EACCES` antes de o Vitest carregar a configuração do engine. Não é falha de uma asserção de teste; o executor não conseguiu escrever o módulo temporário em `node_modules/.vite-temp`. Não foram alterados serviços, permissões, dependências ou configuração para contornar a verificação. As correções de interface e a cobertura estão descritas na entrada de início da revisão. Status: revisão aberta. A validação final por `finish` nesta continuação também apontou somente `services-tests`, com o mesmo `EACCES`. Para concluir, a equipe responsável pelo executor precisa disponibilizar o diretório temporário com escrita para o usuário dos testes; em seguida, repetir `services-tests` e `finish`.

### Revisão de 26/11/2026 23:56 (horário de Brasília)

**Status: correções aplicadas; revisão aberta, bloqueada na verificação dos serviços Node.** A busca no frontend não encontrou as antigas cópias do kit (cabeçalhos, cartões, selo, vazio, busca, filtros, modal, gaveta, tabela e abas). `adminListing` prepara as propriedades para a `Table` e a `Pagination`, não renderiza outra tabela. Preservados os tokens e as especificações do guia vigente (Ubuntu, ícones Regular, controles de 38 px e raio de 8 px), sem voltar à especificação anterior citada no pedido.

| Achado | Correção |
| --- | --- |
| As ações de linha das atividades, subtarefas, listas e lixeira mantinham duas cópias da regra de hover, foco e toque. | Os quatro consumidores passam a usar `rowActionsClass` de `@orvya/ui`. Removidas as duas definições locais. Na Área de trabalho, `Disclosure` substitui os dois expansores locais e `EmptyState` apresenta listas vazias. |
| Falha ao carregar a lixeira parecia lista vazia; no cadastro com Google e no convite faltava nova tentativa. | `ErrorCard` distingue falha de vazio e permite repetir a consulta. Nas telas públicas continuam disponíveis as saídas para cadastro/login. |
| Em [Créditos de IA](../creditos-ia.md), havia conversão de preço local e a busca não distinguia consulta em andamento, sem resultado e falha. | Preço pelo `MoneyInput`; busca com `Skeleton`, `EmptyState filtered` e `ErrorCard`. `Button` link/inline substitui botões de texto locais no painel e na ação de salários do RGPS. O teste do painel verifica a colagem em reais, o número enviado à API e a transição de falha para resultado vazio ao tentar novamente. |
| Os campos somente leitura ainda permitiam limpar uma busca com Escape, colar sobre um preço ou acionar o calendário. | Ações auxiliares respeitam `readOnly`; o campo continua focável e o texto pode ser copiado. Três casos em `designSystem.states.test.tsx` cobrem busca, valor e calendários; a galeria `/dev/styleguide` diferencia leitura de desabilitação. |
| A faixa de aviso da plataforma recriava o botão de fechar, com um fundo de hover próprio. | O aviso e sua prévia no Super Admin usam `IconButton` compacto. `GlobalNoticeBanner.test.tsx` cobre o bloqueio do botão na prévia e durante o envio, além do fechamento do aviso atual. |

**Verificações:** passaram `backend-style` (após reproduzir a falha e aplicar somente Pint em 14 arquivos), `backend-static`, `backend-tests` (1.594 testes, PostgreSQL/RLS, Redis e MinIO), `frontend-types`, `frontend-lint` (692 arquivos), `frontend-tests` (969 testes do app, além dos pacotes), `frontend-build` e `e2e-types`. Em `services-tests`, o Vitest não chegou a executar testes: `EACCES` ao criar o arquivo temporário em `services/engine/node_modules/.vite-temp`. O mesmo erro ocorreu nas verificações isoladas e nas duas tentativas de `finish`, inclusive após a consolidação do botão de fechar o aviso. Nas duas cópias finais essa foi a única falha informada. A infraestrutura e a configuração das verificações não foram alteradas. Para retomar, é necessário que o executor dos testes possa gravar seu arquivo temporário; depois, repetir `services-tests` e `finish`. A verificação de acessibilidade foi por código e testes de interação, sem inspeção visual em navegador nem medição de contraste tela a tela.

### Revisão de 26/11/2026 16:46 (horário de Brasília)

**Status: íntegro.** Conferidos o catálogo e os temas, os exports de `@orvya/ui`, os shells, o kit do Super Admin, a galeria e os usos no aplicativo, no painel, no portal e nas telas públicas. As antigas cópias de cabeçalho, cartão, vazio, selo, busca, filtro, modal, gaveta, tabela e abas não voltaram. `StatusBadge` traduz códigos do domínio para `Badge`; `adminListing` monta os dados de `Table` e `Pagination`, sem outra tabela. Foram mantidos os padrões do [guia vigente](../../identidade-visual/README.md) e dos tokens de 26/11 (38 px, raios de 8 px, selos contornados, cabeçalhos de tabela de 12 px em caixa alta, Font Awesome Pro Regular e Ubuntu), que divergem dos valores citados no enunciado. Sem alteração funcional no backend, nos contratos da API ou nas regras de negócio.

| Achado | Correção e cobertura |
| --- | --- |
| (média) Listagens repetiam a ilustração e a orientação de vazio filtrado; nas abas do processo e na busca de processos, o texto era diferente. | A variante `EmptyState filtered` fornece os padrões. Os usos do aplicativo e do Super Admin foram migrados preservando títulos e ações; o estado normal não exibe a orientação. Cobertura em `designSystem.states.test` e `kit/listing.test`; exemplo em `/dev/styleguide`. |
| (média) O editor de processos mostrava uma falha em texto solto, sem nova tentativa nem referência. A prévia de mudança de plano indicava carregamento com um parágrafo. | `ErrorCard` com referência e **Tentar novamente** na edição ([Processos](../processos.md)); `Spinner` compacto na prévia. `MatterFormPage.test` confirma erro, referência e recuperação sem salvar. |
| (média) O chat de suporte recriava os campos de telefone e mensagem e suprimia o anel de foco. As sombras tinham valores de cor literais, rejeitados pelo lint. | `MaskedInput` com DDI e `Textarea` mantêm a interação do chat. A moldura externa indica o foco de teclado; as sombras específicas passaram ao catálogo `identity`. O teste da resposta rápida espera o botão habilitar antes de clicar, e conserva as asserções de envio e resposta. |
| (média) No mural público, Grafite sobre Bruma no hover ficava abaixo de 4,5:1 para a prévia da notícia. | O hover usa a cor de texto dos controles neutros. `tokens/resolve.test.mjs` verifica os pares de texto do mural nos dois temas e o texto branco sobre o fundo do botão primário. O comentário do mural também deixou de duplicar cor em hexadecimal. |
| (baixa) Relatórios substituíam a largura padrão das buscas por `w-full`. O perfil e a ação de abrir buscas judiciais declaravam pesos divergentes da escala ou anulados pelo CSS global. | Busca limitada ao padrão de 300 px e à largura da grade; perfil em `font-normal` (face Light da Ember); ação de abrir no `Button` `link`/`inline`. O teste de pesos segue inalterado. |
| Cobertura do catálogo de ícones | A varredura verifica os nomes usados nas telas e nos componentes. Os testes conferem o traçado e as proporções dos SVGs. |
| (baixa) O Pint apontou formatação preexistente em `OdsLabSeeder.php` e `AiAnalysisTest.php`. | Falha reproduzida; `fix_style` aplicou apenas formatação e o `backend-style` voltou a passar. |

**Verificações:** passaram `backend-style`, `backend-static`, `backend-tests` (1.587 testes, PostgreSQL com RLS, Redis e MinIO de teste), `frontend-types`, `frontend-lint` (697 arquivos), `frontend-tests` (965 testes do aplicativo em 152 arquivos, além dos pacotes), `frontend-build`, `services-tests` e `e2e-types`. A acessibilidade foi avaliada por código, testes de interação e contraste dos pares citados; não houve medição tela a tela nem execução de Playwright no navegador. A aceitação final usa uma única cópia do código.

### Revisão de 25/11/2026 04:27 (horário de Brasília)

**Status: íntegro.** Revisados tokens, temas, `packages/ui`, o kit do Super Admin e as telas do aplicativo, do painel, do portal e públicas, depois da mudança do mesmo dia para o desenho do Astrea (cinzas, controles de 38 px com 8 px de raio, superfícies de 8 px, Roboto, ícones Rounded de peso 200 e o `Select` nativo com o menu compartilhado). As duplicações do catálogo (`AdminPageHeader`/`DetailHeader`, `AdminCard`/`KeyValues`, `AdminEmpty`, `ToneBadge`, `SearchInput`/`FilterSearchInput`, `FilterBar`/`FilterMenu`, `ActionModal`, `Drawer`/`DataTable` do kit, `AdminTable`, `PageTabs`) não voltaram; o kit segue só com `useUrlTab`, `useListParams` e as composições do painel em `ui.tsx`. Sem mudança no backend, nos contratos da API ou em regras de negócio.

| Achado | Correção e cobertura |
| --- | --- |
| (alta) A verificação `frontend-tests` começou com 17 falhas em 4 arquivos. A troca do `Select` deixou os testes do formulário de atividade e das sugestões de audiência clicando em `<option>` e na pesquisa e no "Cadastrar novo “…”" da lista antiga; o mapa de ícones esperava o desenho do peso anterior. | `ActivityFormModal.test` e `HearingSuggestions.test` escolhem pelo menu compartilhado e cadastram pelo botão "+" e pelo `TitleItemModal`, verificando que a atividade só é salva com o item confirmado. `icons.coverage.test` passou a conferir o "+" e a seta do catálogo regenerado, também pelos metadados do pacote de então. Nenhum teste foi removido. |
| (média) O menu do `Select` não tinha nome acessível: o Radix o ligava à âncora oculta e vazia, anulando o `aria-label`. | `NativeSelect` dá ao menu o rótulo do `Field` (`aria-labelledby`) ou o `aria-label` do campo. `Select.test` ganhou o caso do rótulo e simula o toque e a caneta com o `pointerType` no evento, porque o jsdom não tem `PointerEvent`. |
| (média) Cadastro de título de atividade com código inalcançável: o "+" do `Select` sempre passa termo vazio, mas `ActivityTitleSelect` mantinha o cadastro direto por termo pesquisado e um estado pendente no formulário. | O "+" abre o `TitleItemModal` e o item salvo volta selecionado. Saíram o ramo morto, `onPendingChange` e `titlePending`. A comparação sem acentos usa `\p{M}`. |
| (média) Ação desligada com motivo montada com `Tooltip` em volta de um `span` ("Revisar" nas revisões e "Estornar" na fatura do painel): o foco ia para o `span`, e o botão ficava fora do teclado. | Os dois usam `title` no `Button` (`aria-disabled`, focável, com a dica e sem executar). `reviewActions.test` e `ReviewsPage.test` conferem o `aria-disabled` e a dica no próprio botão. O E2E usa `toBeDisabled`, que já considera `aria-disabled`. |
| (baixa) Rodapés "Cancelar/Fechar/Voltar + ação" montados à mão em vez do `ModalActions`: sugestão de audiência, cobranças em lote, documento (arquivo, link e modelo), geração de documento, cobrança pendente do lançamento, cancelamento de atividade, novo escritório, plano, revisão e envio de mídia no Atendimento do painel. | Todos usam o `ModalActions`. Confirmar o cancelamento de uma audiência e cancelar uma atividade ficam em vermelho (`danger`). Saíram ícones passados a botões com texto (enviar mídia, voltar e baixar no documento), que o `Button` já não mostrava. |
| (baixa) Animações sem "reduzir movimento": a sincronização da Efí nas cobranças e o "Revisando…" do registro de revisão. | Os dois param com `motion-reduce:animate-none`, como o indicador de pesquisa do cabeçalho. |
| (baixa) A varredura de ícones lia os rótulos do mapa de canais do Atendimento ("WhatsApp", "Site", "App") como nomes de ícone. | Os ícones dos canais ficam num mapa próprio tipado com `IconName`, ainda conferido pela varredura. `CHANNELS` não mudou para quem o usa. |
| (baixa) O [guia de identidade](../../identidade-visual/README.md) se contradizia: Source Sans 3 como fonte padrão, 6/10 px nos cantos dos controles e superfícies, 10 px na confirmação e Source Sans 3 nos títulos dos e-mails. | O guia passou a dizer o que os tokens aplicam: Roboto no aplicativo, no portal, nas telas públicas, nos e-mails e nos PDFs, e 8 px nos controles, nas superfícies e na confirmação. |

O enunciado pede controles de 36 px com raio de 6 px, superfícies de 10 px, badges em pílula, ícones de cantos vivos (Sharp) e cabeçalhos de tabela sem caixa alta. Foram mantidos o guia vigente e os tokens de 25/11/2026: 38 px, 8 px, selos contornados de 4 px, ícones de cantos arredondados (Rounded) e cabeçalhos de 12 px em caixa alta. A galeria `/dev/styleguide` continua mostrando o `Select` com cadastro. Ficaram como estão os rodapés com três ou mais ações ou ações condicionais (pular cobrança, salvar e emitir boleto, salvar e adicionar outra, opções de pagamento do portal, sessão expirada) e os rodapés de cartão.

**Verificações:** passaram `backend-style`, `backend-static`, `backend-tests` (1.580 testes, PostgreSQL com RLS, Redis e MinIO de teste), `frontend-types`, `frontend-lint` (tokens, 684 arquivos), `frontend-tests` (148 arquivos, 925 testes), `frontend-build`, `services-tests` e `e2e-types`. A falha da varredura de ícones nos canais do Atendimento apareceu entre a primeira e a segunda execução, por uma mudança feita fora desta revisão. Durante a validação final, outra sessão passou o Super Admin para a Satoshi (`styles/fonts/satoshi.css`, `styles/shadcn.css` e o guia). Essa decisão de identidade foi mantida: a troca vale só para o painel, pela variável `--identity-font-family` sob `data-shell="superadmin"`, sem cor nem medida fora dos tokens, e o aplicativo, o portal e as telas públicas seguem na Roboto. O pedido desta revisão falava em "Roboto em todo o app". A mesma sessão criou o `ActionChip`/`ActionChipButton` em `packages/ui` e trocou por ele o selo montado à mão das sugestões de audiência, preservando o `ModalActions` desta revisão no modal de revisão da sugestão. A acessibilidade foi revisada pelo código e pelos testes de interação, sem medição de contraste AA tela a tela. A verificação de Playwright foi de tipos.

### Revisão de 22/11/2026 06:07 (horário de Brasília)

**Status: íntegro.** Concluída a revisão iniciada às 04:15. Foram conferidos tokens e temas, `packages/ui` e seus usos no aplicativo, no Super Admin, no portal e nas telas públicas. Os cabeçalhos, cartões, filtros, abas, tabelas, modais e gavetas continuam compartilhados; o kit do painel fornece dados, permissões e composições do domínio, não um segundo catálogo visual. Sem alteração de backend, contrato de API ou regra de negócio.

| Achado | Correção e cobertura |
| --- | --- |
| Havia dois controles para pesquisar opções locais e um seletor com ícone próprio no editor de destinatários. | `Select` usa um único campo de formulário para valor, rótulo, foco e envio. A mesma lista oferece busca, ícone opcional e cadastro quando permitido; `Autocomplete` reutiliza o campo de pesquisa da lista, mas conserva a consulta remota. Atividades e destinatários usam `Select`. `SearchableSelect` ficou apenas como nome de compatibilidade do catálogo externo, sem implementação própria. Os testes cobrem teclado, opções desabilitadas, Escape dentro de filtros, valor enviado e criação assíncrona sem pedido duplicado. |
| O campo de telefone de um novo contato não deixava começar pelo `+`, e os destinatários tinham entradas locais sem a máscara comum. | A variante `phoneWithDdi` de `MaskedInput` formata o número nacional e conserva o prefixo internacional e seus dígitos enquanto a pessoa digita. Campos exclusivamente nacionais continuam com `phone`. Cobertura em `moneyInput.test.tsx` e no fluxo de nova conversa. |
| Uma falha ao consultar a agenda do atendimento parecia lista vazia, e alguns erros de preenchimento não eram mostrados. | Agenda e conversas distinguem carregamento, vazio e `ErrorCard` com nova tentativa. O formulário usa os erros de campo e o aviso do padrão do aplicativo; as buscas respeitam os 300 px. `SupportPage.test.tsx` cobre a falha, a recuperação e a indicação do campo inválido. Ver [Atendimento](../atendimento-whatsapp.md). |
| Na tabela em cartões, a tecla Tab ainda alcançava controles de um cabeçalho recortado. | Em `Table`, a seleção de página tem rótulo visível no celular e só o seletor **Ordenar por** oferece ordenação nesse tamanho. No desktop permanecem os botões das colunas. O teste de seleção verifica que marcar a página não perde itens escolhidos em outras páginas. A galeria demonstra uma tabela ordenável; o cenário Playwright de listagens inclui o percurso por teclado em 390 px. |

As correções da etapa anterior (busca global e de página, filtros e gaveta do mural público, rádios, contadores, selos, títulos e foco) estão detalhadas na entrada das 04:15. A galeria `/dev/styleguide` também mostra o seletor com cadastro e a máscara com DDI. Para a divergência entre o enunciado e o [guia vigente](../../identidade-visual/README.md), foram mantidos os valores do guia e dos testes: controles de 38 px com raio de 6 px, superfícies de 10 px, selos contornados de 4 px e ícones de cantos arredondados (**Rounded**).

**Verificações:** passaram `backend-style`, `backend-static`, `backend-tests` (1.508 testes, com PostgreSQL/RLS, Redis e MinIO de teste), `frontend-types`, `frontend-lint` (inclui tokens), `frontend-tests` (895 testes do aplicativo), `frontend-build`, `services-tests` e `e2e-types`. As falhas de backend da etapa anterior não se reproduziram. A verificação de Playwright foi de tipos, não uma execução no navegador; a revisão de acessibilidade se baseou no código e nos testes de interação, sem certificação visual AA tela a tela.

### Revisão de 22/11/2026 04:15 (horário de Brasília)

**Escopo:** aplicativo, Super Admin, portal e acesso público. Conferidos o catálogo de tokens, os papéis claro/escuro, os exports de `@orvya/ui`, os shells, as listagens, os formulários, a galeria e o kit do painel. As cópias antigas de cabeçalho, cartão, vazio, selo de situação, busca, filtro, modal, gaveta, tabela e abas citadas no catálogo não reapareceram. `StatusBadge` continua sendo a tradução de situações do domínio para `Badge`; `adminListing` fornece dados e ações para a `Table` e a `Pagination`, não outra tabela.

**Critério visual:** o guia v1.0 vigente e o teste de dimensões especificam 38 px nos controles compactos, raio de 6 px, superfícies de 10 px, selos de contorno com raio de 4 px e ícones de cantos arredondados (**Rounded**) na escala por papel (não 36 px, selos em pílula e Sharp). Preservados esses contratos, a Roboto 400 nos títulos e a exceção editorial de fonte no mural de notícias. A largura de 300 px das buscas de página é independente da altura dos controles.

| Achado | Correção e efeito para quem usa |
| --- | --- |
| Busca com dimensões divergentes e dois diálogos de pesquisa no celular | `HeaderSearch` compõe o mesmo `SearchBox` das páginas. Só a busca global expande e permanece aberta com foco; a largura das páginas não muda no hover. Os dois shells abrem um `Modal` com as sugestões dentro da superfície rolável e fecham ao navegar. Escape dispensa as sugestões sem apagar a pesquisa; limpar devolve o foco ao campo. |
| Categorias no painel e meios de pagamento montados com rádios locais | `RadioGroup variant="cards"` mantém nome, descrição, indisponibilidade e seleção por setas. Na matriz de mesclagem de contatos, `Radio` usa o grupo nativo por `name` entre as células: uma escolha por linha, com nome que contém o texto visível. A comparação e os dados enviados na mesclagem não mudaram. |
| Selos, links de metadados e contadores recriados | `Badge asChild`/`wrap` admite o próprio botão, link ou status, sem controle aninhado. Saíram `MetaBadge`, `partyChipClass` e usos locais da primitiva de badge. `Counter` usa o tom de `Badge`, mantém a quantidade completa acessível acima de 99 e é o mesmo nos shells, abas de alertas, calendário e conversas. O botão de reagendar inclui a data visível no nome. |
| Mural público com filtro, busca expansível, gavetas e estados próprios | `FilterButton`, `SearchBox`, `Chip`, `Modal placement="drawer"`, `EmptyState`, `Spinner` e `ErrorState` substituem as implementações locais. Preservados a busca de categoria sem acento, os limites de 15/3 publicações, a leitura pelo histórico e o formulário em andamento. O leitor devolve o foco à notícia de origem. Ver também [Acesso](../acesso.md). |
| Títulos, controles e tokens repetidos | `PageHeader` e os títulos avulsos de acesso, área de trabalho e retorno da conexão usam `PageTitle`; saíram as duas classes de título de acesso. Controles dos shells usam `Button`/`IconButton`. Raios de selo, controle e superfície vêm de `identity`; alturas e ícones das primitivas compactas usam a escala comum. O CSS de tema deixou de redefinir preto/branco literais; cores oficiais das bandeiras de pagamento, Pix e botão do Google ficam nos tokens do parceiro. O acesso usa o tema escuro do Orvya sem clonar uma paleta parcial e conserva os campos claros. |
| Indicação de foco ou de falha insuficiente | Campo inválido mantém o erro e recebe contorno adicional ao navegar por teclado. Um botão desabilitado com motivo continua focável, mas as setas não abrem seu menu. O login com Google anuncia o carregamento compacto e, em caso de falha, deixa de indicar `aria-busy` e oferece **Tentar novamente**. A área pública ganhou **Pular para o conteúdo**. |

**Cobertura:** `designSystem.test.tsx`, `designSystem.states.test.tsx`, `HeaderSearch.test.tsx`, `buttonReason.test.tsx`, `GoogleIdentityButton.test.tsx`, `LoginPage.test.tsx` e `tokens/resolve.test.mjs`. A galeria `/dev/styleguide` mostra a busca fixa, os filtros, os rádios em cartões, o selo interativo, os contadores e o carregamento compacto. Os cenários Playwright de contrato visual, edição de atividade e mesclagem foram atualizados; nesta revisão a verificação disponível para eles é **de tipos**, não uma execução nos navegadores nem uma certificação AA tela por tela.

**Verificações:** `frontend-types`, `frontend-lint` (tokens inclusive), `frontend-tests` (890 testes do aplicativo), `frontend-build`, `e2e-types`, `services-tests` e `backend-style` passaram nas execuções individuais. O lint detectou um grupo aninhado de cores dos parceiros incompatível com a estrutura de `identity.css`; o catálogo foi corrigido sem mudar o gerador nem o lint. `backend-static` apontou acesso à propriedade protegida `Model::$changes` em `ReleaseNews.php:30`; `backend-tests` (PostgreSQL com RLS, Redis e MinIO) apontou 11 casos de `ParidadeContratosTest` em que a fixture original materializa `serviceType: null` e o schema de faturamento atual omite a chave ausente. As duas falhas se reproduziram fora das alterações da interface. **Status:** interface revisada; aceitação da integridade do conjunto depende da validação final unificada.

### Revisão de 21/11/2026 12:49 (horário de Brasília)

**Status: íntegro.** As antigas cópias de cabeçalho, cartão, vazio, badge, busca, filtro, modal, gaveta, tabela e abas do kit não reapareceram. O painel continua usando os componentes de `@orvya/ui`. Mantidos os ícones de cantos arredondados (**Rounded**), conforme a seção Ícones do guia vigente. A revisão foi de código e testes; não foi uma medição visual de contraste em cada tela.

- **Código de uso único:** o cadastro fornecia um componente local, mas o login e o perfil recriavam o controle. `CodeInput`, em `packages/ui`, reúne rótulo, ajuda, erro e entrada numérica de seis dígitos com preenchimento automático, sem perder zeros à esquerda. Login, cadastro, recuperação de senha, confirmação obrigatória do celular e perfil usam a mesma implementação. A galeria `/dev/styleguide` tem um exemplo editável.
- **Categorias de emojis no Super Admin:** as abas locais só tratavam clique e não identificavam o painel correspondente. O seletor usa `Tabs`/`TabPanel`, com foco pelas setas, `Button` na grade e `EmptyState` para os recentes vazios. A escolha e o histórico local foram preservados.
- **Ordenação no celular:** sem ordenação explícita, a `Table` exibia a primeira coluna como crescente, impedindo selecioná-la diretamente. O seletor agora mostra “Ordenação padrão” até haver uma chave correspondente; as opções enviadas à consulta não mudaram. Os cartões de linha passaram ao raio de superfície `rounded-lg`.
- **Cobertura:** `components/codeInput.test.tsx`, `support/EmojiPicker.test.tsx`, `components/ui.test.tsx`, `superadmin/kit/listing.test.tsx` e `public/LoginPage.test.tsx` verificam entrada, nome e descrição acessíveis, estado inválido, navegação entre categorias e ordenação.
- **Verificações:** passaram `backend-style`, `backend-static`, `backend-tests` (1.506 testes), `frontend-types`, `frontend-lint` (incluindo tokens), `frontend-tests` (874 testes do app), `frontend-build`, `services-tests` e `e2e-types`. As falhas de backend e serviços da tentativa anterior não se reproduziram. Nenhuma alteração em regras de negócio, contratos ou backend nesta revisão.

### Revisão de 17/11/2026 20:48 (horário de Brasília)

**Status: íntegro.** Conferidas de novo as duplicações do catálogo (`AdminPageHeader`/`DetailHeader`,
`AdminCard`/`KeyValues`, `AdminEmpty`, `ToneBadge`, `SearchInput`/`FilterSearchInput`, `FilterBar`/`FilterMenu`,
`ActionModal`, `Drawer`/`DataTable` do kit, `AdminTable`, `PageTabs`): nenhuma voltou; o kit do Super Admin segue só com
`useUrlTab` e `useListParams`, e `ui.tsx` só com o que é do painel. A varredura das telas achou um componente recriado em
cinco lugares (copiar), peças montadas à mão no lugar das do design system e textos fora do padrão.

#### Achados e correções

1. **(média) Botão de copiar recriado em cada tela.** Havia um `CopyButton` só do Super Admin
   (`superadmin/billing/shared.tsx`, com o ✓ depois de copiar), um `CopyLine` no financeiro, `IconButton`s montados à mão
   no ODSign, `Button`s com o ícone em cada tela (perfil, plano, credenciamento do Asaas, WhatsApp da plataforma,
   redefinição de senha, portal) e duas chamadas diretas a `navigator.clipboard` (CNJ do processo e "Copiar todos os
   links" das cobranças), que fugiam do aviso padrão de falha (uma mostrava o erro cru do navegador). Agora há um só
   `CopyButton` em `packages/ui` (só ícone com `iconOnly`, ou com texto; `variant`, `size`, `block`, `disabled`) e a função
   `copyText`, que saiu de `apps/web/src/lib/clipboard.ts` (apagado) para o mesmo arquivo. Todos os usos foram migrados e a
   cópia do Super Admin foi apagada; o botão aparece na galeria.
2. **(média) Nomes acessíveis ambíguos ou sem o rótulo visível.** Os quatro botões de copiar do detalhe da fatura (Super
   Admin) se chamavam só "Copiar"; viraram "Copiar código no provedor", "Copiar link da fatura", "Copiar link do boleto" e
   "Copiar linha digitável". No credenciamento manual do webhook do Asaas, o campo "Token de autenticação" se chamava
   "Token do webhook" (WCAG 2.5.3); passou a "Token de autenticação do webhook".
3. **(média) Contraste abaixo do AA.** O "Criar conta" do ODSign era um `<button>` solto em `text-primary` (Azul Orvya,
   4,45:1 com texto de 14 px). Virou o `Button` `link` `inline`, em Azul Profundo, com foco e desabilitado do padrão.
4. **(média) Vazios em parágrafo solto.** Cartões e gavetas mostravam o vazio como texto cinza, enquanto as vizinhas usavam
   o `EmptyState` compacto (no mesmo arquivo do processo, as partes usavam o `EmptyState` e os processos relacionados, um
   parágrafo): atendimentos, processos relacionados e atividades em aberto do processo; últimos erros, histórico de versões
   e pedidos ao servidor (Super Admin › Operação); exceções de funcionalidade; prévia de planos; arquivos alterados da
   revisão; últimos envios das mensagens automáticas. Todos usam o `EmptyState` compacto, com a ilustração do lugar e o
   título sem ponto final.
5. **(baixa) Vazio filtrado com textos diferentes.** "Verifique a busca e os filtros selecionados." (cobranças), "Confira a
   busca e os filtros." (envelopes), "Ajuste o período ou os filtros." (atividade do painel), "Ajuste os filtros."
   (revisões) e vazios sem texto ou com outro título ("Nenhum tribunal corresponde aos filtros") na API de busca. Todos
   passaram a "Verifique os filtros selecionados.", com o título "Nenhum … encontrado".
6. **(baixa) Peças montadas à mão no lugar das do design system.** A barra de uso do plano ODSign era um `div` com
   `role="progressbar"` e cores próprias: virou a `ProgressBar` (tom de atenção a partir de 90%, valor lido como "x de y no
   mês"). O resumo da área de trabalho tinha um placeholder com `animate-pulse` próprio: virou o `Skeleton`. O formulário
   de atividades recriava o link de ação em linha (primitiva shadcn + classes de tamanho) e o portal e a área de trabalho
   usavam a primitiva `shadcn/button` em links comuns: passaram ao `Button` (`link` `inline` e `asChild`).
7. **(baixa) Código morto no kit.** O `UsageBar` de `superadmin/ui.tsx` não tinha nenhum uso; foi apagado (a barra de uso é
   a `ProgressBar`).
8. **(baixa) Textos de confirmação.** "Linha digitável copiado." (financeiro e portal) e o "Copiado." genérico em códigos e
   links do painel: cada cópia diz o que foi copiado, com a concordância certa ("Linha digitável copiada.", "Código PIX
   copiado.", "Link copiado.", "Endereço copiado.").

#### Testes acrescentados ou ajustados

- `components/copyButton.test.tsx` (novo): os testes de `copyText` que estavam em `lib/clipboard.test.ts` (mesmas
  asserções; o arquivo saiu com o módulo) e os do `CopyButton`: nome acessível do só ícone, ✓ e aviso depois da cópia e a
  volta ao ícone, variante com contorno e aviso padrão, falha com a alternativa manual e sem ✓, oculto sem texto e
  desabilitado com `disabled`.
- `superadmin/pages/support/OutreachDrawer.test.tsx`: o vazio dos últimos envios é localizado pelo título do `EmptyState`.
- Os testes que localizam "Copiar código", "Copiar número CNJ", "Criar conta" e os "Copiar" do WhatsApp continuam
  passando sem mudança (nomes preservados). Nenhum teste foi removido.

#### Observações (sem mudança de código)

- Mantida a observação anterior: o pedido cita os ícones de cantos vivos (Sharp), e o guia v1.0 em vigor adotou o **Rounded**, com
  16/18/20 px pelo papel do ícone; o código segue o guia.
- Ficaram de propósito: a lista de adicionais vazia dentro do formulário do plano (texto de apoio do campo, não um vazio
  de página), o aviso da plataforma no topo (`NoticeBanner`, com as cores escolhidas no painel, por isso o botão de fechar
  herda a cor do aviso) e os botões da grade da agenda e das listas de atividades, que são widgets
  próprios sobre as primitivas.

#### Verificações executadas

Depois das correções: `backend-style`, `backend-static`, `backend-tests` (1.445 testes, PostgreSQL com RLS, Redis e
MinIO de teste), `frontend-types`, `frontend-lint` (tokens, 660 arquivos), `frontend-tests` (138 arquivos, 866 testes),
`frontend-build`, `services-tests` e `e2e-types` — todas aprovadas. A validação final do `finish` roda as nove numa
única cópia do código.

### Revisão de 15/11/2026 12:33 (horário de Brasília)

**Status: íntegro.** As duplicações apontadas no catálogo já não existem: `AdminPageHeader`/`DetailHeader`,
`AdminCard`/`KeyValues`, `AdminEmpty`, `ToneBadge`, `SearchInput`/`FilterSearchInput`, `FilterBar`/`FilterMenu`,
`ActionModal`, o `Drawer` e o `DataTable` do kit, `AdminTable` e `PageTabs` foram consolidados em `PageHeader`, `Card`
(com `rows`), `EmptyState`, `Badge`/`StatusBadge`/`StatusDot`, `SearchBox`/`SearchField`, `FilterButton`/`FilterPanel`,
`Modal`/`FormModal`/`useConfirm`, `Table`/`Pagination` com `adminListing` e `Tabs` com `useUrlTab` (os testes antigos
foram substituídos por `formModal.test.tsx`, `kit/listing.test.tsx` e `kit/tabs.test.tsx`). A revisão correu em duas
sessões; a segunda conferiu o que a primeira deixou e continuou a varredura das telas.

#### Achados e correções

1. **(média) Busca com semântica diferente conforme a tela.** O `SearchField` saía como `searchbox`, o `SearchBox` direto
   como `textbox` no aplicativo e como `searchbox` no Super Admin (cada tela lembrava ou não de passar o tipo). Agora o
   `SearchBox` é sempre `type="search"`; os `type="search"` repetidos nas telas do painel e na galeria saíram.
2. **(média) `StatusBadge` usado como seletor de cor.** Status inventados só para pegar um tom: "Titular" como `TRIAL`,
   "Modo de testes" como `QUEUED`, "Em atendimento" como `PAST_DUE`, situações de cupons, avisos, e-mails e integrações,
   e o tipo da fatura em vermelho (`CANCELED`) na aba do escritório e em azul (`QUEUED`) na lista de cobranças. A
   integração do escritório mostrava o código cru "ERROR". Esses casos usam o `Badge` com o tom explícito (o tipo da
   fatura em azul nas duas telas; "Com erro" no lugar de "ERROR"); o `StatusBadge` ficou para as situações reais.
3. **(média) Nome acessível sem o rótulo visível (WCAG 2.5.3).** "Monitoramento" se chamava "Monitorar este recurso"
   (recurso e desdobramento), "País emissor" se chamava "Passaporte emissor" (contato), "Corrigir linhas rejeitadas
   (CSV)" se chamava "Linhas rejeitadas" (importação) e a zona do `FileDrop` deixava de fora o texto do botão visível
   ("Enviar documentos"). Os campos passam a ser nomeados pelo rótulo (ou por um nome que o contém) e a zona inclui o
   texto do botão.
4. **(média) Falha de carregamento apresentada como vazio ou texto solto.** O vínculo de cobrança a lançamento mostrava
   "Nenhum lançamento compatível" quando a consulta falhava; o título do documento gerado, a situação do repositório
   na troca de versão, o convite e o cadastro com Google mostravam a falha em parágrafo ou `Banner`. Todos usam o
   `ErrorCard` (com "Tentar novamente" onde repetir faz sentido). Na sessão anterior, o mesmo foi feito no
   credenciamento de cobranças, na memória de cálculo, no envelope do ODSign, nos filtros financeiros dos relatórios,
   no seletor de títulos de atividade e nas gavetas do Atendimento (assistente, ajustes, modelos e mensagens
   automáticas); a lista de conversas separou falha (`ErrorState`) de vazio (`EmptyState`).
5. **(média) Escolha de lançamento fora do padrão.** O `LinkEntryModal` usava `role="option"` com um botão dentro, sem
   navegação por teclado. Passou a usar o `RadioGroup` num `Field`, como o vínculo com contatos (`LinkContactModal`), e
   o mesmo quadro de contexto.
6. **(média) Filtro de situação dos processos fora do botão único.** A situação era um menu solto ao lado do "Filtrar";
   foi para o mesmo painel, com etiqueta removível e contagem (sessão anterior).
7. **(baixa) Ajuda "ⓘ" sem teclado e ícone duplicado.** A dica do título do recurso/desdobramento estava num `span` sem
   foco e entrava no nome do diálogo: virou o texto de apoio do modal (`description`). A dica da data da tarefa usava um
   `span` com `tabIndex` em azul: virou o `IconButton` `icon-xs` dos demais campos. O aviso de vagas do recurso trazia um
   segundo ícone dentro do `Banner`.
8. **(baixa) Ações recriadas.** "+ Adicionar recorrência" com o "+" digitado virou `AddLink`; "Remover recorrência" e a
   remoção de arquivo do `FileDrop` usavam a primitiva sem dica e viraram `IconButton`; as voltas montadas à mão (fatura
   do painel, processo no portal e "Voltar aos planos" no checkout) viraram `BackLink` ("Planos"); o campo de arquivo
   nativo do certificado das consultas judiciais virou `FileDrop` (mesmo formato e limite de 1 MB). Na sessão anterior:
   o "TIPO: CLIENTE" do contato virou `Badge` no `PageHeader`, a etiqueta do contato vinculado no ODSign virou `Chip`
   (que ganhou `icon` e `removeLabel`), os selos de tipo de andamento com cores soltas viraram `Badge`, o botão da pessoa
   e a versão ficaram iguais no escritório e no painel (`ShellUser`) e o "Voltar ao app" virou item do menu.
9. **(baixa) Textos divergentes.** Reticências de três pontos em placeholders e no padrão do `SearchBox` e do
   `RichTextEditor`; "Tentar de novo" no WhatsApp da plataforma; limite de arquivo como "1024 KB"; artigos de ajuda com
   "25.0 MB", "+ Adicionar recorrência" e os placeholders antigos. Padronizados, e os artigos de ajuda acompanham a tela.
   Na sessão anterior: rótulos de carregamento com "…", títulos de vazio sem ponto final e os artigos de processos,
   cálculos e contatos.
10. **(baixa) Raios fora da identidade.** Superfícies com `rounded-xl`/`rounded-2xl` (envelope e
    destinatário do ODSign) foram para 10 px; a faixa colorida do destinatário acompanha o novo raio.

#### Testes acrescentados ou ajustados

- `components/designSystem.states.test.tsx` (novo, sessão anterior): erro único, carregamento, vazio, avisos, selos,
  contador, avatar, etiqueta removível, navegação de período, seção recolhível, segmentado, interruptor, linhas
  repetíveis, matriz, menu secundário e guia; nesta sessão, o `FileDrop` (nome com o rótulo do botão, limite em "1 MB",
  remoção pela ação da linha).
- `modules/matters/MatterSubFormModal.test.tsx`: recurso nomeado pelos rótulos, texto de apoio do diálogo e um só ícone
  no aviso.
- `modules/charges/BulkChargeActions.test.tsx`: escolha do lançamento pelo `RadioGroup` e erro com "Tentar novamente"
  no lugar do vazio.
- `components/ui.test.tsx`, `modules/reports/ReportsPage.test.tsx` e os E2E `10-calendar`, `10-activities` e
  `09-plan-checkout`: busca como `searchbox`, "Adicionar recorrência" e o `BackLink` "Planos". Na sessão anterior:
  `layouts/ShellSidebar.test.tsx`, `layouts/SuperAdminShell.test.tsx`, `BulkChargeActions.test.tsx` e os E2E
  `20-f08-contacts`, `30-superadmin` e `40-superadmin-panel`. Nenhum teste foi removido.

#### Observações (sem mudança de código)

- O pedido da revisão cita os ícones de cantos vivos (Sharp); o guia v1.0 em vigor adotou o **Rounded** (cantos iguais aos do
  logo e dos controles), com 16/18/20 px pelo papel do ícone, e o código segue o guia.
- O vazio filtrado tem o mesmo título e texto em todas as listagens; o botão "Limpar filtros" dentro dele aparece nas
  listagens do painel montadas com `adminListing` (e em Planos e Alvos), enquanto as do aplicativo limpam pelas
  etiquetas dos filtros. Unificar pede decidir um dos dois formatos para todas as telas.
- Tamanhos tipográficos próprios ficam só onde imitam outro meio: balões do WhatsApp no Atendimento e blocos da agenda.
- Durante a revisão, outros arquivos mudaram fora dela (ex.: `site/promotion.test.ts`); as verificações foram rodadas
  de novo sobre o estado atual.

#### Verificações executadas

No início da sessão, sobre o que a sessão anterior deixou, e de novo depois das correções: `backend-style`,
`backend-static`, `backend-tests` (1.400 testes, PostgreSQL com RLS, Redis e MinIO de teste), `frontend-types`,
`frontend-lint` (tokens), `frontend-tests` (133 arquivos, 821 testes), `frontend-build`, `services-tests` e `e2e-types`
— todas aprovadas. A validação final do `finish` roda as nove numa única cópia do código.
