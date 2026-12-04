# Prompt: aplicar o tema Orvya (Astryx) no app, em todos os componentes, com revisão de telas

> **Como usar:** abra uma sessão nova do Claude Code em `/opt/orvya` e cole o texto a partir de **"Prompt"**, ou peça: "siga o prompt de `docs/identidade-visual/prompt-tema-astryx.md`".
>
> Gerado em 02/12/2026 a partir do tema criado no playground do Astryx (astryx.atmeta.com/playground) e de uma análise do código do Orvya feita no mesmo dia. Antes de começar, confira se os caminhos e as contagens citados ainda valem.

---

## Prompt

### 1. Missão

Aplicar no Orvya o tema "Orvya" definido no playground do Astryx em 02/12/2026: paletas clara e escura, tipografia IBM Plex, raios, alturas, sombras, movimento e o desenho de **todos** os componentes. Depois, revisar **todas** as telas, nos dois temas, no desktop e no celular, e corrigir tudo o que quebrar.

O resultado precisa parecer um produto só: sóbrio, legível e consistente para quem passa o dia em processos, prazos, publicações e cálculos.

**A cor primária continua a atual do Orvya:** `#006ED5` no claro e `#79B0E7` (Céu) no escuro, com a escala azul atual. É decisão do dono e prevalece sobre o azul-tinta (`#224FA7`) da primeira versão do tema. Se o arquivo `Orvya-theme.ts` exportado antes trouxer `#224FA7`, ignore esse valor: **este prompt é a fonte da verdade.**

**Dentro do escopo:**
- app web (`frontend/`), com Super Admin e Portal do cliente;
- e-mails (backend);
- PDFs, DOCX e planilhas (`services/engine` e `XlsxStream`);
- pastas de fonte no nginx;
- documentação de identidade visual.

**Fora do escopo:**
- site orvya.net;
- apps de iPhone e Android, que têm repositórios próprios;
- ODSign (não mexer);
- logotipo, favicon e ícones das lojas, que continuam como estão;
- ícones da interface, que continuam no Lucide.

### 2. Regras do projeto (obrigatórias)

1. **Idioma:** escreva tudo em português do Brasil, com acentos: comentários, textos e relatório.
2. **Não publique nada.** Não peça versão, não faça deploy e não religue o HMR da produção, que está desligado por decisão do dono. No fim, mostre o resultado e pergunte.
3. **Commit:** não faça commit nem push sem o dono pedir.
4. **Antes de editar, rode `git status`.** Há alterações de versões anteriores que saíram sem commit (2.3.5 a 2.3.11). Pergunte ao dono se elas devem ser commitadas antes, para o tema entrar isolado e fácil de reverter. Não misture as duas coisas.
5. **Ambiente de revisão:** não suba pilhas de teste no servidor sem o OK explícito do dono. Pergunte antes (seção 7.1), use um nome de projeto próprio e dados fictícios, e derrube tudo ao fim. Nunca teste na produção e nunca use dados reais de clientes em capturas.
6. **Downloads:** antes de baixar as fontes, diga ao dono o nome, a origem e o tamanho dos arquivos e espere o OK.
7. **Testes:** atualize os que fixam valores do tema (seção 9). Só rode suítes, portões, lint e `tsc` quando o dono pedir. Antes de qualquer pedido de versão, o `tsc` é obrigatório e roda num `node:22` descartável, porque o host não tem `node_modules`.
8. **Só tokens:** cor, fonte, raio, sombra e duração vêm sempre de tokens. O `packages/tokens/lint-hex.mjs` barra hex fixo. Não escreva valores visuais direto nos componentes; se faltar um token, crie-o no `tokens.json`.
9. **Modo escuro:** o Orvya troca de tema pela classe `.dark` no `<html>`, não por `color-scheme`. **Não use `light-dark()`.** Defina o valor claro em `:root` e o escuro em `.dark`, como o `shadcn.css` já faz.
10. **ODSign:** não mexa. O módulo `modules/odsign` só herda os tokens; a cor `--odsign` e as cores de parceiros (`partner-*`) continuam como estão.

### 3. Como o tema funciona hoje (leia antes de mudar)

| Peça | Onde | Observação |
|---|---|---|
| Fonte da verdade | `frontend/packages/tokens/tokens.json` | Grupos `font`, `text`, `heading`, `line-height`, `letter-spacing`, `color`, `space`, `radius`, `shadow`, `control-h`, `size`, `transition`, `motion`, `palette`, `identity` (132 variáveis) e `email` |
| Gerador | `node frontend/packages/tokens/build.mjs` | Gera `dist/` (`identity.css`, `tokens.css`, `layout.css`, `tokens.ts`, `flat.json`). Roda no host (Node 26, só módulos nativos). |
| Lint | `node frontend/packages/tokens/lint-hex.mjs frontend/apps/web/src frontend/packages/ui/src` | Barra hex fixo e confere se `dist/identity.css` é a saída atual do gerador |
| Papéis semânticos | `frontend/apps/web/src/styles/shadcn.css` | `:root` (claro), `.dark` (escuro), Super Admin (`--sa-*`) e `@theme inline` do Tailwind 4 (fontes, raios, cores). Não há hex: tudo aponta para `--identity-*`. |
| Regras globais | `frontend/apps/web/src/styles/global.css` | Regras por `data-slot` (ex.: cabeçalho de tabela em 11 px e caixa alta, botões em 0,875rem/500) |
| Componentes | `frontend/packages/ui/src/shadcn/*` (44), `frontend/packages/ui/src/components/*` (35), `frontend/apps/web/src/components`, `layouts` e `modules/superadmin/kit` | O código tem 439 referências diretas a `--identity-*` |
| Fonte atual | `styles/fonts/inter.css` e `apps/web/public/assets/fonts/inter/` | `/assets/fonts` tem cache imutável de 1 ano: ponha a versão no nome do arquivo |
| nginx | `infra/nginx/default.conf` (linha ~125) e `default.hmr.conf` (~98) | A regex das pastas de fonte só aceita `ubuntu`, `noto-sans`, `orvya-sans`, `aleo`, `commissioner` e `inter` |
| E-mails | `backend/app/Core/Services/MailTemplates.php` e `backend/resources/orvya/tokens.json` | A cópia de tokens do backend está desatualizada (ex.: semibold 500). Os `@font-face` da Inter estão nas linhas ~420. Há `#006ED5` fixo em `EmailChannel.php`, `EmailPublicController.php` e `EmailAdminService.php`; a cor continua, mas troque por token se der. |
| PDFs e DOCX | `services/engine/src/core/fonts.ts` (pdfkit), TTF em `services/engine/public/fonts/` e `infra/docker/engine.Dockerfile` | O Dockerfile copia `Inter*.ttf` e confere com `fc-list`. Os PDFs são quase todos em cinza (6 hex em 3 arquivos). |
| Planilhas | `backend/app/Core/Support/XlsxStream.php` | Fonte "Inter" no XML de estilos |
| Styleguide | rota `/dev/styleguide` (`apps/web/src/pages/StyleguidePage.tsx`) | Só aparece no modo de desenvolvimento |
| Documentação | `docs/identidade-visual/README.md` | Descreve a paleta e os tokens atuais; atualize no fim |

