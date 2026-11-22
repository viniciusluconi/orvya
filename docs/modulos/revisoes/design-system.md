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
  `src/shadcn`: `Button`/`IconButton`; `CopyButton` e `copyText` (cópia para a área de transferência); campos (`Field`, `TextInput`, `Select`, `Textarea`, `Checkbox` único,
  `RadioGroup`, `Switch`, `Segmented`, `PasswordInput`, `ColorInput`, `MaskedInput`/`MoneyInput`, `DateInput`,
  `TimeInput`, `Autocomplete`, `SearchableSelect`, `MentionInput`, `RichTextEditor`, `FileDrop`); busca e filtros
  (`SearchBox`, `SearchField`, `FilterButton`/`FilterPanel`/`FilterTrigger`/`FilterChips`, `MultiSelectFilter`);
  listagens (`Table`, `TableSurface`, `RowMenu`, `BulkBar`, `Pagination`, `COLUMN_WIDTH`); estrutura (`PageHeader`,
  `BackLink`, `Card`, `Kpi`/`KpiRow`, `Tabs`/`TabPanel`, `SecondarySidebar`, `FormSection`, `Disclosure`,
  `DescriptionList`, `Toolbar`, `PeriodNav`, `CodeBlock`); estados (`Spinner`, `Skeleton`, `EmptyState`, `ErrorState`,
  `Banner`, `ProgressBar`); selos (`Badge`, `Chip`, `StatusDot`, `Counter`, `Avatar`, `EntityIcon`); sobreposições
  (`Modal`, `FormModal`, gaveta por `placement="drawer"`, `Popover`, `Dropdown`, `Tooltip`, `useConfirm`, `useToast`,
  `useDraftGuard`); marca e ilustrações (`Logo`, `LogoSymbol`, `SuperAdminLogo`, `Illustration`, `Icon` com a escala
  `--icon-*`).
- **Composições do aplicativo** (`frontend/apps/web/src/components`): `ErrorCard` (traduz erros da API para o
  `ErrorState`), `StatusBadge` (dicionários de situação → `Badge`), `AddButton`, `BulkTable`, `HeaderSearch` (a única
  busca que expande), `NavigationBreadcrumb`, `ThemeToggle`.
- **Shells** (`frontend/apps/web/src/layouts`): `AppShell`, `SuperAdminShell`, `PortalShell`, `PublicLayout`, o menu
  lateral comum (`ShellSidebar`) e as peças do cabeçalho e do rodapé comuns (`ShellUser`: botão da pessoa e versão).
- **Kit do Super Admin**: `modules/superadmin/kit` (só os hooks `useUrlTab` e `useListParams`) e `modules/superadmin/ui.tsx`
  (permissões do painel, filtros na URL, `adminListing` para a `Table`/`Pagination`, `TenantLink`, avisos de operação,
  teste de conexão, `CsvButton`). Nenhuma peça visual de uso geral mora no kit.

## Pontos de entrada

- Galeria: `/dev/styleguide` (`frontend/apps/web/src/pages/StyleguidePage.tsx`), com todos os componentes que ficaram.
- Telas: `frontend/apps/web/src/modules/*` (aplicativo), `modules/superadmin/*` (painel), `modules/portal/*` (portal) e
  `frontend/apps/web/src/pages/*` e `site/*` (telas públicas e site).
- Testes dos componentes compartilhados: `components/designSystem.test.tsx`, `components/designSystem.states.test.tsx`,
  `components/copyButton.test.tsx`, `components/ui.test.tsx`, `components/ui.audit.test.tsx`, `components/formModal.test.tsx`, `components/feedback.test.tsx`,
  `components/drawerSlide.test.tsx`, `components/Select.test.tsx`, `components/moneyInput.test.tsx`,
  `components/calendar.test.tsx`, `components/Autocomplete.test.tsx`, `components/MentionInput.test.tsx`,
  `components/ModalNavigation.test.tsx`, `components/icons.coverage.test.ts`, `components/illustrations.test.tsx`,
  `components/font-weights.test.ts`, `lib/ux-integrity.test.tsx`, `modules/superadmin/kit/listing.test.tsx` e
  `kit/tabs.test.tsx`, os testes dos shells em `layouts/` e `packages/tokens/{resolve,usage}.test.mjs`.

## Regras importantes

