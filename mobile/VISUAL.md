# Guia visual do app

As regras que mantêm as telas com a mesma cara. Os valores estão em `src/theme/index.ts`; os componentes, em
`src/components`. Numa tela, use os componentes: nada de cor, tamanho de letra ou medida de ícone solta.

## Fundo e blocos

| Tela                                                                                       | Fundo                       |
| ------------------------------------------------------------------------------------------ | --------------------------- |
| Listas, formulários, entrada e conversa do Assistente                                      | Branco                      |
| Em blocos: o registro aberto, Publicações, Financeiro, Cobranças, Painéis, Perfil, Ajustes | Cinza bem claro (`grouped`) |
| Folhas (`Sheet`)                                                                           | Vidro branco                |

- A tela em blocos usa `ScrollScreen grouped` ou, com abas e listas dentro, `<Page grouped>` em volta de tudo. As duas também
  pintam a barra do iPhone.
- Bloco é `Block`, `Card` (com título) ou `MenuGroup` (linhas). Não tem contorno nem sombra: é branco no cinza e cinza no
  branco, sozinho. Dentro de outro bloco, ele se inverte.
- Financeiro e Cobranças vão direto à lista, sem cartões de valores no alto.
- As listas (`PagedList`, `GroupedList`) viram um bloco só dentro de uma tela em blocos. Se cada item já é um bloco, `blocks`.
- Entre itens, uma linha fina, bem clara e recuada (`colors.border`, e nenhuma outra cor). `Row` e `MenuRow` já têm a delas; em
  outras linhas, `RowLine` ou `Divider`. O último item não tem linha.
- O nome que abre um registro, numa lista, é azul (`RowTitle`). Nas listas de valores ele é preto: ali a cor diz se o dinheiro
  entra ou sai.

## Botões e ícones

- Todo botão é `Button`, `IconButton` ou, na barra, `HeaderButton` e `HeaderIcons`.
- Vidro branco com ícone e texto **pretos**. Só a ação principal é azul (`primary`) e só a que destrói é vermelha (`danger`),
  as duas com ícone e texto brancos. `dangerSoft` é o vidro branco com texto vermelho, para excluir e encerrar.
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

- `Sheet` sobe do fim da tela, encostada nas laterais e embaixo, com o fundo de vidro. Não tem botão de fechar no cabeçalho:
  fecha arrastando ou tocando fora.
- À direita do título só cabe uma ação da própria folha, como "Limpar" ou copiar.

## Abas, pesquisa e vidro

- Abas de uma tela: `Tabs`, com `fixed` quando ficam presas no alto. Escolha entre duas a quatro visões: `Segmented`.
- Pesquisa: `SearchField` ou `SearchToolbar`, em vidro. Ela rola junto com a lista.
- Vidro é para o que flutua ou se toca. Bloco de conteúdo nunca é de vidro.
