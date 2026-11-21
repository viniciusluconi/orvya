# Identidade visual Orvya (v1.0 · novembro de 2026)

Referência: canvas "Orvya — Identidade visual" no Claude Design (https://claude.ai/code/artifact/75ddfc43-cc38-4539-9daa-c82a0975e7a5), com as pranchas de logo, versões, construção, paleta, tipografia, aplicações, redes sociais, Painel SuperAdmin e template de e-mail. Os arquivos oficiais estão em [arquivos-da-marca](arquivos-da-marca/) (SVGs com o manifesto C2PA original; `orvya-logo-original.svg` é o arquivo do CorelDRAW).

## Paleta

| Cor | Hex | Uso | Token |
| --- | --- | --- | --- |
| Azul Orvya | `#007EBD` | Logo, ícones, gráficos e títulos grandes. Texto branco sobre ele só a partir de 24 px (4,45:1) | `--identity-primary`, `--primary` |
| Azul Profundo | `#006BA4` | Botões primários, links, textos em azul e controles ativos (5,8:1 com branco) | `--identity-deep`, `--primary-action`, `--button-primary`, `--primary-text` |
| Marinho | `#0B2236` | Textos, títulos e fundos escuros (16,2:1) | `--identity-navy`, `--foreground`, fundo do tema escuro |
| Céu | `#6CC6F2` | Logo e destaques sobre Marinho (8,5:1) | `--identity-sky`, links e botões primários do tema escuro |
| Bruma | `#F3F3F3` | Superfícies, cartões e seleção (cinza neutro desde 13/11/2026, no lugar do azul claro `#EBF5FB`, com a mesma luminosidade) | `--identity-mist`, `--primary-soft`, `--accent` |
| Cinza claro | `#F2F2F2` | Hover e item ativo do menu lateral claro e dos botões de filtro (neutro, sem o azul da Bruma) | `--identity-gray-light`, `--sidebar-accent`, `--filter-hover` |
| Cinza das bordas | `#D9D9D9` | Borda dos botões de filtro e das barras de pesquisa (neutra, sem o azul das linhas) | `--identity-gray-line`, `--filter-border`, `--search-border` |
| Grafite | `#606060` | Texto secundário e legendas (6,3:1) | `--identity-graphite`, `--muted-foreground` |

Status, só na interface do produto e sempre com texto ou ícone: verde `#067D4D` (em dia), âmbar `#A35C00` (atenção) e vermelho `#BA3630` (atrasado), com os badges em `#E3F3EA`/`#046A41`, `#FCEFD9`/`#8F5100` e `#FBE7E5`/`#A82E28`. Linhas: borda `#E3E3E3`, divisória `#F0F0F0` e fundo de campo `#F8F8F8`. Todos os cinzas (Grafite, Tinta `#383838`, linhas, fundo de campo, `on-navy-muted` `#D5D5D5` e a escala `identity-neutral-*`) são neutros, sem o tom azulado: desde 13/11/2026 cada um tem croma zero com a mesma luminosidade OKLab do valor azulado anterior. A Bruma entrou na mesma regra (`#F3F3F3`), assim como o fundo do chat do Atendimento (`#DADADA`, mistura da Bruma com o cinza neutro `gray-ink`); só Céu e Marinho, com os fundos do tema escuro, seguem como azuis da marca. Proporção de uso: 60% branco, 20% Marinho, 12% Azul Orvya e 8% cores de apoio.

A fonte única é [`frontend/packages/tokens/tokens.json`](../../frontend/packages/tokens/tokens.json) (grupo `identity`), que gera `dist/identity.css` para o navegador e `dist/flat.json` para os PDFs do engine. Os e-mails leem a cópia [`backend/resources/orvya/tokens.json`](../../backend/resources/orvya/tokens.json): depois de mudar os tokens, rode `node frontend/packages/tokens/build.mjs` e copie `dist/flat.json` para lá. As escalas intermediárias (`identity-primary-*`, `identity-neutral-*`, `identity-green-*`, `identity-amber-*`, `identity-red-*`) são misturas em OKLab entre os tons oficiais, e todas as paletas do Tailwind (`neutral`, `gray`, `green`, `amber`, `red`, `violet`…) apontam para elas em [`styles/shadcn.css`](../../frontend/apps/web/src/styles/shadcn.css): nenhuma classe de cor sai da paleta.

## Tipografia

- **Outfit** (Google Fonts, OFL): títulos, destaques e números grandes. No app, a classe `font-heading` (PageHeader, títulos de card, modal, painel e estado vazio, KPIs).
- **Inter**: textos, interface e dados, com algarismos tabulares (aplicados no `html`).
- Escala: Display 56/64 (Outfit 600, −2%), Título 32/40 (Outfit 600, −1%), Subtítulo 20/28 (Outfit 500), Corpo 16/26 (Inter 400), Legenda 13/20 (Inter 500). A interface usa 14 px no corpo; os pesos são 400, 500 e 600.
- As fontes são servidas pelo próprio app (`@fontsource-variable/inter` e `@fontsource-variable/outfit`), sem Google Fonts em tempo de execução (CSP `font-src 'self'`). Os e-mails não carregam fontes remotas: usam Outfit e Inter quando instaladas, com Segoe UI, Helvetica e Arial como reserva.
- O PDF da planilha de cálculo (engine) embute as mesmas fontes em TTF (`services/engine/public/fonts`, com as licenças OFL): Outfit SemiBold no título e Inter Regular e SemiBold no texto, com algarismos tabulares.

## Logo e símbolo

- Componentes em [`Illustration.tsx`](../../frontend/packages/ui/src/components/Illustration.tsx): `Logo` (`tone`: `theme` — Azul Orvya no claro e branco no escuro —, `white`, `sky`, `navy`), `LogoSymbol` e `SuperAdminLogo` (`stacked`, `tone`: `theme`, `negative`, `white`, `navy`). Os traçados vêm dos arquivos oficiais ([`logoPaths.ts`](../../frontend/packages/ui/src/components/logoPaths.ts)).
- Versões aprovadas: cor sobre fundos claros; branco sobre fundos escuros, Azul Orvya e fotos; Céu sobre Marinho; Marinho monocromático. Não distorcer, girar, aplicar sombras ou efeitos, usar cores fora da paleta nem remover o ponto. Área de proteção de 2p; mínimo de 96 px no horizontal e 16 px no símbolo.
- Tamanhos na interface: 130 px de largura nos cabeçalhos do portal e das telas de acesso (`HEADER_LOGO_WIDTH`); no aplicativo, 112 px no topo do menu lateral expandido (`SIDEBAR_LOGO_WIDTH`) e 96 px, o mínimo, no cabeçalho com o menu recuado ou em gaveta (`COMPACT_HEADER_LOGO_WIDTH`; 80 px abaixo de 640 px), pedido do responsável em 17/11/2026.
- Painel SuperAdmin: barra superior clara com o horizontal em cor (mínimo de 32 px de altura; o símbolo no celular) e barra lateral escura com o empilhado negativo (mínimo de 120 px de largura).
- Favicon: símbolo sem fundo em Azul Orvya (`public/favicon.svg` e `favicon.png`). Ícone do aplicativo: símbolo branco sobre Azul Orvya (`public/apple-touch-icon.png`, sem cantos, que o iOS arredonda).

## Componentes

Botões e filtros no tamanho compacto (sm, o padrão; não há tamanho "default"): 36 px de altura, 10 px de padding lateral e 6 px de raio nos quatro cantos, em regular (400) (xs com 31 px e 7 px, lg com 40 px); botão primário em Azul Profundo; campos com 36 px de altura e 6 px de raio; botões de filtro sem fundo em repouso, com hover e aberto em cinza claro `#F2F2F2` e a borda em `#D9D9D9`; barras de pesquisa sem fundo em nenhum estado, só com a borda em `#D9D9D9`; superfícies com 10 px; badges em pílula de 12 px semibold com o fundo suave do status; avatares em Bruma com as iniciais em Azul Profundo; ícones conforme a seção [Ícones](#ícones); cabeçalhos de tabela em 13 px semibold, sem caixa alta, e divisórias `#F0F0F0` entre linhas. O tema escuro usa Marinho de fundo, logo negativo, links em Céu e botões em Céu com texto Marinho. O tema é escolhido no cabeçalho por um interruptor em pílula de 36 × 18 px, discreto ao lado dos botões só de ícone, com o botão branco de 14 px e o sol e a lua em 14 px (exceção à escala de ícones, que começa em 16 px): no claro, trilho cinza (`--switch-off`) com o sol à direita; no escuro, trilho Marinho claro com a lua à esquerda. As telas públicas (login, cadastro, senha, convite e instalação) têm o painel da marca em Marinho, com logo negativo e o símbolo em Céu.

**Menu lateral**: expandido com 260 px, itens de 40 px de altura com o rótulo em medium (500) (ícone de 20 px na cor do rótulo) e 2 px entre eles; recuado com 72 px (`--size-sidebar-w-collapsed`), alvos de 48 × 40 px com o mesmo canto de 6 px do item expandido, ícones de 24 px e 12 px de respiro de cada lado. O topo do menu mantém a altura nos dois estados, com o botão de recolher ou expandir na altura do cabeçalho, e por isso cada item fica no mesmo lugar ao recolher. O item ativo e o hover têm o fundo de seleção (cinza claro `#F2F2F2` no escritório, Marinho claro no Super Admin); o ativo tem ainda o rótulo em semibold (600), com o mesmo ícone regular (contorno) dos demais: o menu não usa ícone preenchido. Cada destino tem um desenho próprio, e o mesmo desenho só se repete entre o menu do escritório e o do Super Admin quando a função é a mesma (a página inicial e as configurações): Atendimentos, as conversas com os clientes, é a pessoa falando (`record_voice_over`), e o fone (`support_agent`) fica com o Atendimento (suporte) do Super Admin; Aquisição é o clique no anúncio (`ads_click`), e o gráfico (`analytics`), com os Relatórios do escritório. Assinaturas eletrônicas fica logo abaixo da Área de trabalho, com o mesmo estilo dos demais itens; o símbolo do parceiro, na cor da marca dele (token `identity-odsign`, clareado no tema escuro), aparece só no botão e no cartão de conexão. No recuado, o nome aparece na dica ao passar o mouse e os contadores viram selo sobre o ícone. A escolha entre expandido e recuado fica salva no navegador. No teste grátis, o fim do menu (acima da versão) traz um card translúcido no verde de status, com o ícone de atenção (regular), os dias restantes em verde e o botão verde Contratar (para quem gerencia o plano). Fora do teste, quem gerencia o plano vê no mesmo lugar, em âmbar e com o botão primário, a assinatura que pede ação: pagamento pendente, fatura vencida, assinatura suspensa ou cancelada, ou nenhum plano ativo. O cabeçalho não tem mais o Contratar. Recuado, o card vira um ícone de 48 × 40 px com o texto na dica.

## Ícones

- **Estilo**: Material Symbols **Rounded**, peso 400, GRAD 0 e tamanho óptico 24 (o padrão do Material), em SVG embutido ([`material-symbols.ts`](../../frontend/packages/ui/src/material-symbols.ts), gerado por [`scripts/material-symbols.mjs`](../../frontend/packages/ui/scripts/material-symbols.mjs)), sem fonte nem CDN. O Rounded tem cantos e terminais arredondados, a mesma construção do logo (traço monolinear com cantos suaves), dos controles de 6 px e das superfícies de 10 px; o Sharp, de cantos vivos, contrastava com tudo isso. O opsz 20 foi descartado: nos 16–20 px da interface ele deixa o glifo menor e o traço mais fino, e os ícones pareciam apagados.

**Escala** (tokens `--icon-*`, prop `size` do `Icon`), escolhida pelo papel do ícone e não pela tela:

| Degrau | Tamanho | Onde |
| --- | --- | --- |
| `xs` | 16 px | Junto de texto de 12–13 px: badges, legendas, metadados, ordenação de tabela, separadores do breadcrumb, botões xs |
| `sm` | 18 px | Junto de texto de 14 px: botões com texto, menus, abas, linhas de lista, ações dentro dos campos (limpar, calendário, senha) e ações das linhas (botões de 28–32 px). É o padrão |
| `md` | 20 px | Ícone sozinho: botões só de ícone (36 px), menu lateral, cabeçalho, fechar de modais; a lupa dos campos de busca; status de avisos e toasts, na altura da linha de 20 px |
| `lg` | 24 px | Destaque: blocos de recurso de 40 px, KPIs, botões icon-lg e o menu lateral recuado, onde o ícone é o único sinal do destino |
| `xl` / `2xl` | 32 / 40 px | Círculos de 56 px, estados vazios compactos e miniaturas de vídeo |

Não há degrau abaixo de 16 px: menor que isso o desenho perde a leitura. Botões, menus, campos, abas, badges e o menu lateral já dimensionam os ícones que recebem, então dentro deles não se passa `size`; o TypeScript só aceita os degraus da escala.

- **Cor**: ícone com rótulo usa a cor do rótulo (botões, menu lateral, menus, abas, links), exceto o símbolo do parceiro de assinatura eletrônica no botão e no cartão de conexão, na cor da marca dele; botões só de ícone ficam em Marinho; ícones dentro dos campos (lupa, setas, calendário, limpar) ficam em Grafite; ícones de apoio ao lado de texto secundário herdam o Grafite do texto; status usam os tokens de status (`text-success`, `text-warning`, `text-destructive`, `text-primary-text` para informação). Cor só por classe (`text-*`): o atributo `color` não pinta o SVG e não é aceito.
- **Preenchimento (FILL 1)**: o menu lateral usa só ícones regulares (contorno), também no item ativo e no aviso do plano (`navIcon` tira o preenchimento; desde 21/11/2026, a pedido do responsável: o preenchido destoava do pacote); o destino atual se distingue pelo fundo e pelo semibold. Fora do menu, os ícones de status (avisos, toasts, resumo de erros, etapas do checkout) são preenchidos, e os alternadores marcados (estrela de prioridade, avaliação) também. A estrela sem prioridade fica em Grafite, e a marcada, dourada.
- Cada destino do menu tem um desenho próprio (Relatórios usa o gráfico, e não a folha de Documentos). A galeria, a escala e os estados ficam em `/dev/styleguide`.
- **Site público e central de ajuda**: ficam fora deste repositório ([site externo](../modulos/site-externo.md)), com os traços do Tabler Icons (MIT). O aplicativo continua com os Material Symbols.

## Ilustrações

- Cenas próprias em SVG, sem pessoas e iguais para todos os usuários (o app não guarda mais o gênero do usuário), em [`illustrations.tsx`](../../frontend/packages/ui/src/components/illustrations.tsx). Cada lugar tem a sua: processos (pasta com balança), contatos, agenda, documentos, financeiro, cobranças, faturas, publicações, atendimentos, comentários, notificações, CRM, workflows, relatórios, cálculos, anexos, histórico, equipe, sessões, cadastros, portal, planos, cupons, exportações, suporte e vídeos, além dos estados de busca, filtros sem resultado, registro não encontrado, falha ao carregar, acesso restrito e tudo em dia. A galeria completa fica em `/dev/styleguide`.
- Grade de 240×160 (3:2): o `EmptyState` usa 240×160 nas páginas e 120×80 no modo compacto (abas, cartões e listas filtradas); até 40 px a ilustração vira o ícone do lugar. O `IllustrationArt` desenha a cena em outros tamanhos (página de suporte).
- Cores pelas classes de [`illustrations.css`](../../frontend/packages/ui/illustrations.css): fundo em Bruma, objetos em Azul Orvya, Azul Profundo e Céu, detalhes em Marinho e status em verde e âmbar; no tema escuro, fundo `#0D3A5A`, superfícies Marinho e destaques em Céu.

## E-mails

Um único layout para todos os e-mails ([`MailTemplates.php`](../../backend/app/Core/Services/MailTemplates.php)), com 600 px:

1. Cabeçalho: logo horizontal de 132 px com link para a plataforma.
2. Destaque sobre Marinho: ícone do modelo (quadro Céu de 48 px), título em Outfit, frase de apoio (o preheader) e botão em Céu com texto Marinho.
3. Mensagem: saudação em semibold, texto do modelo e quadro de detalhes ou código em Bruma.
4. Segurança: "Por segurança, o Orvya nunca pede sua senha por e-mail", o endereço do botão como alternativa e o suporte.
5. Rodapé: símbolo, "Copyright © {ano} Orvya Digital Ltda.", endereço, motivo do envio, LGPD e links (plataforma, preferências de notificação quando houver, Política de Privacidade e Termos de Uso).

Nos avisos e nos e-mails diários da agenda (compromissos e relatório do dia), a mensagem traz o cartão da notificação (quadro em Bruma com o título, o vínculo, o texto e a linha de categoria e hora em Grafite) ou o quadro de contagens, títulos de seção em Outfit de 18 px e os registros (andamentos, publicações, atividades) separados pela borda `#E3E3E3` (`MailTemplates::mailNotification`, `mailHeading`, `mailEntries`, `mailDetailsHtml`). Dentro de uma atividade, os blocos **Observações**, **Resultado**, **Motivo do cancelamento** e cada checklist têm o rótulo em Marinho semibold de 13 px (`mailBlockLabel`); os itens do checklist feitos levam ✓ e texto riscado em Grafite, e os demais, ○. Texto acima de 700 caracteres entra recolhido, com o começo do texto e **Ver mais**/**Ver menos** em Azul Profundo sublinhado (`mailLongText`, por `<details>`): Apple Mail, Mail do iOS, Samsung Email e Thunderbird recolhem e expandem; Gmail, Outlook e Yahoo mostram o texto inteiro. O quadro de nota lembra o sigilo das informações reproduzidas.

O ícone segue a categoria do modelo (segurança, convite, escritório, cobrança, operação e notificações) ou o tipo do alerta (publicação, andamento, tarefa, agenda…). As imagens são PNG 2x em [`backend/resources/orvya/brand`](../../backend/resources/orvya/brand), embutidas por Content-ID (`MailTemplates::inlineImages`).

## Derivados

[`scripts/tools/brand-assets.cjs`](../../scripts/tools/brand-assets.cjs) gera, a partir de `arquivos-da-marca`, o favicon, o ícone do aplicativo, os SVGs públicos de `public/brand`, os PNGs dos e-mails e o logo dos PDFs do engine. Precisa do sharp, que já está na imagem do engine:

```bash
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/repo" -w /repo --entrypoint node orvya-php/engine:1.0.3 scripts/tools/brand-assets.cjs
```
