# Cores do Assistente

Paleta de 17/12/2026 (13:40 UTC), a pedido do dono; botão de enviar do chat, de 22/12/2026. O Assistente usa o **azul primário do app** e um **degradê até um
azul bem claro e brilhante (azul bebê)**. Vale para o aplicativo, o Super Admin, o site, as imagens de divulgação e a
documentação. Substitui o índigo/violeta (até 16/12/2026), o preto (17/12/2026, madrugada) e o laranja `#FF6A00`
(17/12/2026, de ~12:00 às 13:40 UTC).

## Paleta

| Papel                  | Claro     | Escuro    | Token (`frontend/packages/tokens/tokens.json`)        |
| ---------------------- | --------- | --------- | ----------------------------------------------------- |
| Azul primário (início) | `#2781F6` | `#579DF8` | `captain-600` / `captain-400` (= `primary-600/400`)   |
| Azul bebê (fim)        | `#7FD4FF` | `#9EDFFF` | `captain-glow` / `captain-glow-dark`                  |

- De `captain-50` a `captain-700`, os valores são os mesmos do azul do app (`primary-*`); botões, links e anéis de foco do
  Assistente ficam no azul primário. Os três tons escuros são outros: `captain-800/900/950` são azuis (`#1A56A4`, `#154283`
  e `#0D2A55`), e `primary-800/900/950`, cinzas.
- A escala `captain-*` tem valores próprios no `tokens.json`, não apelidos: quem mudar o azul em `primary-*` precisa mudar
  aqui também.
- `captain-violet` e `captain-violet-dark` ficaram como apelidos do azul bebê (`var(--identity-captain-glow…)`), para o
  código antigo que ainda usa esses nomes. O token `captain-orange` deixou de existir (virou `captain-glow`).
- Só duas cores: azul primário e azul bebê, sem tom no meio.

## Degradê

```css
/* selos e botões */
linear-gradient(100deg, #2781F6, #7FD4FF);
/* emblema (SVG): paradas 0 e 1, na diagonal (x1=0 y1=0 x2=1 y2=1) */
```

## Nome e cartões

- O nome "Assistente" fica sempre na cor do texto (preto no tema claro, `--foreground`; no site, `--hs-ink`), sem
  degradê. O degradê fica na marca, nos selos e no botão de enviar da barra do rodapé.
- Cartões do Assistente (`.captain-card`, nas fichas de processo, publicação e cliente) são compactos (`Card compact`,
  botões `sm`, espaçamento de 8 px), com o anel azul e sem a faixa quadriculada no topo.

## Onde está aplicado

- **App** (`frontend/apps/web/src/styles/captain.css` e `captain-assistant.css`): emblema e marca (`CaptainEmblem`, `GradientMark`) e o botão de enviar da
  barra do rodapé (`.captain-breeze-send`: redondo, em degradê). No chat, o Enviar é quadrado (36 px, raio de 8 px) e azul liso
  (`--button-primary`), cinza-claro enquanto não há o que enviar.
  Sem moldura em volta da marca: o rastro animado em volta do emblema e do item do menu saiu, e a faixa de luz do emblema
  fica escondida no Safari/iPhone (lá ela vira um quadrado claro). Cores só pelos tokens: o lint-hex barra hex nesses arquivos.
- **Site** (tema `orvya-hs`, `site/tema-orvya-hs/assets/css/orvya-captain.css` e `hs.css`): variáveis `--cpt-orange` (o nome ficou, o valor é o azul bebê `#7FD4FF`),
  `--cpt-grad` (`.cpt-name`, o nome, fica em preto); `--cpt-ind` (marca de cor única) virou o azul primário. Emblemas embutidos nas páginas
  /recursos/captain/ (ID 213) e no artigo ID 217 com as duas paradas.
- **Imagens**: banner da campanha da central ("Resuma um processo em segundos") com o botão e o emblema em degradê.

## Regras

- Não trocar a cor primária do app por causa do Assistente: o azul é o mesmo.
- O azul bebê aparece só no degradê e em detalhes (pontuação de destaque, fim do rastro); nunca como cor de fundo inteira
  de botão sozinho.
- Texto sobre o degradê é branco; como o fim do degradê é claro, o texto fica no começo (lado do azul primário) ou em
  peso maior.
