# Identidade visual Orvya (v1.0 · novembro de 2026)

Referência: canvas "Orvya — Identidade visual" no Claude Design (https://claude.ai/code/artifact/75ddfc43-cc38-4539-9daa-c82a0975e7a5), com as pranchas de logo, versões, construção, paleta, tipografia, aplicações, redes sociais, Painel SuperAdmin e template de e-mail. Os arquivos oficiais estão em [arquivos-da-marca](arquivos-da-marca/) (SVGs com o manifesto C2PA original; `orvya-logo-original.svg` é o arquivo do CorelDRAW).

## Paleta

A interface usa os tons publicados no [CSS oficial do SEEU](https://seeu.pje.jus.br/seeu/seeu-main.css), associados aos papéis de cor do Orvya nos temas claro e escuro. Os botões primários usam fundo Azul Profundo e texto branco nos dois temas, o mesmo azul dos avatares e da barra do navegador no celular. O tema claro e os arquivos de marca para e-mails e PDFs usam Azul Profundo. No tema escuro, a interface usa Céu nos links e destaques.

| Cor | Hex | Uso | Token |
| --- | --- | --- | --- |
| Azul Profundo | `#0658A4` | Cor primária no tema claro, botões primários e avatares nos dois temas, controles ativos e marca | `--identity-primary`, `--identity-brand`, `--primary`, `--button-primary` |
| Azul 500 | `#2881D9` | Tom intermediário da escala de gráficos | `--identity-primary-500` |
| Marinho | `#182B49` | Textos, títulos e fundos escuros | `--identity-navy`, `--foreground` no tema claro, `--background` no tema escuro |
| Céu | `#79B0E7` | Cor primária no tema escuro, destaques sobre Marinho e links | `--identity-sky`, `--primary` no tema escuro |
| Turquesa | `#009C9F` | Série de gráficos | `--identity-support` |
| Bruma | `#F0F0F0` | Superfícies, cartões e seleção | `--identity-mist`, `--primary-soft`, `--accent` |
| Cinza claro | `#F0F0F0` | Hover do menu lateral claro e dos botões de filtro | `--identity-gray-light`, `--sidebar-accent`, `--filter-hover` |
| Cinza das bordas | `#D2D1D1` | Bordas neutras de superfícies, campos, filtros e buscas, e divisórias no tema claro | `--identity-line`, `--border` |
| Grafite | `#5E5E5E` | Texto secundário e legendas | `--identity-graphite`, `--muted-foreground` |

Os status usam verde `#067D4D` (em dia), âmbar `#A24E00` (atenção) e vermelho `#BA3630` (atrasado). No tema claro, os badges usam `#046A41`, `#874100` e `#A82E28` para o texto e aplicam a mesma cor ao contorno com 60% de opacidade. O fundo de campo usa `#F7F7F7`.

### Referência do SEEU

Os valores abaixo vêm das propriedades CSS publicadas. Tons em HSL foram convertidos para hex. O Orvya usa a escala do tema padrão, com `--cor-link` para a cor primária e as ações com texto branco, `--cor-primaria--30` para o Marinho, `--cor-grafico--20` para o turquesa e a escala `--cor-destaque` para o âmbar.

| Tema SEEU | `--cor-primaria` | `--cor-secundaria` | `--cor-acao` | `--cor-link` |
| --- | --- | --- | --- | --- |
| Padrão | `#223E68` | `#597AAB` | `#408FDD` | `#0658A4` |
| Lilás | `#342267` | `#8959AB` | `#5A4AE8` | `#4A06A4` |
| Verde | `#124E4A` | `#59ABA0` | `#23B3AC` | `#057685` |
| Alto contraste | `#0A2445` | `#31425E` | `#2068F8` | `#076CCA` |

A fonte dos tokens do Orvya é [`frontend/packages/tokens/tokens.json`](../../frontend/packages/tokens/tokens.json). A geração produz `dist/identity.css` para o navegador e `dist/flat.json` para os PDFs do engine. Os e-mails leem a cópia em [`backend/resources/orvya/tokens.json`](../../backend/resources/orvya/tokens.json). Depois de mudar os tokens, rode `node frontend/packages/tokens/build.mjs` e copie `dist/flat.json` para lá. As paletas do Tailwind continuam ligadas aos mesmos grupos de cores em [`styles/shadcn.css`](../../frontend/apps/web/src/styles/shadcn.css).

## Tipografia

- **Roboto** (Google Fonts, OFL) é a fonte padrão, desde 22/11/2026 (antes, Outfit nos títulos e Inter no texto): textos, interface, dados, códigos (`<code>`, `<pre>`, `font-mono`) e também títulos, destaques e números grandes. A classe `font-heading` (PageHeader, títulos de card, modal, painel e estado vazio, KPIs) continua, só com o espaçamento de −1%. Algarismos tabulares aplicados no `html`.
- Escala: Display 56/64 (400, −2%), Título 32/40 (400, −1%), Subtítulo 20/28 (400), Corpo 16/26 (400), Legenda 13/20 (500). A interface usa 14 px no corpo; os pesos são 400, 500 e 600.
- A fonte é servida pelo próprio app (`@fontsource-variable/roboto`, com a itálica), sem Google Fonts em tempo de execução (CSP `font-src 'self'`). A pilha padrão é `'Roboto Variable', 'Roboto', sans-serif`. O mural público de notícias usa `system-ui, sans-serif`, peso 300 nos resumos e 700 nas datas e títulos, conforme o SEEU. Os e-mails não carregam fontes remotas: usam `'Roboto', sans-serif`, ou seja, a Roboto onde estiver instalada (Android, Gmail, ChromeOS) e a sans-serif padrão do cliente nos demais.
- Os PDFs do engine (relatórios, planilha de cálculo, documentos padrão, comprovante da Efí e boleto simulado) embutem a Roboto em TTF (`services/engine/public/fonts`, com a licença OFL): Regular nos títulos e no texto, SemiBold nos destaques e as itálicas dos dois pesos. Os DOCX exportados e as planilhas XLSX indicam a Roboto como fonte padrão. Os arquivos enviados pelos escritórios (modelos DOCX, PDFs de terceiros como os boletos do provedor) mantêm as próprias fontes.

## Logo e símbolo

- Componentes em [`Illustration.tsx`](../../frontend/packages/ui/src/components/Illustration.tsx): `Logo` (`tone`: `theme` — azul primário nos dois temas —, `white`, `sky`, `navy`), `LogoSymbol` e `SuperAdminLogo` (`stacked`, `tone`: `theme`, `negative`, `white`, `navy`). Os traçados vêm dos arquivos oficiais ([`logoPaths.ts`](../../frontend/packages/ui/src/components/logoPaths.ts)).
- Versões aprovadas: cor sobre fundos claros; branco sobre fundos escuros, Azul Orvya e fotos; Céu sobre Marinho; Marinho monocromático. Não distorcer, girar, aplicar sombras ou efeitos, usar cores fora da paleta nem remover o ponto. Área de proteção de 2p; mínimo de 96 px no horizontal e 16 px no símbolo.
- Abaixo de 768 px, o cabeçalho usa o emblema de 28 px. Nas telas públicas de acesso, ele mede 48 px. O cabeçalho móvel do escritório e do SuperAdmin traz os botões de menu, pesquisa e perfil. O menu desliza para baixo e ocupa toda a área entre o cabeçalho e a base da tela, com rolagem própria e fechamento pelo mesmo botão. Em telas maiores, o escritório usa o logotipo horizontal de 112 px no menu expandido e 96 px no cabeçalho com o menu recuado ou em gaveta.
- Painel SuperAdmin: barra superior clara com o horizontal em cor (mínimo de 32 px de altura; o símbolo no celular) e barra lateral escura com o empilhado em azul primário e selo em Céu (mínimo de 120 px de largura).
- Favicon: símbolo sem fundo em Azul Orvya (`public/favicon.svg` e `favicon.png`). Ícone do aplicativo: símbolo branco sobre Azul Orvya (`public/apple-touch-icon.png`, sem cantos, que o iOS arredonda).

## Componentes

Botões com texto não levam ícone (desde 22/11/2026): só os botões só de ícone mostram o glifo, e ficam apenas as setas de menu e de direção e o indicador de carregamento (`styles/global.css`). Botões e filtros no tamanho compacto (sm, o padrão; não há tamanho "default"): 38 px de altura, 14 px de padding lateral e 6 px de raio nos quatro cantos, em regular (400) (xs com 31 px e 10 px, lg com 40 px e 16 px); botão primário no azul do **Adicionar** do cabeçalho (`--identity-deep`, com os tons de hover e clique do primário); campos com 38 px de altura e 6 px de raio; botões de filtro sem fundo em repouso, com hover e aberto em cinza claro `#F0F0F0` e a borda em `#D2D1D1`; barras de pesquisa sem fundo em nenhum estado, só com a borda em `#D2D1D1`; superfícies com 10 px; badges com fundo transparente, contorno de 1 px, raio de 4 px e texto de 9 px em caixa alta; avatares no mesmo azul do botão primário (`--button-primary`) com as iniciais brancas; ajuda ⓘ sempre pelo `HelpButton`; menu ⋮ das linhas e dos cabeçalhos sempre pelo `RowMenu`, que some sem ações disponíveis; botões só de ícone sempre pelo `IconButton` (redondo, com o hover das ações); ícones conforme a seção [Ícones](#ícones); cabeçalhos de tabela em 13 px semibold, sem caixa alta, e divisórias `#D2D1D1` entre linhas. O tema escuro usa Marinho de fundo, logo em azul primário, links em Céu e botões primários no mesmo azul do tema claro, com texto branco. O tema é escolhido no cabeçalho por um interruptor em pílula de 48 × 24 px (`ThemeToggle`), ao lado dos botões só de ícone, com o trilho em `--muted` e o botão redondo de 20 px na cor de ação (`--primary-action`) com o ícone do tema atual; o ícone do outro tema fica no trilho, em Grafite. Os ícones têm 14 px (exceção à escala, que começa em 16 px). No claro, o botão com o sol fica à esquerda; no escuro, a lua vai no botão à direita. No celular, o interruptor fica no menu, na linha **Modo escuro**. As telas públicas integram o formulário ao fundo Marinho, com logo em azul primário, campos claros e atalhos no cabeçalho. O mural de notícias segue o desenho do SEEU, com uma coluna de 400 px em telas largas, etiquetas por categoria e painel de leitura. No celular, o mural fica abaixo do formulário.

**Menu lateral**: expandido com 255 px, itens de 36 px de altura com o rótulo em regular (400) (ícone de 20 px na cor do rótulo) e 2 px entre eles; recuado com 72 px (`--size-sidebar-w-collapsed`), alvos de 48 × 36 px com o mesmo canto de 6 px do item expandido, ícones de 24 px e 12 px de respiro de cada lado. O topo do menu mantém a altura nos dois estados, com o botão de recolher ou expandir na altura do cabeçalho, e por isso cada item fica no mesmo lugar ao recolher. O rótulo da página atual usa peso médio (500), com o mesmo fundo, cor de texto e ícone de contorno dos demais itens. Ao passar o ponteiro sobre qualquer item, o fundo fica cinza claro (`#F0F0F0`) no escritório e Marinho claro no Super Admin. Cada destino tem um desenho próprio, e o mesmo desenho só se repete entre o menu do escritório e o do Super Admin quando a função é a mesma (a página inicial e as configurações): Atendimentos, as conversas com os clientes, é a pessoa falando (`record_voice_over`), e o fone (`support_agent`) fica com o Atendimento (suporte) do Super Admin; Aquisição é o clique no anúncio (`ads_click`), e o gráfico (`analytics`), com os Relatórios do escritório. Assinaturas eletrônicas fica logo abaixo da Área de trabalho, com o mesmo estilo dos demais itens; o símbolo do parceiro, na cor da marca dele (token `identity-odsign`, clareado no tema escuro), aparece só no botão e no cartão de conexão. No recuado, o nome aparece na dica ao passar o mouse e os contadores viram selo sobre o ícone. A escolha entre expandido e recuado fica salva no navegador. No teste grátis, o fim do menu (acima da versão) traz um card translúcido no verde de status, com o ícone de atenção (regular), os dias restantes em verde e o botão verde Contratar (para quem gerencia o plano). Fora do teste, quem gerencia o plano vê no mesmo lugar, em âmbar e com o botão primário, a assinatura que pede ação: pagamento pendente, fatura vencida, assinatura suspensa ou cancelada, ou nenhum plano ativo. O cabeçalho não tem mais o Contratar. Recuado, o card vira um ícone de 48 × 36 px, como os itens, com o texto na dica.

**Tema escuro**: cada papel do claro tem o seu correspondente, nos tokens de [`styles/shadcn.css`](../../frontend/apps/web/src/styles/shadcn.css) (revisão de 23/11/2026). O fundo é Marinho; cartões, menus, gavetas e painéis flutuantes usam o Marinho de superfície (`--card` e `--popover`), e o hover e os itens selecionados, o Marinho claro. Bordas e divisórias têm a mesma cor (`--divider` igual a `--border`, o Marinho de linha), como no claro, onde as duas são `#D2D1D1`; campos, filtros e pesquisas compartilham a borda dos campos (`--input`). A aba atual sobe para o Marinho de linha. Os status clareiam (tons 300 do verde, do âmbar e do vermelho), e os mesmos tokens servem a badges, bolinhas de situação, barras de progresso, avisos, valores dos indicadores e gráficos. Texto sobre a cor de ação usa `--primary-foreground` (branco no claro, Marinho sobre o Céu do escuro), nunca branco fixo. Ficam iguais nos dois temas o botão primário e os avatares (Azul Profundo com texto branco), os avisos flutuantes (toasts), o dia de hoje na agenda (Marinho, com contorno no escuro), o bloco de registro do terminal (Marinho, com contorno no escuro) e o que precisa de fundo branco (QR Code, logos de parceiros e do escritório). Superfícies fixas dentro de um cartão (coluna presa de uma tabela, itens de uma lista) usam `bg-card`, e painéis que flutuam sobre a página, `bg-popover`; `bg-background` só no fundo da página.

**Celular e toque**: o design system trata o toque sem mudar o desenho do computador (revisão de 23/11/2026). Nas telas de toque (`pointer: coarse`), as ações de linha (`rowActionsClass`, a mesma regra da tabela, dos anexos, dos andamentos e das publicações) ficam sempre visíveis, com 38 px e 4 px entre elas; o fechar dos modais e das gavetas tem 40 px de área de toque e o "x" das etiquetas, 26 px, por uma camada invisível; o seletor segmentado sobe para 36 px. A ajuda ⓘ é o `HelpButton`, que abre a explicação no hover e no foco e, no toque, abre e fecha a dica (a dica comum não abre pelo toque). O `Select` aberto pelo toque mostra a lista sem focar a pesquisa, e o teclado virtual só sobe quando a pessoa toca no campo. Abaixo de 768 px: abas e menu secundário rolam na horizontal mantendo o item atual à vista; opções do autocomplete e itens de menu quebram linha; os avisos flutuantes sobem 80 px para não cobrir o rodapé dos modais; a confirmação rola quando não cabe; os painéis de filtro respeitam a altura disponível (em `dvh`); e a pesquisa do cabeçalho fica presa ao topo. A tabela vira cartões abaixo de 1024 px.

## Ícones

- **Estilo**: Material Symbols **Rounded**, peso 400, GRAD 0 e tamanho óptico 24 (o padrão do Material), em SVG embutido ([`material-symbols.ts`](../../frontend/packages/ui/src/material-symbols.ts), gerado por [`scripts/material-symbols.mjs`](../../frontend/packages/ui/scripts/material-symbols.mjs)), sem fonte nem CDN. O Rounded tem cantos e terminais arredondados, a mesma construção do logo (traço monolinear com cantos suaves), dos controles de 6 px e das superfícies de 10 px; o Sharp, de cantos vivos, contrastava com tudo isso. O opsz 20 foi descartado: nos 16–20 px da interface ele deixa o glifo menor e o traço mais fino, e os ícones pareciam apagados.

**Escala** (tokens `--icon-*`, prop `size` do `Icon`), escolhida pelo papel do ícone e não pela tela:

| Degrau | Tamanho | Onde |
| --- | --- | --- |
| `xs` | 16 px | Junto de texto de 12–13 px: legendas, metadados, ordenação de tabela, separadores do breadcrumb, botões xs |
| `sm` | 18 px | Junto de texto de 14 px: botões com texto, menus, abas, linhas de lista, ações dentro dos campos (limpar, calendário, senha) e ações das linhas (botões de 28–32 px). É o padrão |
| `md` | 20 px | Ícone sozinho: botões só de ícone (38 px), menu lateral, cabeçalho, fechar de modais; a lupa dos campos de busca; status de avisos e toasts, na altura da linha de 20 px |
| `lg` | 24 px | Destaque: blocos de recurso de 40 px, KPIs, botões icon-lg e o menu lateral recuado, onde o ícone é o único sinal do destino |
| `xl` / `2xl` | 32 / 40 px | Círculos de 56 px, estados vazios compactos e miniaturas de vídeo |

O menor degrau da escala é 16 px. Os badges são uma exceção e dimensionam os ícones decorativos em 11 px, seguindo o modelo das notícias. Botões, menus, campos, abas, badges e o menu lateral dimensionam os ícones que recebem. Dentro deles, o próprio componente define o tamanho.

- **Cor**: ícone com rótulo usa a cor do rótulo (botões, menu lateral, menus, abas, links), exceto o símbolo do parceiro de assinatura eletrônica no botão e no cartão de conexão, na cor da marca dele; botões só de ícone ficam em Marinho; ícones dentro dos campos (lupa, setas, calendário, limpar) ficam em Grafite; ícones de apoio ao lado de texto secundário herdam o Grafite do texto; status usam os tokens de status (`text-success`, `text-warning`, `text-destructive`, `text-primary-text` para informação). Cor só por classe (`text-*`): o atributo `color` não pinta o SVG e não é aceito.
- **Preenchimento (FILL 1)**: o menu lateral usa só ícones regulares (contorno), também no item ativo e no aviso do plano (`navIcon` tira o preenchimento; desde 21/11/2026, a pedido do responsável: o preenchido destoava do pacote); o destino atual se distingue pelo fundo e pelo semibold. Fora do menu, os ícones de status (avisos, toasts, resumo de erros, etapas do checkout) são preenchidos, e os alternadores marcados (estrela de prioridade, avaliação) também. A estrela sem prioridade fica em Grafite, e a marcada, dourada.
- Cada destino do menu tem um desenho próprio (Relatórios usa o gráfico, e não a folha de Documentos). A galeria, a escala e os estados ficam em `/dev/styleguide`.
- **Site público e central de ajuda**: ficam fora deste repositório ([site externo](../modulos/site-externo.md)), com os traços do Tabler Icons (MIT). O aplicativo continua com os Material Symbols.

## Ilustrações

- Cenas próprias em SVG, sem pessoas e iguais para todos os usuários (o app não guarda mais o gênero do usuário), em [`illustrations.tsx`](../../frontend/packages/ui/src/components/illustrations.tsx). Cada lugar tem a sua: processos (pasta com balança), contatos, agenda, documentos, financeiro, cobranças, faturas, publicações, atendimentos, comentários, notificações, CRM, workflows, relatórios, cálculos, anexos, histórico, equipe, sessões, cadastros, portal, planos, cupons, exportações, suporte e vídeos, além dos estados de busca, filtros sem resultado, registro não encontrado, falha ao carregar, acesso restrito e tudo em dia. A galeria completa fica em `/dev/styleguide`.
- Grade de 240×160 (3:2): o `EmptyState` usa 240×160 nas páginas e 120×80 no modo compacto (abas, cartões e listas filtradas); até 40 px a ilustração vira o ícone do lugar. O `IllustrationArt` desenha a cena em outros tamanhos (página de suporte).
- Cores pelas classes de [`illustrations.css`](../../frontend/packages/ui/illustrations.css): as cenas usam o tom mais claro da escala de azul no fundo, azul primário nos objetos e tons de azul mais escuros e claros nos detalhes. No tema escuro, as superfícies usam Marinho e os destaques usam Céu. Verde e âmbar acompanham as cores de status do tema.

## E-mails

Um único layout para todos os e-mails ([`MailTemplates.php`](../../backend/app/Core/Services/MailTemplates.php)), com 600 px:

1. Cabeçalho: logo horizontal de 132 px com link para a plataforma.
2. Destaque sobre Marinho: ícone do modelo (quadro Céu de 48 px), título em Roboto Regular (400), frase de apoio (o preheader) e botão em Céu com texto Marinho.
3. Mensagem: saudação em semibold, texto do modelo e quadro de detalhes ou código em Bruma.
4. Segurança: "Por segurança, o Orvya nunca pede sua senha por e-mail", o endereço do botão como alternativa e o suporte.
5. Rodapé: símbolo, "Copyright © {ano} Orvya Digital Ltda.", endereço, motivo do envio, LGPD e links (plataforma, preferências de notificação quando houver, Política de Privacidade e Termos de Uso).

Nos avisos e nos e-mails diários da agenda (compromissos e relatório do dia), a mensagem traz o cartão da notificação (quadro em Bruma com o título, o vínculo, o texto e a linha de categoria e hora em Grafite) ou o quadro de contagens, títulos de seção em Roboto Regular de 18 px e os registros (andamentos, publicações, atividades) separados pela borda `#D2D1D1` (`MailTemplates::mailNotification`, `mailHeading`, `mailEntries`, `mailDetailsHtml`). Dentro de uma atividade, os blocos **Observações**, **Resultado**, **Motivo do cancelamento** e cada checklist têm o rótulo em Marinho semibold de 13 px (`mailBlockLabel`); os itens do checklist feitos levam ✓ e texto riscado em Grafite, e os demais, ○. Texto acima de 700 caracteres entra recolhido, com o começo do texto e **Ver mais**/**Ver menos** em Azul Profundo sublinhado (`mailLongText`, por `<details>`): Apple Mail, Mail do iOS, Samsung Email e Thunderbird recolhem e expandem; Gmail, Outlook e Yahoo mostram o texto inteiro. O quadro de nota lembra o sigilo das informações reproduzidas.

O ícone segue a categoria do modelo (segurança, convite, escritório, cobrança, operação e notificações) ou o tipo do alerta (publicação, andamento, tarefa, agenda…). As imagens são PNG 2x em [`backend/resources/orvya/brand`](../../backend/resources/orvya/brand), embutidas por Content-ID (`MailTemplates::inlineImages`).

## Derivados

[`scripts/tools/brand-assets.cjs`](../../scripts/tools/brand-assets.cjs) combina os traçados de `arquivos-da-marca` com as cores dos tokens do app para gerar o favicon, o ícone do aplicativo, os SVGs públicos de `public/brand`, os PNGs dos e-mails e o logo dos PDFs do engine. Precisa do sharp, que já está na imagem do engine:

```bash
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/repo" -w /repo --entrypoint node orvya-php/engine:1.0.3 scripts/tools/brand-assets.cjs
```
