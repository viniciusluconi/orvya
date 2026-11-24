# Campanha do Google Ads: conversões pelo servidor, planos do site e fim da Black November (23/11/2026)

Pedido: preparar o site (orvya.net) e o app para a campanha Performance Max da conta 404-317-3603, iniciada em
23/11/2026 com destino na página inicial. Detalhe técnico das conversões:
[conversões de anúncios](../modulos/conversoes-de-anuncios.md).

## Situação ao final

- **Site (Hostinger): publicado em 23/11/2026, por volta das 23h de Brasília.**
  - Backup privado em `~/orvya-site-backups/conversoes-20261123-225828`, com o código anterior em `codigo.tar.gz` e as
    páginas anteriores em `pages-anterior`.
  - Reversão: `ssh orvya-site 'bash ~/orvya-site-backups/conversoes-20261123-225828/reverter.sh 20261123-225828'`, o
    roteiro guardado junto do backup.
- **App (este repositório): pronto, sem commit e sem publicação.** A produção (imagens 1.6.9) ainda não tem o envio pela
  Data Manager API nem a tela nova. Publicar precisa de commit, de uma entrada nova no `CHANGELOG.md` e da troca de
  versão (a migration `2026_11_23_120000_marketing_conversions_google_api` roda na subida).

## Tarefa 1: conversões do Google Ads pelo servidor

**O que já existia.** O caminho do clique ao evento estava pronto:
- captura no site e no app (`origin.ts`, `captureOrigin`), gravação em `TenantAttribution` (com `gclid`, `gbraid` e
  `wbraid`) e os seis eventos em `MarketingEvents`;
- fila `MarketingConversion` sem duplicidade e as exclusões da seção 4.9;
- Meta pela Conversions API e Google e Microsoft só por arquivo CSV com usuário e senha.

Faltavam:
- o envio por API;
- o `order_id`;
- o e-mail e o celular em hash para o Google;
- o `validateOnly`;
- a janela contada do clique;
- os nomes pedidos ("Início do teste" e "Importação de processos").

Nada estava configurado em produção (fila vazia; 4 cadastros com origem e nenhum com clique do Google).

**Mudança de rota: Data Manager API no lugar da `UploadClickConversions`.** Desde 15/06/2026 o Google exige a Data
Manager API para integrações novas de conversões offline e de conversões otimizadas para leads. A
`UploadClickConversions` responde `CUSTOMER_NOT_ALLOWLISTED_FOR_THIS_FEATURE` para quem não enviava antes, que é o
caso do Orvya. Os requisitos do pedido continuam valendo nela:
- `gclid`, ou `wbraid`/`gbraid` sozinhos;
- data e hora com `-03:00`;
- valor em BRL;
- `transactionId` único (o `order_id`);
- e-mail e celular padronizados e em SHA-256;
- `validateOnly`, novas tentativas com espera crescente e o registro de cada envio;
- janela de 90 dias do clique e as exclusões;
- espera de 6 horas depois do clique, que o Google exige.

A API não tem `partial_failure`: um evento por requisição isola as falhas, e o resultado de cada um é consultado pelo
`requestId`.

**Arquivos do app**

- **Novos:**
  - `backend/app/Modules/Marketing/GoogleAdsClient.php`: token pela conta de serviço (JWT RS256) ou pelo OAuth,
    `events:ingest` e `requestStatus:retrieve`;
  - `GoogleAdsConversions.php`: montagem, padronização, espera, novas tentativas, consulta, teste e reenvio;
  - `GoogleAdsException.php`;
  - `ConversionsCommand.php` (`php artisan orvya:conversoes`);
  - `backend/database/migrations/2026_11_23_120000_marketing_conversions_google_api.php`: `clickAt`, `nextAttemptAt`,
    `requestId`, `confirmedAt` e a situação `EXCLUDED`.
- **Alterados:**
  - `ConversionSettings.php`: modo API ou arquivo, conta 4043173603, credencial cifrada, ID da ação por evento (sem
    deploy, no Super Admin) e os nomes exatos;
  - `ConversionsService.php`: ordem do clique do Google, momento do clique, arquivo com `Order ID`, amostra, janela pelo
    clique e resumo da fila;
  - `ConversionsFileController.php`, `AcquisitionAdminController.php` (teste, reenvio, filtros), `Schemas.php`,
    `routes.php` e `MarketingModule.php` (cron `marketing.conversions.google` a cada 10 min e o comando);
  - `Superadmin/IntegrationsOverviewService.php`;
  - `schema.prisma` (backend e engine) e `Models/MarketingConversion.php` (gerado).
