# Site e central de ajuda

O site público (orvya.net) é um WordPress, e a central de ajuda (ajuda.orvya.net) fica no sistema de atendimento. Os dois rodam fora do app. Neste repositório ficam o tema do site e os geradores do conteúdo, em [site](../../site/README.md). O app (app.orvya.net) não é indexável: `X-Robots-Tag: noindex` e `robots.txt` fechado no nginx.

## O que o site usa do app

O site chama a API servidor a servidor, pelo módulo `PublicSite`:

- `GET /api/v1/public/site`, aberta e com cache de 60 s: marca, endereços, catálogo de planos (o mesmo de `GET /api/v1/plans`) e se a busca pela OAB está ligada.
- Com a chave de `SITE_API_KEY` no cabeçalho `X-Site-Key`:
  - `POST /api/v1/public/site/hits`: uma visita ou um clique, para o relatório de Aquisição. Responde 204.
  - `GET /api/v1/public/site/oab-preview/challenge`, `POST /api/v1/public/site/oab-preview` e `GET /api/v1/public/site/oab-preview/{id}`: a busca pública pela OAB, com prova de trabalho. Responde 200 com o resultado ou 202 com o `id` para acompanhar.

O servidor do site repassa o visitante em `X-Visitor-Ip` e `X-Visitor-Agent`, aceitos só depois da chave conferida. Sem eles, os limites por IP contam todos os visitantes juntos. Sem `SITE_API_KEY` no `.env`, as rotas com chave respondem 503 `SITE_NOT_CONFIGURED`; com a chave errada, 401 `SITE_KEY_INVALID`.

## Entradas do site no app

Não mudam sem combinar com o site:

- `/signup?plan=<código>&cycle=<ciclo>` e `/signup?oab=<número>&uf=<UF>`;
- a origem da chegada na URL (`utm_*`, identificadores de clique e os códigos `parceiro`, `indicacao` e `cupom`), lida por `captureOrigin`; a lista está em `frontend/packages/shared/src/origin.ts`;
- `/sair?volta=<endereço do site>`, que encerra a sessão e só volta para o domínio do site ou um caminho local.

## Links do app para o site

- Interface: `frontend/apps/web/src/lib/siteLinks.ts`, com o domínio de `VITE_SITE_ORIGIN` no build.
- Backend: `backend/config/brand.php`, com o domínio de `SITE_URL`. O rodapé dos e-mails usa a central de ajuda, os Termos e a Política de Privacidade.

As páginas de recursos e os artigos da ajuda descrevem as telas do app: mudou rótulo, menu ou regra, revise os textos daquele assunto.