- Um componente por função: o que é de uso geral fica em `packages/ui`; o kit do Super Admin só compõe o que é do
  painel. Nenhum módulo recria botão, campo, máscara, data, busca, filtro, tabela, paginação, selo, cartão, modal,
  gaveta, abas, cabeçalho ou estados de carregamento, vazio e erro. Primitivas shadcn (`@orvya/ui/shadcn/*`) só em
  widgets próprios (grade da agenda, quadro do CRM, matrizes, linha do tempo dos andamentos, gráficos).
- Identidade v1.0: botões e campos de 36 px com raio de 6 px; superfícies com 10 px (`rounded-lg`); badges com fundo
  transparente, contorno de 1 px no tom do texto, cantos de 4 px e texto de 9 px em caixa alta; Material Symbols Rounded
  pela escala `--icon-*` (16 px junto de texto pequeno, 18 px nos
  botões com texto, 20 px nos botões só de ícone); cabeçalhos de tabela em 13 px semibold sem caixa alta; Roboto em
  tudo (corpo, códigos e títulos). Títulos usam peso 400.
- Busca: `SearchBox` de 300 px fixos, sem fundo, só a borda `--search-border`, sempre `type="search"` (papel
  `searchbox`); só a pesquisa do cabeçalho expande. Filtros da página num só botão (`FilterButton`/`FilterPanel`), com
  as etiquetas removíveis (`FilterChips`/`Chip filter`) abaixo.
- Estados: carregamento com `Spinner` ("Carregando…") ou `Skeleton`; vazio com `EmptyState` (compacto em abas, cartões
  e listas; filtrado com "Verifique os filtros selecionados."); falha de carregamento com `ErrorState`/`ErrorCard`
  (título, motivo, referência para o suporte e "Tentar novamente"), nunca um vazio nem um texto solto.
- Selos: `StatusBadge` só para situações de verdade (códigos dos dicionários); papéis, tipos e rótulos próprios usam o
  `Badge` com o tom explícito. `StatusDot` é a bolinha de situação, sempre com texto ao lado ou `label`.
- Acessibilidade: o nome acessível contém o rótulo visível (o `Field` nomeia o controle pelo rótulo; `aria-label` só
  para desambiguar, contendo o rótulo); a ajuda "ⓘ" é um `IconButton` `icon-xs` (alcançável pelo teclado); texto de
  apoio de modal vai em `description`; escolha de um entre vários é `RadioGroup`; ação destrutiva pede confirmação.
- Textos: reticência tipográfica ("…") nos avisos de andamento e no placeholder padrão ("Pesquise algo…"); placeholders
  de seleção sem reticências ("Selecione o tribunal"); "Tentar novamente" para repetir; voltas pelo `BackLink` com o
  nome do destino.
- Copiar: sempre o `CopyButton` (só ícone ao lado do valor, com o nome "Copiar <o quê>", ou com texto); fora de botão
  (item de menu, ação em lote, valor buscado na API), `copyText`. Os dois dão o mesmo retorno: ✓ no botão por 1,5 s, aviso
  "<O quê> copiado." e, na falha, "Não foi possível copiar. Selecione o texto e copie manualmente." Nada chama
  `navigator.clipboard` direto.
- Links de ação no meio do texto ou abaixo de um campo: `Button variant="link" size="inline"` (Azul Profundo, AA), nunca
  um `<button>` solto nem a primitiva shadcn com classes próprias.

## Integridade

### Revisão de 21/11/2026 12:49 (horário de Brasília)

**Status: íntegro.** As antigas cópias de cabeçalho, cartão, vazio, badge, busca, filtro, modal, gaveta, tabela e abas do kit não reapareceram. O painel continua usando os componentes de `@orvya/ui`. Mantido o Material Symbols **Rounded**, conforme a seção Ícones do guia vigente. A revisão foi de código e testes; não foi uma medição visual de contraste em cada tela.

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

- Mantida a observação anterior: o pedido cita "Material Symbols Sharp", e o guia v1.0 em vigor adotou o **Rounded**, com
  16/18/20 px pelo papel do ícone; o código segue o guia.
- Ficaram de propósito: a lista de adicionais vazia dentro do formulário do plano (texto de apoio do campo, não um vazio
  de página), o aviso da plataforma no topo (`NoticeBanner`, com as cores escolhidas no painel, por isso o botão de fechar
  herda a cor do aviso) e os botões da grade da agenda, do quadro do CRM e das listas de atividades, que são widgets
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
10. **(baixa) Raios fora da identidade.** Superfícies com `rounded-xl`/`rounded-2xl` (envelope, cartões do CRM,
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

- O pedido da revisão cita "Material Symbols Sharp"; o guia v1.0 em vigor adotou o **Rounded** (cantos iguais aos do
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