### 4. Especificação do tema (fonte da verdade)

**Conceito:** sóbrio e institucional, fácil de ler em sessões longas e com muitos dados. A cor fica para ação e status. Os neutros passam a ser ardósia (cinza levemente azulado) e substituem os cinzas puros adotados em 26/11/2026.

#### 4.1 Cores (papéis do Astryx)

| Token do Astryx | Papel | Claro | Escuro |
|---|---|---|---|
| `--color-accent` | Ação primária, links, foco, controles marcados | `#006ED5` | `#79B0E7` |
| `--color-accent-muted` | Fundo de item selecionado, destaque suave | `#D9E9F8` | `#203B5E` |
| `--color-on-accent` | Texto e ícone sobre o destaque | `#FFFFFF` | `#111419` |
| `--color-text-accent` | Links e texto em destaque | `#006ED5` | `#91BEF7` |
| `--color-neutral` | Fundo de botão neutro e de chips | `#131B29` a 6% | `#DCE4F2` a 10% |
| `--color-overlay` | Camada atrás de modais | `#0B1220` a 48% | `#05080E` a 70% |
| `--color-overlay-hover` | Hover sobre superfícies | `#131B29` a 5% | `#FFFFFF` a 5% |
| `--color-overlay-pressed` | Pressionado | `#131B29` a 10% | `#FFFFFF` a 10% |
| `--color-text-primary` | Texto principal | `#131B29` | `#EAEDF2` |
| `--color-text-secondary` | Texto secundário | `#505868` | `#A8AEBA` |
| `--color-text-disabled` | Texto desabilitado | `#989FAA` | `#5F636C` |
| `--color-on-dark` / `--color-on-light` | Texto sobre fundo escuro / claro | `#FFFFFF` / `#131B29` | iguais |
| `--color-icon-primary` | Ícones principais | `#262E3D` | `#D7DBE2` |
| `--color-icon-secondary` | Ícones atenuados e placeholder | `#6A7281` | `#959CA7` |
| `--color-icon-disabled` | Ícones desabilitados | `#989FAA` | `#5F636C` |
| `--color-background-surface` | Superfícies da casca (cabeçalho, menu, conteúdo) | `#FFFFFF` | `#1D2127` |
| `--color-background-body` | Fundo de página atrás de cartões | `#F4F6F9` | `#111419` |
| `--color-background-muted` | Áreas atenuadas | `#EDF0F5` | `#1B1E24` |
| `--color-background-card` | Cartões | `#FFFFFF` | `#161A20` |
| `--color-background-popover` | Flutuantes (menus, popovers, toast) | `#FFFFFF` | `#1F232A` |
| `--color-background-inverted` | Tooltip e superfícies invertidas | `#121E33` | `#F1F3F8` |
| `--color-background-error-inverted` | Aviso de erro invertido | `#9E2225` | `#CE3537` |
| `--color-success` / `-muted` | Sucesso | `#12773D` / `#D9F6DF` | `#50C277` / `#50C277` a 22% |
| `--color-error` / `-muted` | Erro, prazo vencido, ação destrutiva | `#C22826` / `#FDE2E1` | `#FB756E` / `#FB756E` a 18% |
| `--color-warning` / `-muted` | Alerta, **só como preenchimento** (pontos, barras), nunca como texto | `#F4AF2D` / `#FEEBC0` | `#F4AF2D` / `#F4AF2D` a 20% |
| `--color-border` | Bordas e divisórias | `#131B29` a 10% (≈ `#E7E8EA` sobre branco) | `#DCE4F2` a 10% (≈ `#2A2E35` sobre o cartão) |
| `--color-border-emphasized` | Borda de campos | `#C6CBD3` | `#484D56` |
| `--color-skeleton` | Esqueleto de carregamento | `#E2E5EA` | `#2F3339` |
| `--color-shadow` | Cor das sombras | `#0B1220` a 12% | `#000000` a 40% |
| `--color-tint-hover` | Mistura do hover do destaque | `#0B1220` | `#FFFFFF` |

**Cores de categoria** (etiquetas). Em todas, use texto principal por cima: o contraste fica acima de 12:1 no claro e acima de 10:1 no escuro.

| Categoria | Claro | Escuro |
|---|---|---|
| Azul | `#CAE0FF` | `#25364F` |
| Ciano | `#BAE7F4` | `#103B46` |
| Cinza | `#DADEE6` | `#32363C` |
| Verde | `#C8E8CD` | `#223D27` |
| Laranja | `#F8D7BE` | `#492F1A` |
| Rosa | `#FAD1E0` | `#4A2A37` |
| Roxo | `#E5D6F9` | `#3B2F4A` |
| Vermelho | `#FED2CD` | `#4C2B28` |
| Verde-água | `#BAE9E0` | `#103E37` |
| Amarelo | `#F5E4B0` | `#3F3414` |

#### 4.2 Contraste já medido (WCAG)

- **Primária no claro:** `#006ED5` dá 5,01:1 sobre branco e 4,63:1 sobre `#F4F6F9`. Cai abaixo de AA sobre `#EDF0F5` (4,39:1) e sobre `#D9E9F8` (4,05:1).
  - **Regra:** texto azul sobre fundo atenuado, destaque suave ou seleção usa `#0058AA` (primary-700), que dá 6,18:1 e 5,70:1.
  - Texto de item selecionado usa o texto principal (13,9:1 sobre `#D9E9F8`).
- **Botão primário:** texto branco dá 5,01:1 sobre `#006ED5` e 7,06:1 sobre o hover `#0058AA`.
- **Primária no escuro:** `#79B0E7` dá 8,06:1 sobre `#111419`, 7,63:1 sobre `#161A20`, 6,89:1 sobre `#1F232A` e 4,96:1 sobre `#203B5E`.
  - Texto `#111419` sobre `#79B0E7`: 8,06:1.
  - Link `#91BEF7`: 9,59:1 sobre `#111419`.
- **Textos no claro:** o principal dá 17,3:1 sobre branco. O secundário `#505868` dá 7,15:1 sobre branco e 6,26:1 sobre `#EDF0F5`. O ícone secundário `#6A7281` dá 4,84:1.
- **Status no claro:** `#12773D` dá 5,63:1 sobre branco e `#C22826`, 5,79:1.
  - Texto sobre o fundo suave: verde `#0E6936` 5,88:1, âmbar `#8A560C` 5,23:1, vermelho `#A21A1B` 6,35:1, e `#C22826` sobre `#FDE2E1` 4,73:1.
  - Texto principal sobre `#F4AF2D`: 9,06:1.
- **Status no escuro** (texto sobre o fundo suave misturado no cartão): verde `#9FE4B1` 7,76:1, âmbar `#FCD180` 8,00:1, vermelho `#FFB4AD` 7,83:1.
- **Tooltip:** branco sobre `#121E33` dá 16,7:1; `#131B29` sobre `#F1F3F8` dá 15,6:1.

#### 4.3 Tipografia

