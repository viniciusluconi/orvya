# Guia visual do app

As regras que mantêm as telas com a mesma cara. Os valores estão em `src/theme/index.ts`; os componentes, em
`src/components`. Numa tela, use os componentes: nada de cor, tamanho de letra ou medida de ícone solta.

## Fundo e blocos

No iPhone e no iPad, o app inteiro tem a cara dos Ajustes do iOS e fica sempre no claro, mesmo com o aparelho no escuro
(`userInterfaceStyle` em `app.config.ts`). O Android acompanha o tema do aparelho e tem as páginas brancas. A diferença está em
`src/theme/look.ts` e `look.android.ts`.

| Parte                     | iPhone e iPad                           | Android, no claro            | Android, no escuro   |
| ------------------------- | --------------------------------------- | ---------------------------- | -------------------- |
| Fundo de toda tela e menu | `#F2F2F7`, o dos Ajustes                | Branco                       | Preto                |
| Blocos e campos           | Branco puro, sem sombra nem contorno    | Brancos, com uma sombra leve | Um degrau mais claro |
| Listas em blocos          | As linhas juntas num bloco só           | Um bloco por item            | Um bloco por item    |
| Botão dentro de um bloco  | Cinza liso, sem vidro                   | Pílula branca com sombra     | Pílula grafite       |
| Folhas (`Sheet`)          | O fundo dos Ajustes, com campos brancos | Vidro branco                 | Vidro grafite        |

Com o menu aberto, a página atrás dele escurece (`dim`); fixo ao lado da tela, o que separa os dois é uma linha fina.

- A tela em blocos usa `ScrollScreen grouped` ou, com abas e listas dentro, `<Page grouped>` em volta de tudo. As duas também
  pintam a barra do iPhone.
- Bloco é `Block`, `Card` (com título) ou `MenuGroup` (linhas). Não tem contorno: é branco na página em blocos
  e cinza sozinho numa tela sem blocos (no iPhone, toda tela é em blocos), e dentro de outro bloco se inverte. No escuro, cada camada é um degrau mais clara que a de trás.
- Quem sabe a camada são `Page`, `Block` e `Sheet`: `useBackdrop()` dá a cor do que está atrás, para uma barra ou linha se
  confundir com ela, e `useFill()`, a de um campo. Não pinte um fundo com `colors.background` fora do começo de uma tela.
- Financeiro e Cobranças vão direto à lista, sem cartões de valores no alto.
- As listas (`PagedList`, `GroupedList`) montam os blocos sozinhas numa tela em blocos: um só no iPhone, um por item no
  Android. Se o próprio item já é um `Block`, use `blocks`.
- Entre itens, uma linha fina, bem clara e recuada (`colors.border`, e nenhuma outra cor). `Row` e `MenuRow` já têm a delas; em
  outras linhas, `RowLine` ou `Divider`. O último item não tem linha.
- O nome que abre um registro, numa lista, é azul (`RowTitle`). Nas listas de valores ele é preto: ali a cor diz se o dinheiro
  entra ou sai.

## Tema claro e escuro

- No Android, o app acompanha o tema do aparelho; no iPhone e no iPad, fica no claro. Cada cor de `colors` já tem as duas versões, e quem troca é o sistema: num estilo, use a cor
  e pronto.
- Preenchimento e texto são papéis diferentes. O preenchimento é igual nos dois temas, com branco em cima; o texto e o ícone
  clareiam no escuro:

  | Cor      | Preenchimento                                      | Texto e ícone     |
  | -------- | -------------------------------------------------- | ----------------- |
  | Azul     | `primary`                                          | `link`            |
  | Vermelho | `danger`                                           | `alert`           |
  | Verde    | `success`                                          | `done`            |
  | Laranja  | `warning`                                          | `attention`       |
  | Preto    | `strong`, branco no escuro, com `onStrong` em cima | `action` e `text` |

- Fundo suave na cor de uma atividade: `wash(cor)`. Degradê: `gradient(...)`. Sombra: só as do tema.
- Um desenho em SVG e o tom do vidro não trocam sozinhos: peça a cor já escolhida a `useShade()`. `Icon` e `Glass` já fazem isso.
- Cor que vem dentro de um texto (Word, tribunal) passa por `paintOf`, que a clareia até ser lida.
- Cor nova é um par, `themed(clara, escura)`, em `src/theme/index.ts`. O teste do tema confere o contraste das duas.

## iPhone e iPad

- `useLayout()` diz o arranjo pela largura da janela, e não pelo aparelho: o iPad dividido com outro app pode ser estreito como um
  iPhone. `wide` vale a partir de 700; `docked`, de 1.000.
- O que não encosta nas laterais usa `column`: cabeçalho, abas, listas, blocos e formulários começam e terminam no mesmo lugar.
- Em janela larga, a folha é um cartão no meio da tela, os dados de uma ficha (`Details`) ficam em duas colunas, a semana da Agenda
  mostra os sete dias, e o mês, a lista ao lado do calendário.
