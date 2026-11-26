# Site e central de ajuda (fora deste repositório)

O site público (orvya.net, com `www`) e a central de ajuda (docs.orvya.net) rodam numa hospedagem própria, a
Hostinger, com código fora deste repositório. O DNS desses domínios aponta para lá. Este repositório é só o app, em
app.orvya.net: a raiz abre `/app`, e nada nele é indexável (`X-Robots-Tag: noindex, nofollow` e `robots.txt`
fechado no nginx do contêiner).

## O que o site usa do app

O site chama a API do app servidor a servidor, pelo módulo `PublicSite` (`backend/app/Modules/PublicSite`):

- `GET /api/v1/public/site` (aberta, `Cache-Control: public, max-age=60`, sem cookie): `{ version: 1, generatedAt,
  brand: { name, company, companyId, address: { street, city, region, postalCode }, supportEmail, contactEmail,
  instagram, instagramHandle, youtube }, links: { site, app, helpCenter, terms, privacy }, plans, tools: { oabPreview },
  chat: { enabled, hours, assistant } }`. `plans` é o mesmo array de `GET /api/v1/plans`; `tools.oabPreview` diz se a
  busca pela OAB está ligada (Super Admin › Configurações); `chat.enabled` diz se o chat do site está ligado,
  `chat.hours` é o horário da equipe em texto (Super Admin › Atendimento › Ajustes do atendimento) e `chat.assistant`
  diz se a IA responde o chat agora (a chave das respostas com IA no site e o assistente ligado, pronto e dentro do
  teto do dia). Se a equipe está no horário agora vem de `GET /api/v1/public/site/chat/status`, fora do cache. Desde 23/11/2026 os planos não trazem mais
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
  - Chat do site (canal SITE do Atendimento, respondido pela equipe em Super Admin › Atendimento e, com as respostas
    com IA no site ligadas, primeiro pelo assistente virtual; contrato completo em
    [atendimento](atendimento-whatsapp.md#canal-do-site)), sempre com `Cache-Control: no-store` e sem cookie, inclusive
    nos erros:
    - `GET /api/v1/public/site/chat/status` → sempre 200 `{ enabled, online, hours, assistant }` (`assistant`: a IA
      responde agora; a chave vem desligada e só é ligada com a Política de Privacidade cobrindo a IA no chat do site).
    - `GET /api/v1/public/site/chat/challenge` → o mesmo desafio da busca pela OAB.
    - `POST /api/v1/public/site/chat` com `{ name?, email, account?, phone?, message, page?, website?, altcha }` (`account`: `client`, `trial` ou `none`; `phone`: brasileiro com DDD ou de outro país com "+"; os dois vêm das etapas da conversa guiada e são opcionais) → 201
      `{ token, status: 'open', online, messages }`. O `token` (43 caracteres, base64url) só sai nesta resposta e vai
      nas chamadas seguintes em `X-Chat-Token`; `page` é só o caminho da página; `website` é o campo isca.
    - `GET /api/v1/public/site/chat/messages?after=<seq>` → 200 `{ status: 'open' | 'closed', online, typing,
      messages }` (só as com `seq` maior que `after`, até 100, em ordem).
    - `POST /api/v1/public/site/chat/messages` com `{ text, website? }` → 201 `{ message }`.
    - `Message` = `{ id, seq, author: 'VISITOR' | 'TEAM' | 'ASSISTANT' | 'SYSTEM', text, at }` (`at` em ISO 8601, UTC):
      `TEAM` é a equipe (sem o nome de quem respondeu), `ASSISTANT` o assistente virtual e `SYSTEM` as respostas
      automáticas.
    - Desligado: 503 `CHAT_DISABLED` em tudo, menos na situação; token desconhecido: 404 `CHAT_NOT_FOUND`; isca
      preenchida: 400 `MESSAGE_REJECTED`; mais de 3 links: 400 `TOO_MANY_LINKS`; prova de trabalho recusada: 403
      `CHALLENGE_FAILED`; limites (3 conversas por hora e 10 por dia por IP, 20 mensagens a cada 10 min por conversa
      e 60 por hora por IP, 40 consultas por minuto por token): 429 `RATE_LIMITED`.
  - O servidor do site repassa o visitante em `X-Visitor-Ip` (só IP válido; senão, vale o da conexão) e
    `X-Visitor-Agent` (até 500 caracteres): o filtro de robôs usa o navegador e os limites por IP usam o IP do
    visitante (`SiteVisitor`). Sem `X-Visitor-Ip`, os limites por IP do chat e da busca pela OAB contam todos os
    visitantes juntos, pelo IP do servidor do site. O chat não guarda o IP nem o navegador.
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
módulo, revise os textos do site daquele módulo. A [análise com IA](analise-ia.md#no-site-e-na-central-de-ajuda) tem
página própria (`/recursos/analise-com-ia`), seção na página inicial e categoria na central (`/ajuda/analise-com-ia`)
desde 26/11/2026.

As funções dos cartões e da tabela de Planos do site são uma cópia de
`frontend/packages/shared/src/planFunctions.ts` (a lista de Super Admin › Planos › Funções); a marcação de cada plano
vem ao vivo de `plans[].features`. Ao tirar ou incluir uma função aqui, atualize a cópia do site com
`node scripts/site/funcoes-do-app.mjs <este arquivo>` (a partir de `frontend/` no código do site) e publique um novo
build. Em 26/11/2026 saiu o CRM (Kanban) e entrou a Análise com IA.

## Links do app para o site

- Frontend: `frontend/apps/web/src/lib/siteLinks.ts`, com `SITE_ORIGIN` lido de `VITE_SITE_ORIGIN` no build da imagem
  web (padrão `https://orvya.net`) e `siteUrl(caminho)`. Central de ajuda, Termos, Política de Privacidade e "Abrir no
  site" dos planos são links absolutos. Um endereço fora das áreas do app (link antigo, como `app.orvya.net/termos`)
  cai na SPA, que leva ao mesmo caminho no site; se o site estiver no próprio host (desenvolvimento), mostra a página
  não encontrada.
- Backend: `backend/config/brand.php`, com o domínio em `SITE_URL` (padrão `https://orvya.net`): `links.help_center`,
  `links.terms` e `links.privacy`, usados no rodapé dos e-mails, no link da central de ajuda do `GlobalSeeder` e nos
  modelos recomendados do WhatsApp (`{site}` nos botões, como `{app}` para o app).