- **Família de texto e títulos:** `"IBM Plex Sans", "Helvetica Neue", Arial, system-ui, sans-serif`. Não há corte "Display": os títulos usam Plex Sans SemiBold.
- **Família de código:** `"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace`.
- **Escala:** base de 15 px, proporção 1,2 arredondada.
  - sm: 13 px (0,8125rem)
  - base: 15 px (0,9375rem)
  - lg: 18 px (1,125rem)
  - xl: 22 px (1,375rem)
  - 2xl: 26 px (1,625rem)
- **Estilos:**

  | Estilo | Tamanho | Peso | Entrelinha |
  |---|---|---|---|
  | H1 | 2xl | 600 | 32 px (1,2308) |
  | H2 | xl | 600 | 28 px (1,2727) |
  | H3 | lg | 600 | 24 px (1,3333) |
  | Corpo | base | 400 | 24 px (1,6) |
  | Rótulo | base | 500 | 24 px (1,6) |
  | Apoio | sm | 400 | 20 px (1,5385) |

- **Espaçamento entre letras:** títulos com `letter-spacing: -0.01em`. O Orvya já tem `title -0.01em` e `display -0.02em` para 32 px ou mais.
- **Números em tabela:** `font-variant-numeric: tabular-nums`.
- **Adaptação de densidade (permitida):** em células de tabela, itens de menu e controles, use entrelinha de 20 px. O 1,6 vale para texto corrido (descrições, publicações, notas).

#### 4.4 Espaçamento

Grade de 4 px; no Astryx, de 0,125rem a 3rem. O Orvya já usa `space` em 2/4/8/12/16/20/24/28/32/36/40/44 px: mantenha e ajuste só onde o componente pedir (seção 6).

#### 4.5 Raios

| Nível | Valor |
|---|---|
| Nenhum | 0 |
| Interno | 4 px (0,25rem) |
| Elemento | 6 px (0,375rem) |
| Contêiner | 8 px (0,5rem) |
| Página | 12 px (0,75rem) |
| Chat | 16 px (1rem) |
| Total | 9999px |

**Raio aninhado:** raio externo = raio interno + padding. Exemplo: menu com 4 px de padding e itens de 4 px fica com 8 px.

#### 4.6 Tamanhos de controle

sm 28 px, md 36 px, lg 44 px.

#### 4.7 Sombras (claro em `:root`, escuro em `.dark`)

| Sombra | Claro | Escuro |
|---|---|---|
| Baixa | `0 1px 2px oklch(0.22 0.03 262 / 6%), 0 1px 3px oklch(0.22 0.03 262 / 8%)` | `0 1px 2px oklch(0 0 0 / 30%), 0 1px 3px oklch(0 0 0 / 40%), inset 0 0 0 1px oklch(1 0 0 / 6%)` |
| Média | `0 2px 4px oklch(0.22 0.03 262 / 6%), 0 6px 16px oklch(0.22 0.03 262 / 10%)` | `0 2px 4px oklch(0 0 0 / 35%), 0 6px 16px oklch(0 0 0 / 50%), inset 0 0 0 1px oklch(1 0 0 / 9%)` |
| Alta | `0 4px 8px oklch(0.22 0.03 262 / 8%), 0 16px 32px oklch(0.22 0.03 262 / 14%)` | `0 4px 8px oklch(0 0 0 / 45%), 0 16px 32px oklch(0 0 0 / 65%), inset 0 0 0 1px oklch(1 0 0 / 12%)` |

- **Anéis internos** (`inset 0 0 0 2px`): hover com o destaque a 30%, selecionado a 70%, sucesso a 35%, alerta a 45% e erro a 35%. Exemplo: `color-mix(in srgb, var(--primary) 30%, transparent)`.
- **Onde usar cada uma:**
  - cartões continuam planos, com borda, como hoje;
  - baixa: cartões clicáveis no hover e cabeçalho fixo ao rolar;
  - média: popover, menus, select, autocomplete, comando, toast e tooltip;
  - alta: diálogo, alert-dialog, drawer e sheet.

#### 4.8 Movimento

- **Durações** (mínima / padrão / máxima):
  - rápida: 85 / 110 / 145 ms;
  - média: 165 / 220 / 290 ms;
  - lenta: 300 / 400 / 530 ms;
  - saída: igual à rápida.
- **Curvas:**
  - padrão: `cubic-bezier(0.2, 0, 0.38, 0.9)`;
  - entrada: `cubic-bezier(0, 0, 0.38, 0.9)`;
  - movimento: `cubic-bezier(0.2, 0, 0.38, 0.9)`;
  - saída: `cubic-bezier(0.2, 0, 1, 0.9)`.
- **Mapeamento:**
  - `transition.fast` → 110 ms, curva padrão;
  - `transition.default` → 220 ms;
  - `transition.slow` → 400 ms;
  - `motion.toast-enter` → 220 ms, curva de entrada;
  - `motion.toast-exit` → 110 ms, curva de saída.
- As animações de entrada e saída do shadcn (tw-animate) passam a usar essas durações.
- Mantenha o `prefers-reduced-motion` do `global.css`.

#### 4.9 Ajustes de componente definidos no tema

| Componente | Ajuste |
|---|---|
| Botão | raio elemento |
| Campo | raio elemento |
| Cartão | raio contêiner, padding 16 px |
| Banner | raio contêiner |
| Controle segmentado | raio elemento, padding 4 px |
| Diálogo | raio página (12 px), padding 24 px |
| Menu suspenso | raio contêiner, padding interno 4 px |
| Seção | padding 16 px |
| Popover e hover card | raio contêiner |
| Caixa de mensagem do chat | raio página, padding 12 px |
| Tabela | números tabulares |
| Títulos | -0,01em |

### 5. Mapeamento para o Orvya

Antes de trocar uma variável, verifique onde ela é usada. Os nomes atuais nem sempre descrevem o papel: `navy`, por exemplo, é o fundo do escuro e também o tooltip e o menu do Super Admin.

#### 5.1 Variáveis de identidade (`tokens.json` → `identity`)

