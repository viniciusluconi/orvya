# Site público (orvya.net)

O site público é um WordPress, hospedado à parte do app. Esta pasta guarda o código do tema ativo
e os geradores do conteúdo das páginas reestruturadas, para revisão e histórico.

## Tema `orvya-hs` (ativo desde 16/12/2026)

Layout no padrão de sites de software B2B de referência (HubSpot): barra utilitária, menu principal com painéis
abertos no clique, barra fixa com o ícone da marca ao rolar, fontes HubSpot Sans e HubSpot Serif (usadas com
permissão do titular; os arquivos `assets/fonts/HubSpot*.woff2` ficam só no servidor e não entram neste
repositório público), com Onest e Literata (OFL) como alternativas, ícones Lucide (ISC) em
`assets/img/hs-icons.svg` com os mesmos ids `oi-*` do conjunto anterior, ícones das lojas de aplicativos do Simple Icons (CC0),
fundo creme, cartões com borda fina, faixa final escura e rodapé em colunas. Mantém a cor primária (`#2781F6`)
e os logotipos do Orvya. O Assistente usa o azul primário com degradê até o azul bebê `#7FD4FF` (`orvya-captain.css`, variável
`--cpt-grad`; ver `docs/identidade-visual/assistente-cores.md`).

- `tema-orvya-hs/inc/hs-nav.php`: estrutura do menu (Recursos, Soluções, Planos, Conteúdos), barra utilitária e rodapé.
- `tema-orvya-hs/header.php`, `footer.php`: cabeçalho e rodapé novos.
- `tema-orvya-hs/assets/css/hs.css`: camada visual, carregada por último. Também restiliza o conteúdo que já
  existia nas páginas (heróis claros, cartões, perguntas, faixa final e planos).
- `tema-orvya-hs/assets/js/hs.js`: menu, gaveta do celular, carrossel, abas, faixa de logos, chamada fixa no celular,
  tabela de comparação dos planos.
- O botão do chat aparece depois da primeira interação ou de 12 s, para não cobrir o herói. O atendimento (Libredesk)
  grava cookies ao carregar e por isso só é buscado no clique, ou quando a pessoa já conversou naquele navegador.

Os módulos compilados que as páginas carregam (`assets/js/orvya/*.astro_*.js` e as dependências deles; o ALTCHA é MIT,
licença em `/licencas/altcha.txt` do site) também ficam aqui, porque são eles que rodam no site. No servidor há ainda
arquivos que não entram neste repositório: as fontes proprietárias, Inter e Host Grotesk, `screenshot.png`,
`assets/img/ilustracoes/`, o plugin `orvya-site` e as versões antigas dos módulos.

A fonte da verdade é o servidor: antes de mudar o tema, compare `ORVYA_TR_VERSION` (`functions.php`) dos dois lados e
traga para cá o que estiver só lá.

## Regras do servidor (`htaccess`)

`site/htaccess` é o `.htaccess` da raiz do site. O bloco entre `BEGIN WordPress` e `END WordPress` é do WordPress e não se
edita à mão.

## Testes

`node --test site/testes/*.test.mjs` (também roda em `scripts/checks.sh frontend-tests`): privacidade, chat, planos, menu,
telas estreitas, listagens, tema, regras do servidor e textos. Precisa das dependências de `frontend/` e do PHP: `tema-de-mentira.php`
desenha os modelos do tema sem WordPress.

## Conteúdo das páginas

Gerado por `conteudo/home.py` (página inicial, ID 8) e `conteudo/lp.py` (campanhas: software jurídico, ID 27, e
monitoramento de publicações, ID 227, criada nesta mudança). O HTML gerado está em `conteudo/gerado/`
e é o registro do que está no ar: mudança em página publicada entra como troca de trecho (`conteudo/textos.php`, abaixo).

Recursos e soluções (25 páginas e os 2 índices, exceto a do Assistente) são convertidos do HTML anterior por
`conteudo/convert.py` (`python3 convert.py <export-das-páginas.json> <saída>`); o resultado está em
`conteudo/gerado/recursos-solucoes/`, nomeado pelo ID da página.

Correções de trecho nas páginas e nos artigos ficam em `conteudo/textos/<data>.json`, com o antes, o depois e quantas vezes
o trecho aparece. `conteudo/textos.php` confere e só simula por padrão; com `aplicar`, guarda a cópia do que muda e grava
no conteúdo, no resumo e nos metadados (SEO e dados estruturados). Texto jurídico só entra com a palavra `juridico`.
Não use «Ferramentas › Importar Orvya» no site: ele regrava as páginas com o conteúdo de 10/12/2026.

## Páginas dos anúncios (Google Ads)

| Grupo de anúncios | Página final |
|---|---|
| Software jurídico | `/` e `/campanhas/software-juridico/` |
| Monitoramento de publicações (DJEN) | `/campanhas/monitoramento-de-publicacoes/` |

Os links de cadastro (`app.orvya.net/signup`) recebem `gclid`, UTM, `lp` e `ts` pelo script de privacidade do
site, como antes: as conversões offline continuam atribuídas.

## Reverter

Antes de publicar, guarde uma cópia do tema e exporte o conteúdo e os metadados das páginas que vão mudar. Para voltar,
restaure essa cópia do tema e o `post_content` e os metadados das páginas a partir da exportação.
