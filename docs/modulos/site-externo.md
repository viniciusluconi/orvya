# Site e central de ajuda (fora deste repositório)

O site público (orvya.net, com `www`) e a central de ajuda (docs.orvya.net) rodam numa hospedagem própria, a
Hostinger, com código fora deste repositório. O DNS desses domínios aponta para lá. Este repositório é só o app, em
app.orvya.net: a raiz abre `/app`, e nada nele é indexável (`X-Robots-Tag: noindex, nofollow` e `robots.txt`
fechado no nginx do contêiner).

## O que o site usa do app

O site chama a API do app servidor a servidor, pelo módulo `PublicSite` (`backend/app/Modules/PublicSite`):

- `GET /api/v1/public/site` (aberta, `Cache-Control: public, max-age=60`, sem cookie): `{ version: 1, generatedAt,
  brand: { name, company, companyId, address: { street, city, region, postalCode }, supportEmail, contactEmail,
  instagram, instagramHandle, youtube }, links: { site, app, helpCenter, terms, privacy }, plans, tools: { oabPreview } }`.
  `plans` é o mesmo array de `GET /api/v1/plans`; `tools.oabPreview` diz se a busca pela OAB está ligada (Super Admin ›
  Configurações). A chave `chat` saiu em 01/12/2026, com o chat do site ([descontinuados](descontinuados.md)): o site não
  tem mais chat, e as rotas `/api/v1/public/site/chat*` respondem 404. Desde 23/11/2026 os planos não trazem mais
  `storageBytes` nem o adicional `EXTRA_STORAGE`: o armazenamento é ilimitado em todos ([planos](planos.md)), e o site mostra
  "Armazenamento ilimitado" nos cartões e "Ilimitado" na tabela de comparação (desde 23/11/2026, com proteção: campo que
  não é um número finito some e o build do site falha se uma página sair com "NaN").
- Com a chave no cabeçalho `X-Site-Key` (`SiteKey`):
  - `POST /api/v1/public/site/hits`: uma visita ou um clique, `{ kind: 'view' | 'cta', path, button?, utm_source?,
    utm_medium?, utm_campaign?, click?, ref? }`, sempre 204 com corpo válido (conte ou não). Vai para o
    `SiteHitDaily` e o relatório de Aquisição do Super Admin.
  - `GET /api/v1/public/site/oab-preview/challenge` → `{ algorithm: 'SHA-256', challenge, salt, maxnumber,
    signature }`; `POST /api/v1/public/site/oab-preview` com `{ oab, uf, altcha }` (o `altcha` é o base64 do JSON
    `{ algorithm, challenge, number, salt, signature }`, com `sha256(salt + number) === challenge`) responde 200
    `{ status: 'done', publications, matters, since, cached }` ou 202 `{ status: 'queued', id }`, e
    `GET /api/v1/public/site/oab-preview/{id}` dá o andamento. Desligada, 503 `TOOL_DISABLED`; no limite, 429.
  - O servidor do site repassa o visitante em `X-Visitor-Ip` (só IP válido; senão, vale o da conexão) e
    `X-Visitor-Agent` (até 500 caracteres): o filtro de robôs usa o navegador e os limites por IP usam o IP do
    visitante (`SiteVisitor`). Sem `X-Visitor-Ip`, os limites por IP da busca pela OAB contam todos os visitantes juntos,
    pelo IP do servidor do site.
  - Sem `SITE_API_KEY` no `.env`, essas rotas respondem 503 `SITE_NOT_CONFIGURED`; chave ausente ou errada, 401
    `SITE_KEY_INVALID`, no envelope `{ error: { code, message, requestId } }` de sempre.

As rotas abertas que o site antigo chamava do navegador (`POST /api/v1/public/hits` e `/api/v1/public/oab-preview*`)
saíram; só as com chave valem.