| Variável | Hoje | Novo | Observação |
|---|---|---|---|
| `deep` (primária) e `primary-600` | `#006ED5` | `#006ED5` | sem mudança |
| `primary-50` a `primary-500` | `#ECF4FC`, `#D9E9F8`, `#B3D2F2`, `sky`, `#408FDD`, `#2881D9` | iguais | sem mudança; `primary-100` é o destaque suave |
| `sky` (`primary-300`) | `#79B0E7` | `#79B0E7` | primária do escuro, sem mudança |
| `primary-700` | `#0058AA` | `#0058AA` | hover e texto azul sobre fundos atenuados |
| `primary-800` | `#555555` | `#044486` | era cinza; vira azul (pressionado) |
| `primary-900` | `navy-surface` | `#062D59` | azul escuro, não mais cinza |
| `primary-950` | `navy` | `#071B33` | azul escuro, não mais cinza |
| `primary-active` | `primary-800` | `#044486` | |
| `primary-soft` / `-foreground` | `mist` / `deep` | `#ECF4FC` / `#0058AA` | 6,35:1 (o `#006ED5` daria 4,51:1, no limite) |
| `primary-dark-text` / `-hover` | `sky` / `primary-100` | `#91BEF7` / `#B3D2F2` | links no escuro |
| `primary-dark-soft` / `-foreground` / `-border` | `#113961` / `sky` / `navy-line` | `#203B5E` / `#91BEF7` / `#305686` | seleção no escuro |
| `primary-dark-selection` | `primary-800` | `#203B5E` | |
| `text` e `gray-ink` | `#212121` | `#131B29` | texto principal |
| `ink` (`neutral-800`) | `#393939` | `#262E3D` | texto de corpo dos e-mails |
| `graphite` (`neutral-600`) | `#747474` | `#505868` | texto secundário (fica mais legível: 7,15:1) |
| `neutral-700` | `#565656` | `#404856` | texto dos botões neutros |
| `neutral-500` | `#8D8D8D` | `#868C99` | trilho do switch desligado (3,37:1) |
| `neutral-400` / `neutral-300` | `#B4B4B4` / `#D3D3D3` | `#ACB1BC` / `#D0D4DC` | |
| `line` e `gray-line` | `#E1E1E1` | `#E7E8EA` | bordas |
| `line-subtle` e `gray-light` | `#F3F3F3` | `#EDF0F5` | muted, secundário, hover de filtro |
| `mist` | `#F3F3F3` | `#F4F6F9` | fundo de página e fundo dos e-mails |
| `field` | `#F9F9F9` | `#F9FAFC` | fundo de campo e hover de linha |
| novo `line-strong` | — | `#C6CBD3` | borda de campos no claro |
| `navy` | `#2B2B2B` | `#111419` | fundo do escuro |
| novo `inverted` | — | `#121E33` | tooltip no claro, menu do Super Admin, destaque dos e-mails |
| novo `inverted-dark` | — | `#F1F3F8` | tooltip no escuro |
| `navy-surface` | `#313131` | `#161A20` | cartão e menu lateral no escuro |
| `navy-subtle` | `#3E3E3E` | `#1D2127` | hover e áreas atenuadas no escuro |
| novo `navy-popover` | — | `#1F232A` | flutuantes no escuro |
| `navy-line` | `#4F4F4F` | `#2A2E35` | bordas no escuro |
| novo `navy-input` | — | `#484D56` | borda de campos no escuro |
| `on-navy-muted` | `#C9C9C9` | `#A8AEBA` | texto secundário no escuro |
| `success` / `success-soft` / `success-text` | `#067D4D` / `#E3F3EA` / `#046A41` | `#12773D` / `#D9F6DF` / `#0E6936` | |
| `warning` / `warning-soft` / `warning-text` | `#A24E00` / `#FFE6CF` / `#874100` | `#8A560C` / `#FEEBC0` / `#744703` | no Orvya, `warning` é texto e ícone: precisa de âmbar escuro |
| `danger` / `danger-soft` / `danger-text` | `#BA3630` / `#FBE7E5` / `#A82E28` | `#C22826` / `#FDE2E1` / `#A21A1B` | |
| `support` | `#009C9F` | `#138282` (claro) e `#49B8B8` (escuro) | gráficos |
| `overlay` | `#000000` | `#0B1220` | o alfa do modal passa a 48% no claro; no escuro, `#05080E` a 70% |
| `priority-gold` / `-dark` | `#F5B000` / `#FFC21A` | `#F4AF2D` / `#F4AF2D` | |
| `radius-badge` | 4px | 4px | interno |
| `radius-control` | 8px | 6px | elemento |
| `radius-surface` | 8px | 8px | contêiner |
| `radius-floating` | 2px | 8px | contêiner (menus e popovers) |
| `shadow-floating` | `0 3px 8px rgb(0 0 0 / 18%)` | sombra média da seção 4.7 | versão escura em `.dark` |
| `shadow-chat-panel` / `-card` | sombras pretas | sombras alta / baixa da 4.7 | |
| `font-family` e `font-family-heading` | Inter / Inter Display | `"IBM Plex Sans", "Helvetica Neue", Arial, system-ui, sans-serif` nas duas | |
| `partner-*`, `odsign` | — | sem mudança | os `chat-*` são misturas e acompanham sozinhos |

**Escalas de status** (`green-*`, `amber-*`, `red-*`): refaça em OKLCH, na matiz de cada status, com luminosidade decrescente e dentro do gamut sRGB, a partir destas âncoras:

| Escala | 50 (suave no claro) | 200 (texto sobre o suave no escuro) | 300 (base no escuro) | 600 (base no claro) | 700 (texto no claro) |
|---|---|---|---|---|---|
| `green` | `#D9F6DF` | `#9FE4B1` | `#50C277` | `#12773D` | `#0E6936` |
| `amber` | `#FEEBC0` | `#FCD180` | `#F4AF2D` (preenchimento nos dois temas) | `#8A560C` | `#744703` |
| `red` | `#FDE2E1` | `#FFB4AD` | `#FB756E` | `#C22826` | `#A21A1B` |

No claro, aponte os preenchimentos de alerta (pontos, barras, estrela de prioridade) para `amber-300`. O escuro já usa as posições 300 e 200.

#### 5.2 Papéis semânticos que mudam de fonte (`shadcn.css`)

**Claro (`:root`):**
- `--tooltip` → `inverted` (`#121E33`), com texto branco.
- `--input` (borda de campos) → `line-strong` (`#C6CBD3`). Hoje usa a mesma cor das bordas.
- `--focus-outline` → `--primary` (`#006ED5`, 5,0:1), no lugar do azul 400 (3,4:1). `--focus-ring` → `primary-100`.
- `--list-row-hover` → `mist` (`#F4F6F9`).
- `--list-row-selected` e `--selection` → `primary-100` (`#D9E9F8`), com texto principal.
- `--secondary`, `--muted` e `--accent`: os ponteiros continuam, os valores mudam pela 5.1.
- `--modal-overlay` → `#0B1220` a 48%. Ajuste o `/60` fixo do `dialog.tsx` e do `alert-dialog.tsx`.
- `--sa-sidebar` → `inverted` (`#121E33`).
- `--chart-1` a `--chart-5` → primária, `support`, `inverted`, `graphite` e `primary-200`, todos com 3:1 ou mais sobre o fundo.

**Escuro (`.dark`):**
- `--background` → `navy` (`#111419`).
- `--card` e `--sidebar` → `navy-surface` (`#161A20`).
- `--popover` → `navy-popover` (`#1F232A`).
- `--secondary`, `--muted`, `--accent` e `--list-row-hover` → `navy-subtle` (`#1D2127`).
- `--border` e `--divider` → `navy-line` (`#2A2E35`).
- `--input` → `navy-input` (`#484D56`).
- `--muted-foreground` → `on-navy-muted` (`#A8AEBA`).
- `--primary` → `sky` (`#79B0E7`), com `--primary-foreground` → `navy` (`#111419`).
- `--primary-text` → `#91BEF7`.
- `--tooltip` → `inverted-dark` (`#F1F3F8`), com texto `#131B29`.
- `--focus-outline` → `sky`.
- `--chart-*`: equivalentes com 3:1 ou mais sobre `#111419`.

#### 5.3 Texto, alturas e medidas