- Com `docked`, o menu lateral fica fixo ao lado da tela, com todas as abas, e a barra de baixo não aparece. A área escolhida nele
  é uma tela principal, sem botão de voltar.
- Texto que fala do aparelho usa `THIS_DEVICE`.

## Android

O mesmo arranjo, as mesmas cores, ícones, pílulas e cantos. O que segue a plataforma:

- **Letra:** a Inter, a fonte do web. É a que mais se parece com a do iPhone, e a do sistema muda de um fabricante para outro.
- **Vidro:** superfície cheia, sem desfoque, com o tom e a sombra da marca.
- **Barra:** o título fica à esquerda, ao lado do botão de voltar. Ela é do app (`ScreenHeader`), com os botões em pílulas.
- **Folhas:** as do app, que também fecham com o voltar do sistema. Com alterações, a pergunta vem antes.
- **Toque:** a onda do Android, no contorno do botão, no lugar do botão que encolhe.
- **Listas suspensas:** as do sistema, saindo do botão, com os ícones e as cores do app.
- **Hora:** o relógio do Android. A data continua no calendário do app.
- **Tablet:** `wide` e `docked` valem como no iPad. O celular fica só em pé.
- Texto que manda a pessoa às configurações do aparelho usa `SETTINGS`.

## Botões e ícones

- Todo botão é `Button`, `IconButton` ou, na barra, `HeaderButton` e `HeaderIcons`.
- Pílula sem cor com ícone e texto **pretos**, ou brancos no escuro. Só a ação principal é azul (`primary`) e só a que destrói é
  vermelha (`danger`), as duas com ícone e texto brancos. `dangerSoft` é a pílula sem cor com texto vermelho, para excluir e
  encerrar.
- `Icon` recebe o papel, e o papel dá o tamanho: `button` (24) no cabeçalho, na barra de abas e nos botões só de ícone;
  `text` (20, o padrão) ao lado de um texto; `small` (16) num metadado e na seta de lista suspensa. O traço de todos tem o
  peso da seta de voltar do iPhone (`iconStroke`). Mudou? Refaça `assets/imagens/voltar.png`, que é a seta da barra.
- Ícone que não é botão, só informa: `colors.muted`.
- Botão só de ícone: 40; dentro de um bloco ou de uma linha, `small` (32).
- Editar é sempre `edit`, o quadrado com o lápis; selecionar, `check-square`; excluir, `trash-alt`; mais ações, `ellipsis-h`;
  anexar, `paperclip`.
- Na barra do iPhone, os botões ficam em pílulas de vidro: do iOS 26 em diante, quem as desenha é o sistema; antes, o app.

## Menus

- Lista suspensa é o menu do iPhone, preso ao botão: `menu={{ actions }}` em `Button`, `IconButton`, `HeaderIcons`,
  `MenuRow`, `PickerField` ou, em outra forma, `<Menu>`.
- Numa linha de lista, `<Row menu={…}>` abre o menu ao segurar e já entrega as ações ao VoiceOver.
- Escolha entre poucas opções: `SelectField` nos formulários e `optionsMenu(…)` num botão com `arrow`. Acima de doze, folha
  com pesquisa. Várias escolhas, folha.
- `title` só quando os itens não dizem do que se trata. Ações comuns têm `icon`; num mesmo menu, todas ou nenhuma.
- Pergunta que interrompe não é menu: `confirm`, ou `ask` quando há mais de uma resposta.

## Letra

Seis tamanhos: 22 (`title`), 20 (`section`), 17 (`heading`, `input`, `reading`), 15 (`body`, `medium`, `strong`), 13 (`small`,
`smallStrong`) e 11 (`tiny`). Três pesos: 400, 500 e 600. Texto de apoio é `body` ou `small` com `tone="muted"`.

## Folhas

- `Sheet` sobe do fim da tela, encostada nas laterais e embaixo, com o fundo das telas; no iPad, é um cartão. Não tem botão de
  fechar no cabeçalho: fecha arrastando ou tocando fora.
- À direita do título só cabe uma ação da própria folha, como "Limpar" ou copiar.

## Abas, pesquisa e o que flutua

- Abas de uma tela: `Tabs`, com `fixed` quando ficam presas no alto. Escolha entre duas a quatro visões: `Segmented`.
- Pesquisa: `SearchField` ou `SearchToolbar`, na mesma pílula branca dos botões. Ela rola junto com a lista.
- Um branco só: no iPhone, botões, abas, filtros, pesquisa e barra de abas têm o branco sólido dos blocos, sem o vidro do iOS
  26, que no aparelho não fica no mesmo tom deles. O vidro que resta é o da barra das telas, que o próprio sistema desenha.