Entradas do site no app, que não mudam sem combinar com o site: `/signup?plan=<código>&cycle=<ciclo>`,
`/signup?oab=…&uf=…` (a busca pela OAB continua no cadastro), a origem da chegada na URL (`utm_*`, os identificadores
de clique e os códigos `parceiro`, `indicacao` e `cupom`, de `@orvya/shared` › origin, lida por `captureOrigin`) e `/sair?volta=<endereço do site>` (encerra a sessão e volta só
para o domínio do site ou um caminho local).

## O que o site descreve do app

As páginas de recurso e os artigos da central descrevem as telas do app. Ao mudar rótulos, botões ou regras de um
módulo, revise os textos do site daquele módulo. A análise com IA saiu do app em 01/12/2026 ([descontinuados](descontinuados.md))
e, no mesmo dia, do site publicado: a página `/recursos/analise-com-ia`, a categoria `/ajuda/analise-com-ia` (7 artigos),
o artigo `/ajuda/documentos/revisar-uma-sugestao-de-analise-com-ia` e o post `/blog/como-revisar-uma-minuta-juridica-feita-com-ia`
saíram e redirecionam (301) para `/recursos/`, `/ajuda/`, `/ajuda/documentos/` e `/blog/`; a primeira dobra da home
deixou de falar em IA e passou a mostrar o vídeo de processos; saíram o destaque do mega-menu, os cartões e links, as
perguntas sobre IA (também do JSON-LD), a linha da tabela de planos (também no script `Pricing`, publicado com nome
novo), a escolha "Publicações com IA" do tour, o sitemap, o feed e o índice da busca da central. Também saíram o chat
(widget de atendimento) de todas as páginas e a faixa "Orvya para iPhone / Abrir app" acima do cabeçalho. O IndexNow
foi avisado (chave nova em `/<chave>.txt`). Essas mudanças foram feitas no build publicado na Hostinger, que não tem o
fonte: ao gerar um build novo a partir do código do site, repita-as lá. Os textos legais também saíram do chat e da IA no mesmo dia, a pedido
do dono: na Privacidade, o telefone informado no chat, o parágrafo do processamento por IA e o vínculo "pelo acesso
no aplicativo" (o chat do app saiu); no aviso de cookies de todas as páginas, a sessão do chat (agora "Guardam suas
preferências de privacidade e o funcionamento básico do site.").

As funções dos cartões e da tabela de Planos do site são uma cópia de
`frontend/packages/shared/src/planFunctions.ts` (a lista de Super Admin › Planos › Funções); a marcação de cada plano
vem ao vivo de `plans[].features`. Ao tirar ou incluir uma função aqui, atualize a cópia do site com
`node scripts/site/funcoes-do-app.mjs <este arquivo>` (a partir de `frontend/` no código do site) e publique um novo
build. Em 26/11/2026 saiu o CRM (Kanban) e entrou a Análise com IA; em 01/12/2026 a Análise com IA saiu de novo (no build
publicado, a linha saiu da tabela e do script `Pricing`; o código do site ainda tem a cópia antiga).

## Links do app para o site

- Frontend: `frontend/apps/web/src/lib/siteLinks.ts`, com `SITE_ORIGIN` lido de `VITE_SITE_ORIGIN` no build da imagem
  web (padrão `https://orvya.net`) e `siteUrl(caminho)`. Central de ajuda, Termos, Política de Privacidade e "Abrir no
  site" dos planos são links absolutos. Um endereço fora das áreas do app (link antigo, como `app.orvya.net/termos`)
  cai na SPA, que leva ao mesmo caminho no site; se o site estiver no próprio host (desenvolvimento), mostra a página
  não encontrada.
- Backend: `backend/config/brand.php`, com o domínio em `SITE_URL` (padrão `https://orvya.net`): `links.help_center`,
  `links.terms` e `links.privacy`, usados no rodapé dos e-mails, no link da central de ajuda do `GlobalSeeder` e nos
  modelos recomendados do WhatsApp (`{site}` nos botões, como `{app}` para o app).