- **`text`:** xs 12 → 13 px; sm 14 → 15 px (corpo); md 14 → 15 px; lg 16 → 18 px.
- **`heading`:** xs 20 → 22 px; sm 24 → 26 px; md 32 continua (display); lg 56 continua (marketing).
- **`line-height`:**
  - corpo: 24 px;
  - controles, células e menus: 20 px;
  - apoio: 20 px;
  - títulos: 32 / 28 / 24 px.
- **`control-h`:** sm 31 → 28; md 38 → 36; lg 40 → 44.
- **`size`:**
  - `icon-button`: 38 → 36;
  - `icon-button-sm`: 32 → 28;
  - `badge-h`: 20 continua;
  - `status-chip-h`: alinhe com o badge novo (20 px) se forem o mesmo elemento visual;
  - `header-h`: 60 continua, salvo se a revisão pedir outra coisa.
- **Botões:** rótulo no estilo "rótulo" (15 px/500), sem caixa alta e sem `letter-spacing` extra. Hoje há o token `button.letter-spacing` e o `global.css` fixa 0,875rem.
- **`@theme inline`:** alinhe `--text-*`, `--radius-*`, `--font-sans` e `--font-heading` aos tokens novos. O `--font-mono` hoje aponta para a fonte de texto: passe para a IBM Plex Mono.

#### 5.4 Raios fixos no `shadcn.css`

- `--radius-md: 8px` → contêiner (8 px).
- `--radius-xl: 12px` → página (12 px).
- `--radius-2xl: 16px` → chat (16 px).
- `--radius-3xl` e `--radius-4xl` (20 e 24 px): mantenha só se forem usados em ilustrações.
- `--radius-control-*` → elemento (6 px).
- `--radius-base` → 8 px.

#### 5.5 Fontes (todas as superfícies)

1. **Origem:** use o pacote oficial da IBM no npm (`@ibm/plex-sans` e `@ibm/plex-mono`, ou `@ibm/plex`), licença SIL OFL 1.1. Confira a origem e a licença e peça OK ao dono antes de baixar (regra 2.6). Não use sites de terceiros.
2. **Web:**
   - WOFF2 variáveis (ou estáticos 400/500/600/700, mais itálico 400/500) em `apps/web/public/assets/fonts/ibm-plex/`, com a versão no nome (ex.: `ibm-plex-sans-<versão>-variable.woff2`) e o `OFL.txt` ao lado;
   - novo `styles/fonts/ibm-plex.css`, importado no `shadcn.css` no lugar do `inter.css`;
   - tokens de família atualizados e `font-display: swap`;
   - se houver preload da Inter no `index.html`, troque pelo peso 400 da Plex.
3. **nginx:** inclua `ibm-plex` na regex das duas configurações. Em produção, isso só vale depois de uma versão nova ou de um reload; não faça reload sem o dono.
4. **E-mails:**
   - `@font-face` do `MailTemplates.php` com os WOFF2 novos;
   - `backend/resources/orvya/tokens.json` gerado de novo a partir do `dist/flat.json`, mantendo o formato e as chaves que o `MailTemplates` lê;
   - tokens `email.*`: fundo `mist`, texto `#131B29`, corpo `ink`, atenuado `graphite`, borda `line`, divisória `line-subtle`, rodapé `field`, destaque `inverted` e ação `#006ED5` com texto branco;
   - os WOFF2 antigos continuam publicados, por causa dos e-mails já enviados.
5. **PDFs e DOCX:**
   - TTFs `IBMPlexSans-Regular`, `-Italic`, `-Medium`, `-MediumItalic` e `-SemiBold` (títulos) em `services/engine/public/fonts/`, com o `OFL.txt`;
   - `fonts.ts` atualizado: `FILES`, as faces e a reserva Roboto para glifos que faltarem (como `○`);
   - `engine.Dockerfile`: copie `IBMPlexSans*.ttf` e confira com `fc-list | grep -q 'IBM Plex Sans'`;
   - cores fixas dos PDFs (`#1A1A1A`, `#1F1F1F`, `#737373`, `#999999`, `#DCDCDC`, `#E8E8E8`) → equivalentes ardósia (`#131B29`, `#262E3D`, `#505868`, `#989FAA`, `#D0D4DC`, `#E7E8EA`).
6. **Planilhas:** no `XlsxStream.php`, troque para `IBM Plex Sans`. Sem a Plex instalada, o Excel usa uma fonte do sistema, como já acontece com a Inter.

### 6. Componentes (todos)

#### 6.1 Método

1. **Inventário:** rode o Apêndice A e monte uma lista de verificação com **todos** os arquivos de:
   - `packages/ui/src/shadcn`;
   - `packages/ui/src/components`;
   - `apps/web/src/components`;
   - `apps/web/src/layouts`;
   - `modules/superadmin/kit`;
   - e os CSS `tabs.css`, `MobileNavigation.css` e `GoogleSignIn.css`.
2. **Ajuste:** em cada componente, troque valores fixos por tokens e aplique a especificação da família (6.2). Confira **todos os estados**, nos temas claro e escuro:
   - repouso, hover, foco por teclado e pressionado;
   - selecionado, desabilitado e erro;
   - carregando, vazio e conteúdo longo (palavras longas em português quebram mal).
3. **Styleguide:** confira cada componente no `/dev/styleguide`. Se um componente não estiver lá, inclua um exemplo.
4. **Registro:** anote na lista o arquivo, o que mudou, os estados conferidos e as pendências.

#### 6.2 Especificação por família

**Botões** (`button.tsx`, `components/Button.tsx`, `AddButton`, `CopyButton`, `SectionAction`, `PageActionLink`, `headerIconButton`)
- Medidas: altura 28 / 36 / 44, raio 6, rótulo 15 px/500, ícone de 16 a 20 px.
- Primário: fundo `#006ED5` com texto branco; hover `#0058AA`; pressionado `#044486`.
- Neutro: fundo `--color-neutral` (6%) e texto principal.
- Contorno: borda `#C6CBD3`.
- Fantasma: transparente, com hover a 5%.
- Destrutivo, no estilo do Astryx: fundo `#FDE2E1` e texto `#C22826` (4,73:1). O destrutivo sólido (`#C22826` com texto branco) fica só para a confirmação final.
- Foco: contorno de 2 px no destaque, afastado 2 px. Desabilitado: texto desabilitado e sem sombra.

**Campos** (`input`, `textarea`, `input-group`, `native-select`, gatilho do `select`, `field`, `label`, `Form`, `FormErrorSummary`, `MaskedInput`, `CodeInput`, `DateTimeTextInput`, `CalendarInput`, `MentionInput`, `RichText`, `SearchBox`, `HeaderSearch`, `Autocomplete`, `option-search`)
- Medidas: altura 36 (28 no compacto), raio 6.
- Cores: fundo branco (no escuro, o do cartão); borda `#C6CBD3` (escuro `#484D56`); placeholder `#6A7281`.
- Hover: borda um tom mais escura.
- Foco: borda no destaque e anel de 2 px `#D9E9F8` (no escuro, destaque a 35%).
- Erro: borda `#C22826` e anel a 35%.
- Texto: rótulo 15 px/500; ajuda e erro em 13 px.
- Editor de texto rico: corpo 15/24 e links em `#006ED5`.