- **Tela:** `frontend/apps/web/src/modules/superadmin/pages/integrations/AdsConversionsPanel.tsx`, com modo, credencial,
  as seis ações, `validateOnly` e a fila com filtros, tentativas e respostas.
- **Testes:**
  - `backend/tests/Feature/GoogleAdsConversionsTest.php` (12 casos) e `FimDaPromocaoTest.php`;
  - `AdsConversionsPanel.test.tsx` e `lib/origin.test.ts`.
- **Documentação:** `docs/modulos/conversoes-de-anuncios.md` (novo), `docs/README.md` e
  `docs/modulos/site-externo.md`.

## Tarefa 2: "NaN GB de armazenamento"

- **Causa:** o site fazia `Number(plan.storageBytes)`. O app deixou de mandar o campo em 23/11/2026, porque o
  armazenamento passou a ser ilimitado em todos os planos (decisão registrada em `docs/modulos/planos.md`; o app mostra
  "Armazenamento ilimitado").
- **Correção, da mesma fonte que o app usa:**
  - sem cota no catálogo, os cartões dizem "Armazenamento ilimitado" e a tabela, "Ilimitado";
  - com cota, só um número finito e positivo vira GB;
  - qualquer outro valor esconde a linha;
  - as linhas de usuários, processos, nomes e adicionais ganharam a mesma proteção.
- **Proteção no build:** ele falha se alguma página sair com "NaN" ou "Infinity". Os testes cobrem `/`, `/planos` e
  todas as páginas, antes e depois do fim da promoção.
- **Conferência:** o JSON-LD e a tabela batem com os cartões (teste).
- **Arquivos do site:** `frontend/src/site/format.ts`, `pricing.ts`, `islands/Pricing.tsx`, `entry-server.tsx`,
  `scripts/site/plugin.mjs` e `src/site/data/plans.json` (instantâneo atualizado pela API).

## Tarefa 3: fim da Black November (30/11/2026, 23h59 de Brasília)

**Antes**, só as ilhas trocavam no navegador; o HTML, a faixa, os selos, os prazos e o JSON-LD ficavam com a promoção
até um novo build.

**Agora:**
- O build também gera as páginas do instante do fim em `resources/pages-programadas/20261201T030000Z/`, só as 6 que
  mudam: `/`, `/planos` e as 4 de `/solucoes`.
- O `PageController` passa a servi-las a partir de 01/12/2026 00:00 de Brasília, com `Last-Modified` no instante da
  troca (ninguém recebe 304 com a página velha).
- O HTML já sai `no-cache` e a CDN não o guarda (`DYNAMIC`), então a troca vale na hora.
- Metas e perguntas frequentes não citam a promoção e não mudam.
- Simulado no próprio servidor: às 02:59:59 UTC sai a promoção; às 03:00:00 UTC, os preços de tabela
  (119.00/1428.00…), sem "Promoção válida" e sem economia.
- **Checkout do app:** o fim é exclusivo, em milissegundos. A prévia volta sozinha ao preço de tabela, e a prévia feita
  antes do prazo é recusada (409 `PREVIEW_CHANGED`) em vez de cobrar o preço vencido (`FimDaPromocaoTest`).
- **Arquivos do site:** `app/Http/Controllers/PageController.php`, `config/site.php`,
  `frontend/scripts/site/schedule.mjs` e `frontend/build.mjs`.
- **De passagem:** em `routes/site.php`, sem o cache de rotas, a rota de 404 (`any`) sobrescrevia a das páginas
  (`get`), e todo o site daria 404 depois de um `optimize:clear`. Agora a de 404 só vale para os outros métodos, sem
  mudar o comportamento com o cache.

## Tarefa 4: página inicial como destino do tráfego pago

- **Botões:** os 8 "Comece grátis" do início e os 7 de Planos são links `data-app` para o cadastro. Ganham a origem
  (`gclid`, `wbraid`/`gbraid`, UTMs, `lp`, `src`, `ts`), que segue do início a Planos e de lá ao app (teste e Chromium
  real).
- **Lighthouse mobile** (local; a CDN da Hostinger devolve 403 ao Chrome sem interface a partir deste servidor):
  - **Antes:** desempenho 73, LCP 4,9 s, CLS 0,001, sem erros no console. A foto principal já tinha pré-carregamento
    e `fetchpriority="high"`.
  - **Correções:**
    - versão de 720 px da foto para celulares (`advocacia-720.webp`, 35 kB no lugar dos 50 kB da de 960);
    - cache de 1 dia para imagens no `.htaccess`, porque elas saíam `no-cache` e a foto do LCP dava MISS na CDN em
      toda visita;
    - `article` → `section` no painel do tour (papel `tabpanel` não permitido em `article`).
  - **Depois:** desempenho 83, LCP 3,5 s, acessibilidade 100.