**Menus e listas suspensas** (`dropdown-menu`, lista do `select`, `command`, `navigation-menu`, `option-search`, `MultiSelectFilter`, `Autocomplete`, `floating-panel`, menu dos `Chips`)
- Caixa: fundo popover, borda, raio 8, padding interno 4, sombra média.
- Itens: 32 px de altura (28 no compacto), raio 4, texto 15 px.
- Rótulos de grupo: 13 px/500 em texto secundário, **sem caixa alta e sem 11 px**.
- Estados: hover a 5%; selecionado com `#D9E9F8`, texto principal e marcação no destaque.
- Separadores na cor da borda. Entrada em 220 ms e saída em 110 ms.

**Popover e hover card** (`popover`, `components/Popover.tsx`)
- Raio 8, padding 16, borda e sombra média.

**Tooltip** (`tooltip.tsx`, `components/Tooltip.tsx`)
- Cores: fundo invertido (`#121E33` no claro, `#F1F3F8` no escuro), com texto branco ou `#131B29`; seta na mesma cor.
- Medidas: texto 13 px/400, padding 6 × 10 px, raio 6, largura máxima de 280 px.
- Sombra média; aparece em 110 ms.

**Toast** (`sonner.tsx`, `Feedback`, `feedbackContext`)
- Caixa: fundo popover (no escuro, `#1F232A`), borda, raio 8, sombra média.
- Texto: título 15/500 e descrição em 13 px.
- Ícone na cor do status. No alerta, use o âmbar de preenchimento num círculo ou o âmbar escuro como ícone.
- Botão de fechar com 12 px. Entrada em 220 ms e saída em 110 ms.

**Diálogos e painéis** (`dialog`, `alert-dialog`, `drawer`, `sheet`, `components/Modal.tsx`, `modal-navigation`, `drawer-slide`, `Panel`, `overlays`)
- Raio 12 nos cantos expostos (hoje há `rounded-[8px]` fixo) e padding 24.
- Título em 18 px/600 (H3).
- Camada de fundo `#0B1220` a 48% (no escuro, `#05080E` a 70%); sombra alta.
- Rodapé com as ações à direita, primária por último. Larguras pelos tokens `modal-w-*`.

**Abas e alternâncias** (`tabs.tsx` e `tabs.css`, `toggle`, `toggle-group`, `SectionNav`, `useUrlTab`, controle segmentado)
- Mantenha as abas sublinhadas do Orvya, com:
  - altura de 40 px (era 42) e padding lateral de 16 px (era 24);
  - texto 15 px/500, com a aba atual na cor do texto;
  - indicador de 2 px no destaque (`#006ED5`; no escuro, `#79B0E7`).
- Controle segmentado no estilo do Astryx: trilho `#EDF0F5` com padding 4 e raio 6; item selecionado em branco (no escuro, popover), raio 4 e sombra baixa.

**Tabela** (`table.tsx`, `components/Table.tsx`, `BulkTable`, `pagination`, regras `data-slot='table-*'` do `global.css`)
- Cabeçalho no estilo do Astryx: 13 px/600 em texto secundário, **sem caixa alta e sem letter-spacing**, altura 40 px.
- Células: 15/20, padding 12 × 16 (pelo `--size-list-cell-padding`), linhas de 48 px ou mais.
- Bordas na cor da borda. Hover `mist`; linha selecionada `#D9E9F8`.
- `tabular-nums` na tabela inteira; números alinhados à direita.
- Ordenação com ícone de 16 px em texto secundário. Paginação com botões neutros de 32 px.

**Badges e status** (`badge.tsx`, `StatusBadge`, `Chips`, `ActivityTypeIcon`)
- Medidas: pílula (raio total), altura 20 px, padding 0 × 8, texto 13 px/500. Hoje são 11 px, 18 px de altura e raio de 2 a 4 px.
- Tons:
  - neutro: `--color-neutral`;
  - informação: `#D9E9F8` com `#0058AA`;
  - sucesso: `#D9F6DF` com `#0E6936`;
  - alerta: `#FEEBC0` com `#8A560C`;
  - erro: `#FDE2E1` com `#A21A1B`;
  - categorias: as 10 cores da 4.1, com texto principal.
- No escuro: fundos misturados, como hoje, e os textos claros da 4.2.

**Seleção** (`checkbox`, `radio-group`, `switch`)
- Marcado no destaque, com marca branca. Checkbox de 16 px com raio 4 (hoje há 2 px fixo); radio com ponto.
- Switch: trilho desligado `#868C99` (3,37:1), ligado no destaque.
- Foco com contorno de 2 px.

**Progresso e carregamento** (`progress`, `spinner`, `skeleton`, `BackgroundJobsHost`)
- Barra: trilho `#EDF0F5`, preenchimento no destaque (ou na cor do status), raio total, 6 px de altura.
- Spinner no destaque.
- Esqueleto `#E2E5EA` (escuro `#2F3339`), pulsando a cada 1,2 a 1,5 s, respeitando o movimento reduzido.

**Cartões** (`card`, `EntityCard`, `DeckCard`, `PlanCard`, `NewsCards`, `noticeDeck`, `cardArt`, `ErrorCard`)
- Raio 8, padding 16, borda, sem sombra. Título em 18/600.
- Cartões clicáveis: hover a 5% e sombra baixa.

**Avisos** (`alert.tsx`, `GlobalNoticeBanner`, `RemoteUpdateNotice`, banners)
- Raio 8, fundo suave do status, ícone na cor do status e texto principal.
- Ação como botão fantasma ou link.

**Navegação e casca** (`sidebar`, `ShellSidebar`, `ShellUser`, `SecondarySidebar`, `MobileNavigation` e o `.css`, `navIcons`, `superAdminNav`, `SuperAdminShell`, `PortalShell`, `AppShell`, `breadcrumb`, `NavigationBreadcrumb`, `Layout`)
- Itens: 36 px, raio 6, ícone de 18 a 20 px em ícone secundário; hover a 5%.
- Item atual: fundo `--color-neutral` (6%) e texto principal em 600, como no Astryx.
- Menu do Super Admin: fundo `#121E33`, texto `#A8AEBA`, item atual em `#79B0E7`.
- Cabeçalho: branco com borda inferior (no escuro, `#161A20`).
- Migalhas: texto secundário, com a página atual em texto principal.

**Calendários** (`calendar`, `MiniCalendar`, `CalendarInput`)
- Dias de 32 a 36 px, raio 6.
- Hoje: contorno no destaque. Selecionado: destaque com texto branco. Intervalo: `#D9E9F8`.
- Dias fora do mês em texto desabilitado.

**Gráficos** (`chart.tsx`, dashboards e relatórios)
- Cores `--chart-1` a `--chart-5` da 5.2; grade na cor da borda.
- Rótulos em 13 px, texto secundário; tooltip invertido.

**Outros** (`avatar`, `separator`, `empty`, `collapsible`, `Engagement`, `Illustration` e `illustrations`, `Icon`, `FileTypeIcon`, `AttachmentList`, `ThemeToggle`, `RecoveryBoundary`, `AppleSignInButton`, `GoogleIdentityButton`, `GoogleSignIn` e o `.css`, `logoPaths`)
- Avatar redondo, com fundo neutro ou de categoria.
- Estado vazio: ícone secundário, título em 18/600 e texto secundário.
- Ilustrações com as cores novas, sem hex fixo.
- Botões de login social seguem as regras das marcas: não recolorir Apple nem Google.

#### 6.3 Valores fixos já encontrados (02/12/2026)

- `badge.tsx`: `text-[11px]`, `min-h-[18px]`, `px-[7px]`, `gap-[7px]` e `rounded-xs`.
- `dropdown-menu.tsx`: `min-h-[30px]`, `py-[5px]`, `text-[11px]` e `rounded-none`.
- `select.tsx`: `min-h-[30px]`, `py-[5px]` e `rounded-none`.
- `dialog.tsx`: `rounded-[8px]` e `bg-modal-overlay/60`. `alert-dialog.tsx`: `bg-modal-overlay/60`.
- `checkbox.tsx`: `rounded-[2px]`.
- `tooltip.tsx`: `rounded-lg`, `text-xs` e `px-3 py-1.5`.
- `tabs.css`: `height: 42px`, `padding: 0 24px`, `font-size: 0.875rem` e indicador em `--identity-primary-400`.
- `table.tsx`: cabeçalho com `h-11.5`. No `global.css` (linha ~552), o cabeçalho fica em 11 px/600 com `letter-spacing: 0.04em`, em caixa alta.
- `global.css` (linha ~461): botões em `0.875rem`/500.
- `shadcn.css`: `--radius-md: 8px`, `--radius-xl: 12px` e `--radius-2xl`, `-3xl` e `-4xl`.
- **Totais no frontend:**
  - 12 tamanhos de fonte arbitrários, em 10 arquivos;
  - 66 larguras e alturas em px, em 44 arquivos;
  - 22 raios arbitrários, em 16 arquivos;
  - 8 classes de cor do Tailwind, em 5 arquivos;
  - 5 hex, em 3 arquivos, e 3 `rgba(`, em 1 arquivo.

### 7. Revisão de telas

#### 7.1 Ambiente (pergunte ao dono antes)

Sugira as opções abaixo e espere a escolha:
- **(a) Pilha isolada de desenvolvimento** (`docker-compose.yml` + `docker-compose.dev.yml`):
  - nome de projeto próprio (ex.: `-p orvya-tema`) e portas que não colidam com a produção;
  - banco novo, com dados fictícios (o seed do projeto ou dados criados para a revisão);
  - ao fim, derrube contêineres, volumes e redes.
- **(b) Só o Vite**, num `node:22` descartável, para o `/dev/styleguide` (componentes sem dados), junto com a opção (a) para as telas.

Nunca use o HMR da produção, o antigo app de teste nem dados reais.

#### 7.2 Capturas "antes"

Antes de mudar qualquer coisa, capture as telas da 7.4 com o código atual, no ambiente escolhido, para comparar depois. Use o Playwright (reaproveite os helpers de login de `tests/e2e/tests`) ou o Claude in Chrome. Salve fora do repositório (no scratchpad da sessão), com nomes no formato `modulo__tela__tema__largura.png`.

#### 7.3 Matriz

Cada tela é capturada nos dois temas (claro e escuro) e em duas larguras (1440 × 900 e 390 × 844). Capture também:
- menus, diálogos e gavetas abertos;
- toasts e tooltips;
- formulário com erros;
- estado vazio, carregando, lista longa e tabela com seleção;
- foco por teclado (Tab) e zoom de 200%.

#### 7.4 Telas (rotas atuais)

- **Públicas:** `/login`, `/signup`, `/forgot-password`, `/reset-password/:token`, `/invite/:token`, `/install`, `/sair`, `/boas-vindas` e a página 404.
- **App:**
  - `dashboards`, `dashboards/activities` e as abas;
  - `matters`: lista, `new`, `history`, `:id`, `:id/edit` e `:id/values`;
  - `lawsuit-search`: `new` e `results`;
  - `publications`: lista, `settings` e `:id`;
  - `calendar` e `alerts`;
  - `consultations`: lista e `:id`;
  - `contacts`: lista, `new`, `merge`, `:id`, `:id/edit` e `:id/:tab`;
  - `documents`: lista, `new`, `generate`, `:id/edit` e `templates`;
  - `workflows`: lista, `new` e `:id`;
  - `workspace`: `lists` e `lists/:id`;
  - `calculos`: início, `atualizacao`, `novo`, `meus`, `rgps`, `rgps/beneficios`, `rgps/beneficios/:id`, `rgps/atrasados`, `rgps/atrasados/:id`, `rgps/utilidades`, `:id` e `:id/memoria`;
  - `financial`: abas, `charges`, contas e provedores;
  - `charges`; `billing` e as abas; `reports`; `search`;
  - `integrations`: lista e `:item`;
  - `plan` e `plan/checkout`;
  - `profile` e as abas; `config` e as abas; `admin`; `support`;
  - `odsign`: só confira que herdou os tokens; não altere o módulo.
- **Portal do cliente (`/portal`):** `matters`, `matters/:id`, `payments`, `news` e `profile`.
- **Super Admin (`/superadmin`):**
  - `accounts`, com escritórios e usuários;
  - `acquisition`, `conversions`, `support` e `support/whatsapp`, `mail`, `plans`;
  - `billing`, com as faturas;
  - `features`, `repository`, `reviews`;
  - `integrations`, com `courts`, `indices`, `whatsapp`, `ads-conversions`, `github` e `:key`;
  - `tribunais` e `:slug`, `2captcha`, `credenciais`, `cobertura`, `team`, `activity` e `settings`.
- **Também:** `/dev/styleguide`, a navegação do celular, a busca do cabeçalho e os avisos globais.

#### 7.5 Checklist por tela

- **Medidas:** nada cortado, sobreposto ou com rolagem horizontal indevida. O texto de 15 px e os controles de 36 px mudam as medidas.
- **Alinhamento:** barras de filtro, cabeçalhos e ações alinhados na vertical (alturas 28 / 36 / 44).
- **Hierarquia:** um título por tela, seções em H2 ou H3, texto secundário só para apoio.
- **Contraste:** conforme a 4.2, com texto azul em `#0058AA` sobre fundos atenuados.
- **Teclado:** foco visível em tudo o que é clicável e ordem de Tab lógica.
- **Modo escuro:** sem áreas claras esquecidas. Procure `bg-white`, imagens com fundo branco e SVGs.
- **Densidade:** listas e tabelas continuam fáceis de percorrer. Se ficarem altas demais, use a variante compacta (28 px, entrelinha 20) e registre.
- **Estados:** vazio, carregando e erro com o visual novo.
- **Celular:** menu, gavetas e tabelas responsivas.

#### 7.6 E-mails, PDFs e planilhas

- **E-mails:**
  - gere o HTML dos modelos do `MailTemplates`; o `backend/tests/Feature/Revisao/MailTemplatesTest.php` mostra como montar cada um;
  - compare o antes e o depois só no tema claro, porque os clientes de e-mail não têm modo escuro confiável;
  - confira a fonte reserva (Helvetica ou Arial) para quando a Plex não carregar.