## Como foi testado

Nada foi testado em produção, e não ficou dado de teste nas métricas: o site local roda com `SITE_MEASURE=false`, e o
robô do Lighthouse é descartado pelo filtro.

**App**, no contêiner `review-checks`, sobre um tar do checkout:
- `backend-style` (Pint) e `backend-static` (PHPStan) ok;
- backend, testes das áreas afetadas: 158 aprovados;
- `frontend-types`, `frontend-lint` e `frontend-tests` ok (906 testes do web, 326 do shared);
- suíte completa do backend: 1.525 testes aprovados (18.511 asserções);
- rodada final sobre o código entregue: conversões, fim da promoção, cadastro, planos, assinatura e cupons, todos
  aprovados;
- `services-tests` e `e2e-types` ok.

**Site:**
- `pnpm test`: 75 testes, dos quais 19 são novos;
- PHPUnit: 7 testes, todos novos;
- `node build.mjs` com o catálogo do app: 194 páginas, zero "NaN";
- ponta a ponta no Chromium com o site local:
  - home com `?gclid=TESTE_ORVYA_123&utm_source=google&utm_medium=cpc`, depois Planos, depois "Comece grátis": o
    cadastro recebe os parâmetros;
  - o mesmo com `wbraid` e `gbraid` (iPhone).

**Cadastro de ponta a ponta no app** (teste do backend, banco de testes):
- cadastro com a mesma origem;
- a origem fica gravada em `TenantAttribution`;
- o evento Cadastro sai 6 h depois do clique para a ação `111111111`, com
  `adIdentifiers.gclid = TESTE_ORVYA_123`, data com `-03:00`, `transactionId` = ID da linha, e-mail e celular em
  SHA-256;
- não se repete na rodada seguinte.

## O que fazer no Google e onde colar

Passo a passo em [conversões de anúncios](../modulos/conversoes-de-anuncios.md#o-que-configurar-no-google-dono-da-conta).
Resumo:
1. **Google Ads:** criar as 6 ações "Importar › Conversões de cliques":
   - nomes exatos: Orvya - Cadastro, Orvya - Início do teste, Orvya - Importação de processos, Orvya - Primeira
     publicação tratada, Orvya - Primeiro pagamento e Orvya - Renovação;
   - contagem "Todas" e janela de 90 dias;
   - aceitar os termos de dados do cliente e ligar as conversões otimizadas.
2. **Google Cloud:** ativar a Data Manager API, criar uma conta de serviço, baixar a chave JSON e adicionar o e-mail
   dela como usuário da conta 404-317-3603.
3. **Super Admin** › Integrações › Conversões de anúncios, depois da publicação do app:
   - modo Data Manager API e ID de cliente 4043173603 (já sugerido);
   - colar a chave JSON;
   - colar o ID de cada ação (`customers/4043173603/conversionActions/<ID>` ou só os números) nos campos de cada
     evento;
   - "Publicada em" 2026-11-18;
   - ligar, salvar e "Testar no Google (validateOnly)".

## Pendências e perguntas

- **Publicar o app** (commit, CHANGELOG e versão): é decisão do dono. Sem isso, as conversões continuam sem sair.
- **Política de Privacidade:** o envio novo não diverge da seção 4.9. Há um ponto anterior: a Meta recebe também o
  `external_id` (SHA-256 do ID do escritório), que a 4.9 não cita. Manter e citar, ou tirar?
- **Consentimento `adUserData`:** fica sem envio (opcional fora do EEE). Se o Google acusar `UNKNOWN_CONSENT`, a decisão
  é do responsável pelo tratamento.
- **Central de ajuda:** ainda descreve cota de armazenamento por plano (`documentos/espaco-de-armazenamento`,
  `planos-e-pagamentos/limites-do-plano`, `planos-disponiveis` e `teste-gratis`). Os textos são do dono.
- **`robots.txt`:** o Lighthouse marca a diretiva `Content-Signal` como desconhecida (SEO 92). Mantê-la é decisão do
  dono.
- **Telas do site:** as capturas de tela do tour (1440 px) chegam inteiras ao celular (~300 kB). Versões menores pedem
  gerar variantes de todas as telas (fora do "simples").
- **Lighthouse em produção:** rodar no PageSpeed Insights (pagespeed.web.dev) a partir do navegador, porque a CDN
  bloqueia o Chrome sem interface deste servidor.
- **Importação por arquivo do Google:** é a "legada". Os nomes das colunas GBRAID e WBRAID não estão na documentação
  atual; o `Order ID` está. A API é o caminho recomendado.