- **PDFs:**
  - gere pelo menos um de cada tipo: relatórios; cálculos RGPS (benefícios, atrasados e memória); atualização judicial; documentos gerados; DOCX convertido;
  - compare antes e depois: quebras de linha, colunas, número de páginas e glifos especiais (`○`, `§`, `º`, `ª`).
- **Planilhas:** abra um XLSX exportado e confira a fonte.

#### 7.7 Registro e correção

- **Registro:** para cada problema, anote tela, tema, largura, captura, causa (token, componente ou tela) e correção.
- **Onde corrigir:** sempre na origem, nesta ordem de preferência: token, componente, tela. Não remende tela por tela um problema que é do componente.
- **Repetição:** repita a matriz das telas afetadas até não sobrar nenhum problema bloqueante.

### 8. Ordem de execução

0. **Preparação:** `git status` e a pergunta da regra 2.4; ambiente (7.1); capturas "antes" (7.2); inventário (Apêndice A).
1. **Tokens:** identidade (5.1), escalas (5.3), raios (5.4), sombras (4.7), movimento (4.8) e categorias; depois, `node frontend/packages/tokens/build.mjs`.
2. **Papéis semânticos:** `shadcn.css` nos modos claro e escuro e no Super Admin (5.2), mais o `@theme inline`.
3. **Fontes:** web, nginx, e-mails, PDFs e planilhas (5.5).
4. **Componentes:** família por família (6.2), conferindo no styleguide nos dois temas.
5. **Telas:** matriz completa (7.3 a 7.5) e correções.
6. **E-mails, PDFs e planilhas** (7.6).
7. **Testes e documentação:** atualize os testes da seção 9, sem rodar, e o `docs/identidade-visual/README.md` (paleta, tipografia, raios, sombras, movimento e componentes).
8. **Entrega** (seção 10).

### 9. Testes que fixam valores do tema (atualizar; rodar só com pedido)

- `tests/e2e/tests/05-design-system.spec.ts` (8 px, 14 px, 10 px, 20 px).
- `tests/e2e/tests/09-design-contract.spec.ts` (38 px, 40 px, 255 px, 300 px, 280 px, 480 px…).
- `frontend/apps/web/src/components/designSystem.states.test.tsx`.
- `frontend/packages/tokens/resolve.test.mjs` e `usage.test.mjs`.
- `backend/tests/Feature/Revisao/MailTemplatesTest.php` (Inter).
- Testes do engine que contam páginas pelas métricas da fonte (relatórios).
- Para achar outros:

  ```bash
  grep -rnE "Inter|38px|#006ED5|11px" --include=*.test.* --include=*.spec.* tests frontend backend/tests services
  ```

Antes de um eventual pedido de versão, rode o `tsc` de `apps/web`, `packages/ui` e `packages/shared` num `node:22` descartável. O passo a passo está na memória "Publicar na produção".

### 10. Entregáveis

1. **Código** aplicado, **sem commit**, com a lista de arquivos alterados agrupada por etapa.
2. **Relatório** em `docs/identidade-visual/relatorio-tema-astryx.md`, com:
   - resumo;
   - decisões e desvios da especificação, com o motivo;
   - tabela de componentes: arquivo, mudança e estados conferidos;
   - tabela de telas: rota × tema × largura, com status ok, corrigido ou pendente;
   - contrastes medidos;
   - pendências.
3. **Capturas** antes e depois, fora do repositório, com uma seleção das principais enviada ao dono.
4. **Documentação:** `docs/identidade-visual/README.md` atualizado.
5. **Pergunta final** ao dono: publicar? Se ele disser sim, siga a memória "Publicar na produção": notas em tópicos, `tsc` antes e pedido pelo `ReleaseService`.

### 11. Critérios de aceite

- Nenhuma cor, fonte, raio, sombra ou duração fixa nova; o lint de tokens passaria.
- Todos os componentes do inventário conferidos em todos os estados, nos dois temas.
- Todas as telas da 7.4 revisadas nos dois temas e nas duas larguras, sem problema bloqueante.
- Contraste mínimo:
  - texto: 4,5:1 (3:1 para texto grande);
  - foco e contornos essenciais: 3:1;
  - alvos de clique: 24 px.
- Primária igual à atual: `#006ED5` no claro e `#79B0E7` no escuro.
- Modo escuro completo; Super Admin e Portal coerentes.
- E-mails, PDFs e planilhas com a fonte e as cores novas, sem quebra de layout.
- `prefers-reduced-motion` respeitado.

### 12. Quando parar e perguntar

- Se uma tela precisar de mudança de estrutura, e não só de estilo.
- Se um valor da especificação não passar no contraste num caso real.
- Se for preciso mexer em algo fora do escopo: site, apps nativos, ODSign ou logotipo.
- Antes de subir ambiente, baixar fontes, commitar, rodar testes ou publicar.

---

### Apêndice A: inventário

```bash
cd /opt/orvya/frontend

# Componentes
ls packages/ui/src/shadcn packages/ui/src/components apps/web/src/components apps/web/src/layouts apps/web/src/modules/superadmin/kit

# Valores fixos
grep -rnE "text-\[[0-9.]+(px|rem)\]" apps/web/src packages/ui/src --include=*.tsx --include=*.ts --include=*.css | grep -v '\.test\.'
grep -rnE "(h|min-h|max-h|w|min-w|size)-\[[0-9.]+px\]" apps/web/src packages/ui/src --include=*.tsx | grep -v '\.test\.'
grep -rnE "rounded(-[a-z]+)?-\[[^]]+\]" apps/web/src packages/ui/src --include=*.tsx --include=*.css
grep -rnE "(bg|text|border|ring|fill|stroke)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-[0-9]{2,3}" apps/web/src packages/ui/src --include=*.tsx
grep -rnE "#[0-9a-fA-F]{6}\b|rgba?\(" apps/web/src packages/ui/src --include=*.tsx --include=*.ts --include=*.css | grep -v '\.test\.'
grep -rnE "font-size:|letter-spacing:|height: [0-9]+px|border-radius: [0-9]+px" apps/web/src/styles packages/ui/src --include=*.css

# Uso das variáveis de identidade (do mais usado para o menos usado)
grep -rhoE "var\(--identity-[a-z0-9-]+" apps/web/src packages/ui/src --include=*.tsx --include=*.ts --include=*.css | sort | uniq -c | sort -rn

# Rotas
grep -oE "path: '[^']+'" apps/web/src/app/router.tsx apps/web/src/modules/*/routes.tsx
```

### Apêndice B: referência visual

- **Playground:** o tema está no playground do Astryx (astryx.atmeta.com/playground), numa aba aberta no Chrome do dono em 02/12/2026, já com a primária atual. A prévia do playground não carrega a IBM Plex sozinha; o código do Theme Showcase usa um `useOrvyaFonts()` que injeta o Google Fonts.
- **Templates do Astryx para comparar:**
  - Theme Showcase;
  - Table · Filterable Table, parecida com a lista de Processos;
  - Shell · Side Nav;
  - Dashboard · Project Status Dashboard;
  - Form · Two-column Form;
  - Settings · Settings Dialog.
