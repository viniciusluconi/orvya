# Alinhamento para a divulgação — relatório (18/11/2026)

Trabalho do "Prompt de alinhamento — Orvya" de 18/11/2026. Foi feito no branch `alinhamento-2026-11`, no worktree `/root/orvya-php-alinhamento`, a partir do `f3af158` (versão 1.2.13).

Nada foi publicado, enviado ao GitHub nem executado na produção ou no demo, e não há pull request. A pasta da produção (`/root/orvya-php`) não foi tocada: o painel commita e publica tudo o que está nela, e havia lá trabalho de outra sessão sem commit.

## Publicação (18/11/2026)

A pedido do dono, o alinhamento foi para o `main`, foi enviado ao GitHub e foi publicado como **versão 1.4.0**.

- **Main.** O trabalho do botão Copiar, que estava sem commit na pasta, virou o commit `6e25f6f`, depois de passar nos gates do frontend. O merge do alinhamento é o `40c512a`. Os 9 gates passaram no `main` juntado, e o push foi `f3af158..40c512a`.
- **Textos legais.** A Política de Privacidade e os Termos de Uso de 2026-11-18 foram publicados (`fc14f30`) por decisão do dono, sem esperar a revisão do advogado. A pasta de rascunhos saiu. Conversões e busca pública pela OAB continuam desligadas.
- **Backup.** `/var/backups/orvya-php/php-20261118T112442Z`, com os checksums conferidos.
- **`.env` da produção.**
  - `OPERATIONS_REQUIRE_IP_ALLOWLIST=false`, até o dono cadastrar os IPs.
  - `SITE_PLANS_URL=https://app.orvya.net/api/v1/plans`.
  - O perfil `review` continua.
- **Troca de versão.** Foi feita pelo agente do servidor, com o registro em `AppRelease`. Resultado: sucesso, com `APP_VERSION=1.4.0` e `GIT_SHA=40c512a`.
  - As 5 migrations foram aplicadas, e as tabelas do Ops estão em `arquivo_descontinuado`.
  - `readyz` responde 200 no endereço local e no público, sem erros nos logs.
- **Proxy do servidor.** Ganhou o `X-Forwarded-Host`; a cópia dos arquivos anteriores está em `/var/backups/orvya-php-nginx-20261118`.
  - `app.orvya.net/planos` responde 301 para `orvya.net/planos`, e o app sai com `noindex`.
  - `orvya.net/nao-existe` responde 404, e o sitemap tem 183 endereços.

## Resumo

- 33 commits por tema, na ordem da seção 8, com os gates verdes ao fim de cada etapa.
- Tudo o que é novo e externo nasce desligado: a saída de conversões para Google Ads, Meta e Microsoft Ads e a busca pública pela OAB. Ligar conversões exige, no Super Admin, a data de publicação da Política nova. A contagem de visitas é interna, não sai do servidor e não identifica ninguém, por isso fica ligada.
- A Política de Privacidade e os Termos novos estão só em rascunho, em `frontend/apps/web/src/pages/public/legal/rascunhos/`, para o dono e o advogado. O site continua com as versões publicadas.
- Há cinco migrations novas, `2026_11_22_100000` a `140000`. A última arquiva as 9 tabelas do Ops: **faça e confira o backup do banco antes de publicar.**
- **Antes de publicar, cadastre os IPs em Super Admin › Configurações ("Endereços IP autorizados a abrir este painel").** Em produção, a área Operação e o Horizon recusam o acesso enquanto a lista estiver vazia (`OPERATIONS_REQUIRE_IP_ALLOWLIST`). Com a lista preenchida, o painel inteiro só abre desses IPs.

## O que foi feito, item por item

### 1. Preparar

- O trabalho foi feito num worktree próprio, porque a pasta da produção tinha trabalho de outra sessão sem commit (o botão Copiar) e o painel publica tudo o que está nela.
- Os 9 portões rodaram num contêiner descartável do `review-checks` (rede interna, sem internet), a partir de uma cópia do worktree. Na base `f3af158`, todos passaram, inclusive os do backend, que a análise de 18/11 não pôde rodar: 1.445 testes e 17.291 asserções. Os números estão no fim do relatório.

### 2. Segurança e produção (7.1 a 7.7): `6169417`

- **7.1. Seed de demonstração.** Só roda com `DEMO_SEED=true` e fora de `APP_ENV=production`. A senha vem de `DEMO_PASSWORD` ou é gerada e aparece uma vez no log. O Super Admin de demonstração só é criado quando o `APP_URL` é local (localhost, 127.0.0.1, ::1 ou `*.localhost`). O `scripts/orvya.sh` e o `.ps1` geram o `DEMO_PASSWORD` ao criar o `.env`. A senha pública saiu do README, e os testes e2e leem a senha do ambiente.
- **7.2. Tokens do demo.** O `review/fluxos/tokens.env` saiu do repositório. O dono invalida os dois tokens no demo.
- **7.3. Revisões e Git.** As rotas de Revisões por IA e do GitHub só são registradas com `REVIEWS_ENABLED`: ligado por padrão fora de produção e desligado em produção. Sem a flag, o item some do menu e do `/auth/me`, e o GitHub some das Integrações. Em produção, a área Operação e o Horizon exigem a lista de IPs do Super Admin (`OPERATIONS_REQUIRE_IP_ALLOWLIST`). Sem IP cadastrado, a resposta é 403 `OPERATIONS_IP_ALLOWLIST_REQUIRED`. Entre o segundo fator e a lista de IPs, o documento deixa escolher; foi feita a lista. A parte "depois" do 7.3 está em Pendências.
- **7.4. HMR.** O `docker-compose.production-hmr.yml` e o trecho do README saíram: a produção usa só a imagem compilada. O `default.hmr.conf` do nginx fica, porque o `docker-compose.dev.yml` o usa.
- **7.5. Variáveis.** O `x-php-env` passou a repassar as variáveis que o código lê e o Compose não repassava: `DEV_DATA_PROFILE`, `DEV_SEED_VERSION`, `ODSIGN_*`, `COMMERCIAL_TIMEZONE`, `AUDIT_LOG_PURGE_ENABLED`, `REVIEWS_ENABLED`, `OPERATIONS_REQUIRE_IP_ALLOWLIST`, `DEMO_SEED` e `DEMO_PASSWORD`. O `reviewer` ganhou `REVIEW_COOLDOWN_MINUTES`, `REVIEW_STALE_MINUTES` e `CLAUDE_CODE_BIN`. O `.env.example` ganhou o `COMPOSE_FILE` comentado e as variáveis que o README manda usar (`SMTP_*`, `TRUSTED_PROXIES`, `RATE_LIMIT_EXEMPT_IPS` e `INSTALL_TOKEN`). A versão padrão passou de 1.0.2 para 1.2.13.
- **7.6. Imagens.** O `.dockerignore` exclui `**/.env` e `review`.
- **7.7. Domínio.** O domínio orvya.net passou a valer no proxy (`infra/nginx/host-orvya.conf`), no README e nos links de suporte do seed (`https://orvya.net/ajuda`).
- **Testes.** `SegurancaPainelTest` cobre a lista de IPs, as rotas de Revisões e Git, o `/auth/me` e o seed.

### 3. Prazos (seção 6, itens 1 e 2): `e9b3fa8`

- **Regra.** A publicação é o primeiro dia útil depois da disponibilização, e a contagem começa no primeiro dia útil depois da publicação (CPC, art. 224, §§ 2º e 3º; Lei 11.419/2006, art. 4º, §§ 3º e 4º). A suspensão de 20/12 a 20/01 (art. 220) entra na contagem: quando o início cai na suspensão, a contagem começa no primeiro dia útil depois de 20/01. A regra está em `Dates::deadline` (PHP) e em `deadline` (`@orvya/shared`).
- **Motivo da sugestão.** O texto diz como o prazo foi contado: "disponibilizada em…, publicada em…, contagem a partir de… (CPC, art. 224), com os feriados nacionais e os do escritório e a suspensão de 20/12 a 20/01 (CPC, art. 220)". Publicação que não vem do DJEN conta da data de publicação informada.
- **Configuração.** A suspensão é configurável por escritório (`Tenant.deadlineRecessSuspension`, ligada por padrão), em Administração › Dados do escritório. A Administração ganhou a aba Feriados, com os nacionais e os do escritório.
- **Testes.** `DatesTest` cobre os dois casos de aceite e os do TypeScript: virada de ano, n negativo, Carnaval e Corpus Christi. O `PublicationsTest`, que travava o resultado errado, foi corrigido. `shared.test.ts` cobre o lado TypeScript.
- **Ajuda.** Novo artigo `publicacoes/prazo-a-partir-da-publicacao.md`; `configuracoes/dados-do-escritorio.md` foi atualizado.

### 4. Textos e documentos legais (3.1 a 3.4 e rascunhos): `3a29e39`, `0406c43`

- **3.2.** As três frases de "mesma empresa" saíram da FAQ, do Sobre e da página de recursos. Razão social e CNPJ ficam no rodapé, no Sobre, nos documentos legais e nos e-mails.
- **3.4.** A página de recursos e o artigo do menu e da busca descrevem o fluxo atual ("Assinaturas eletrônicas", logo abaixo da Área de trabalho).
- **3.1 e 3.3.** Estão nos rascunhos da Política e dos Termos novos (versão 2026-12-01, em `pages/public/legal/rascunhos/`). Os rascunhos trazem:
  - contato@orvya.net, sem telefone;
  - a integração com o ODSign: os dados que vão, o papel de cada parte na LGPD e a revogação;
  - a medição e o envio de conversões, com e-mail e celular em SHA-256;
  - base legal, transferência internacional e oposição;
  - o inventário completo de cookies e do armazenamento no navegador;
  - a busca pública e o WhatsApp de marketing só com aceite.
- **LEIA-ME.** O `LEIA-ME.md` explica cada mudança para o advogado e lista o que conferir antes de publicar.
- **Formato.** O site gera /termos e /privacidade no build com o leitor de Markdown da central de ajuda, que mostra as listas simples dos rascunhos. A página legal antiga do app saiu (`e8e3ed9`). O site continua com as versões publicadas: Política 2026-11-13 e Termos 2026-11-10.

### 5. Fonte da verdade (7.8 a 7.11): `5ad09bb`

- **7.8.** `CLAUDE.md` na raiz, com stack, RLS, migrations, models gerados, `Z`, portões, recursos que não voltam, domínio e segredos.
- **7.9.** Ficaram corrigidos a Black November (está no ar), a contagem de models, o ODSign por OAuth, a aquisição removida, a rota do Otto e o erro de `tsc`. O `docs/README.md` virou o mapa e o `docs/arquitetura.md` foi criado. Os documentos do porte foram para `docs/historico/portabilidade/` e ficam congelados: DOCUMENTO_MESTRE, GUIA, MATRIZ, PROMPT_REVISAO_COMPLETA, REVISAO_FUNCIONAL e `inventario/`.
- **7.10.** O README foi reescrito: sem Java, sem "reconstrução", com os portões e com o aviso de que contas de demonstração nunca existem em servidor público.
- **7.11.** Saíram do produto a pasta `review/` (420 arquivos), `scripts/tools/coverage.mjs`, `inventory.mjs` e `zod-parity/`. Eles ficam na tag local `arquivo/porte-revisao-2026-11-18`, que não foi enviada ao GitHub. O `ParidadeContratosTest` ficou congelado.

### 6. Separação técnica (resto da seção 3): `b26ee1e`

- Saíram os comentários "porte do ODSign" e "como no ODSign" em:
  - `Modules/Support/*`, `Modules/WhatsApp/*` e `IntegrationsOverviewService`;
  - telas do Super Admin, do cadastro e da senha, do site e da ajuda;
  - o e2e 40.
- A documentação deixou de descrever o Orvya como derivado do ODSign: `site.md`, `superadmin.md`, `operacao.md`, `revisoes/README.md`, `atendimento-whatsapp.md`, `acesso.md`, `identidade-visual/README.md` e `odsign.md`.
- A cor `odsign-soft`, sem uso, saiu dos tokens e do `shadcn.css`. A cor `odsign` fica, porque é a do símbolo do parceiro no botão e no cartão de conexão.
- O desvio do app da Meta compartilhado (`MetaClient`) ficou descrito sem a referência. Ele sai quando o Orvya tiver app, WABA e portfólio próprios (ação do dono).

### 7. Medição interna (seção 4, itens 1, 2, 6 e 7): `4bb60e6`, `b292711`, `50bd0d2`

- **Origem pela URL, sem cookie e sem armazenamento no navegador** (`@orvya/shared` `origin.ts` e `lib/origin.ts`). Regras de cada campo:
  - UTM com até 100 caracteres de `[A-Za-z0-9_.+-]`;
  - `gclid`, `gbraid`, `wbraid`, `fbclid` e `msclkid` com `^[A-Za-z0-9_-]{1,512}$`;
  - parceiro, indicação e cupom pela regra dos códigos de cupom;
  - `lp` sem a consulta, `src` só com o domínio, e `ts`.
  
  A origem segue nos links para o host do app.
- **Cadastro.** Pelo e-mail, a origem vai no payload do `PendingSignup`; na provisão, é gravada em `TenantAttribution`, com RLS. Pelo Google, fica guardada no Redis antes de sair para o Google (`originRef` no state, 30 minutos) e volta na criação do escritório.
- **Checkout.** A origem que chega ao checkout fica na primeira fatura (`PlatformInvoice.origin`).
- **"Como conheceu".** Voltou, opcional, na etapa 2 do cadastro e no complemento do cadastro pelo Google.
- **Funil.** Cada marco vale uma vez: cadastro, teste, processos importados, primeira publicação tratada e primeiro pagamento.
- **Visitas e cliques.** `POST /api/v1/public/hits` soma por dia, sem IP, navegador ou identificador de pessoa, sem robôs e sem as áreas do app.
- **Super Admin › Aquisição.** Mostra o funil (visitas, cadastros, testes, importações, ativações, pagantes e receita mensal):
  - por canal, fonte, meio, campanha, página de entrada, domínio de referência, tipo de clique e convênio;
  - com filtro de período e exportação CSV;
  - com o gasto mensal por canal digitado à mão e o custo por cliente.
  
  Ficam de fora o plano Interno, as cortesias, os escritórios de demonstração e os da equipe da plataforma. A origem também aparece na visão geral do escritório.
- **Oposição.** Meu perfil › Privacidade tem "Não usar meus dados na medição de anúncios" (`User.adMeasurementOptOutAt`).

### 8. Site novo (seção 5)

Feito por um agente num worktree próprio (`/root/orvya-php-site`, branch `alinhamento-site`), revisado e juntado em `1b81b7e`. Depois da junção, o worktree foi removido (eram 395 MB, quase tudo `node_modules`); o branch ficou. Commits do agente: `243557d`, `b3a0d51`, `6086979`, `af498f7`, `d65c955`, `0e62e30` e `3513e78`.

- **Páginas geradas.** O site, a central de ajuda, as ferramentas e o blog saem como HTML no build: 186 páginas mais a 404.
  - 152 são da central: 131 artigos, 19 assuntos, `/ajuda` e `/ajuda/buscar`.
  - 34 são do site.
- **Metadados.** Cada página tem título, descrição e canônica próprios, Open Graph e Twitter Card com imagem, e JSON-LD:
  - `Organization` e `WebSite` em todas;
  - `BreadcrumbList` nas internas;
  - `SoftwareApplication`, com uma `Offer` por plano e ciclo, no início e em Planos;
  - `FAQPage` onde há perguntas;
  - `Article` na central e nos posts.
- **Visual próprio.** Parte da identidade: Marinho, Azul Profundo, Céu, Bruma, Outfit e Inter. Tem grade editorial e ícones de traço do Tabler. A home abre com "Veja seus processos pela OAB". A barra utilitária, o mega menu e a moldura de navegador do molde antigo saíram.
- **Peso.** O JavaScript só entra nas ilhas: busca pela OAB, calculadora de prazos, alternador de preços e busca da ajuda.
  - A home tem 83,3 kB com gzip, contra a meta de 200 kB; o build falha acima disso.
  - Página sem ilha baixa 3,3 kB.
  - O índice da busca da ajuda (104 kB) só é baixado quando a pessoa busca.
- **Preços.** Entram no HTML no build, a partir de um instantâneo do catálogo do backend ou de `SITE_PLANS_URL`, e são atualizados no navegador por `GET /api/v1/plans`.
- **nginx do contêiner.**
  - 404 de verdade, com a `404.html`.
  - App, portal e Super Admin seguem no fallback da SPA (`app.html`).
  - As páginas do site abertas em `app.` ou `admin.` respondem 301 para orvya.net, pelo `X-Forwarded-Host` do proxy do servidor.
  - `X-Robots-Tag: noindex` fora do host do site, no demo e em `/ajuda/buscar`.
  - `sitemap.xml` com 183 endereços e `lastmod`, declarado no `robots.txt` gerado.
  - O `backend/public/robots.txt`, sem uso, saiu.
- **Central de ajuda.**
  - Fica organizada por tarefas do escritório, com anatomia própria: "Onde fica", "Se algo der errado" e avisos com nomes próprios.
  - A busca tem pesos próprios e índice gerado no build.
  - Os endereços dos artigos não mudaram.
- **Páginas novas.**
  - 5 soluções, com fluxos reais.
  - `/ferramentas/*`.
  - `/links`, com `noindex`.
  - `/blog`, com 3 posts-piloto em rascunho.
  - `/convenios/:codigo` e `/comparar/:concorrente`, com modelos prontos e nenhum publicado.
- **Medição.** A origem fica só em memória e segue nos links para o app (`data-app`). Visitas e cliques vão por `sendBeacon` para `/api/v1/public/hits`. O contrato do beacon e o da busca pela OAB foram conferidos contra o backend.
- **Depois da junção.**
  - O limite da OAB ficou em 7 dígitos, como no backend e no engine (`c104db5`).
  - A página legal antiga do app saiu, e o LEIA-ME dos rascunhos passou a dizer o que já existe (`e8e3ed9`).
  - O CLAUDE.md, o README e a arquitetura passaram a descrever o site gerado (`27c742e`).
- **Publicação.** `d65c955` e `0e62e30` vão juntos: o site sem o nginx novo quebraria a SPA. Depois de publicar, o dono acrescenta `proxy_set_header X-Forwarded-Host $host;` no proxy do servidor (passo a passo em `docs/modulos/site.md`, seção "Publicação"). Sem o cabeçalho, o contêiner novo serve o site como hoje, sem redirecionar.

### 9. Saída de conversões (seção 4, itens 4 e 5): `67fc1f6`

- **Tabela.** `MarketingConversion`, com RLS e chave única por escritório, evento, referência e destino. A linha é gravada depois do commit e entregue por job do Horizon com novas tentativas. A expiração é diária (`marketing.conversions.expire`).
- **Eventos.**
  - `cadastro`;
  - `teste_iniciado`, só com o teste ligado;
  - `processos_importados`;
  - `publicacao_tratada`, a primeira;
  - `pagamento_1`, com valor;
  - `renovacao`.
- **Google Ads e Microsoft Ads.** Importação programada por arquivo, com usuário e senha (`GET /api/v1/marketing/conversions/google-ads.csv` e `microsoft-ads.csv`). O arquivo traz os últimos 90 dias, no formato atual de cada plataforma.
- **Meta.** Conversions API com e-mail, celular e `external_id` em SHA-256, `fbc` montado do `fbclid` e do `ts`, e `event_id` igual ao id da linha.
- **Fora da saída.** O plano Interno, as cortesias, a demonstração, a equipe da plataforma, quem acessa como outra pessoa e quem se opôs. Na Meta, por padrão, também quem não veio de anúncio.
- **Desligado.** Tudo nasce desligado em Super Admin › Integrações › Conversões de anúncios. Ligar exige a data de publicação da Política nova.
- **Eventos internos** (`f449b5f`). `teste_expirado` e `cancelamento` nunca saem. Aparecem por canal no relatório de aquisição e no CSV: testes vencidos sem pagamento, pela auditoria `tenant.trial.expired`, e cancelados, pela situação atual do escritório.

### 10. Iscas e parceiros (seção 6, itens 3 a 9): `8cb3d75`, `a6a5c7b`, `4f97417`

- **Busca pública "Veja seus processos pela OAB"** (engine e backend), desligada por padrão em Super Admin › Configurações › Comunicação:
  - conta publicações e processos distintos dos últimos 12 meses, sem partes e sem complementos de tribunal;
  - roda com prioridade baixa no limitador do DJEN e tem teto diário próprio;
  - tem cache de 24 h por OAB e UF e limites por IP (10 por hora) e por OAB (5 por dia);
  - usa prova de trabalho no próprio servidor, no estilo do ALTCHA, de uso único.
  
  "Ver no Orvya" leva a `/signup?oab=…&uf=…`, preenche a janela de boas-vindas e importa logo depois do cadastro.
- **Ativação no teste.**
  - E-mail de boas-vindas no cadastro.
  - E-mail 2 dias antes do fim do teste (cron `trial.ending.notice`).
  - Passo "trate a primeira publicação" depois da importação.
  - UTM e cupom nos botões dos modelos de campanha do WhatsApp.
  - Marketing em Enviar modelo só para quem aceitou novidades e ofertas (decisão do dono de 18/11).
- **Convênios.** O cadastro tem nome, tipo (CAA, subseção ou outro), código, cupom, contato e condições, em Super Admin › Aquisição. O cupom do convênio é aplicado sozinho no checkout de quem chegou por ele. O relatório tem o funil por convênio.
- **No site:**
  - a home e `/ferramentas/processos-pela-oab` têm a consulta, que mostra "Disponível em breve" enquanto a busca estiver desligada;
  - a calculadora de prazos (`/ferramentas/calculadora-de-prazos`) roda no navegador, com a mesma regra dos prazos e os feriados nacionais, e avisa que feriados locais e suspensões do tribunal não entram;
  - `/links` é a página para a bio das redes; cada rede aponta para ela com a própria UTM (por exemplo, `?utm_source=instagram&utm_medium=bio`);
  - `/convenios/:codigo` sai de `src/site/data/convenios.ts` e leva ao cadastro com `?parceiro=…&cupom=…`.

### 11. Limpeza restante (7.13 a 7.15 e código morto)

- **7.13** (`cbc82c0`). A migration `2026_11_22_140000_archive_ops_tables`:
  - apaga os segredos dos agentes (`Server.agentSecretEnc`);
  - tira as FKs para tabelas vivas;
  - move as 9 tabelas para o esquema `arquivo_descontinuado`, onde o expurgo definitivo as apaga junto com o esquema.
  
  Também saíram os models, a relação `cliTerminals`, os dois `schema.prisma` e o REVOKE do `rls.sql`. Nenhuma tabela do Ops tem `tenantId`, então o aviso aos escritórios e a exportação do arquivo não mudam.
- **7.14** (`e7beab7`). Saíram a foto e o prompt do Otto e a rota `/v1/images/assistant-photo`. O `sharp` fica até o `brand-assets.cjs` ter dependência própria (Pendências).
- **7.15** (`e7beab7`). Saíram o cast `Binary`, o mapeamento `Bytes` do gerador e o mock `conversions: []`.
- **Código morto** (`d6a88a0`). Saíram:
  - o controller base, o `DatabaseSeeder` padrão, o `backend/.env.example` e o `config/services.php`;
  - o `date-generator.ts`;
  - a rota `docx/validate` e o `court_browser_url`;
  - os comentários velhos (descrição do engine, seção do terminal no README do engine, versão no `brand-assets.cjs`, migrations do engine nas revisões).
  
  As fixtures de cálculos foram para `tests/Fixtures`.
- **Rota `publications/capture`** (`02a67e5`). Saiu do engine. A conferência mostrou que nada a chamava: o cron usa `/v1/court/jobs/searchApi.publications`.
- **Job `asaas.webhook.register`** (`fca0938`). Estava registrado e nada o enfileirava, enquanto a instalação oferecia "Registrar webhook automaticamente". Agora a instalação enfileira o job quando a opção está marcada.
- **Cookie `sidebar_state`** (`86d577c`). Saiu do menu lateral, que já guarda a escolha no navegador. O rascunho da Política deixou de declará-lo.
- **PHPStan** (`682915b`). Subiu do nível 1 para o 2. Os 10 erros que já existiam ficaram numa baseline, e o acesso a propriedades dos models fica sem checagem até o gerador escrever os `@property`.
- **Testes que faltavam** (`207b0f2`). `SchemasPrismaTest` trava a divergência entre os dois `schema.prisma`. O engine fica sem só os 12 models que não lê (ODSign e atendimento pelo WhatsApp) e sem as relações de volta para eles. O `Tenant.logoKey`, que faltava, entrou no commit dos prazos.

## Critérios de aceite

| Critério | Situação | Como foi conferido |
| --- | --- | --- |
| Os portões passam no CI | Passam no contêiner; o CI do GitHub não rodou | Os 9 portões de `scripts/checks.sh`, no contêiner descartável do `review-checks` (tabela no fim). O CI do GitHub não rodou: nada foi enviado. |
| Os dois casos de prazo dão 12/11/2026 e 25/01/2027 | Feito | `DatesTest`, `PublicationsTest` (sugestão com 15 dias e Finados) e `shared.test.ts` |
| A origem é gravada no cadastro por e-mail e pelo Google | Feito, sem spec Playwright | `SignupTest::test_cadastro_grava_no_escritorio_a_origem_que_chegou_pela_url` e `GoogleAuthTest::test_cadastro_com_google_guarda_a_origem_no_servidor_antes_de_sair_para_o_google`, com Postgres e RLS; na interface, `origin.test.ts` e os testes do cadastro. O spec de navegador ponta a ponta ficou pendente. |
| `git grep -i odsign` lista só a integração e o histórico | Feito | Conferido arquivo por arquivo. Sobram o módulo, as telas, a configuração, a página de recurso, os artigos da integração, os testes, a cor do símbolo do parceiro, a rota de retorno do OAuth no nginx, as descrições da integração nos textos legais, o CHANGELOG, as migrations e `docs/historico/`. |
| O site gerado passa no aceite da seção 5 | Feito na imagem descartável; em produção, depois da mudança no proxy | Aceite do agente num nginx descartável com o build (`aceite-final.log` no scratchpad da sessão):<br>• `/recursos/publicacoes` traz o `h1`, o texto, o título, a descrição, a canônica e o JSON-LD;<br>• `/nao-existe`, `/recursos/nao-existe` e `/ajuda/processos/nao-existe` respondem 404;<br>• a home tem 83,3 kB de JS com gzip;<br>• o sitemap tem 183 endereços, nenhum indevido;<br>• com `X-Forwarded-Host: app.orvya.net`, `/planos`, `/recursos/…`, `/ajuda/…` e `/termos` respondem 301 para orvya.net.<br>O `frontend-build` dos portões finais gera o site de novo e trava o limite de 200 kB. |
| O relatório de aquisição mostra o funil com dados de teste | Feito | `MarketingTest::test_relatorio_de_aquisicao_com_funil_gasto_custo_por_cliente_e_csv` e `AcquisitionPage.test.tsx` |
| O CLAUDE.md existe, `review/` saiu do produto e nenhuma rota de Reviews ou Git é registrada fora do desenvolvimento | Feito | `CLAUDE.md` na raiz; `review/` só na tag `arquivo/porte-revisao-2026-11-18`; `SegurancaPainelTest::test_revisoes_e_git_nao_registram_rotas_fora_do_desenvolvimento` |

## O que ficou pendente e por quê

**Por data ou por ordem do documento**

- **7.12 Black November.** O código só sai a partir de 01/12/2026: a seção, os preços promocionais do seed, os testes e os exemplos em `TemplateSchema.php:25` e `atendimento-whatsapp.md`. A promoção está no ar até 30/11, 23h59. Ficam o `promoValue` e o `promoEndsAt` genéricos.
- **Indicação.** Espera a recompensa do dono (cupom ou crédito no primeiro pagamento). A origem já guarda o `indicacao` de cada cadastro; faltam o código por escritório, a recompensa, o antifraude (celular, CPF ou CNPJ e IP) e o relatório.
- **Calculadora de atualização monetária pública.** As séries de índices nunca foram conferidas com as fontes oficiais (Pendências de `docs/modulos/calculos.md`), e o documento manda conferir antes de expor. Depois da conferência: `compute` público com limite de taxa e sem gravar nada, e o PDF só com cadastro.
- **Calculadora de prazos.** Avisa que feriados locais e suspensões do tribunal não entram. Próximo passo: o calendário forense por tribunal.
- **7.3, a parte "depois".** Levar o `AnthropicService` para o Core e passar a referência do assistente e as notas de versão para CLI ou CI. Tirar Reviews e Git do produto, renomear o `review-checks` para `checks` (só CI) e fazer o deploy por tag ou commit. Depende do prazo que o dono decidir. Até lá, a flag `REVIEWS_ENABLED` e a lista de IPs seguram o risco em produção.

**Do site e do cadastro**

- **Telas de cadastro e de senha (seção 3).** Só saíram os comentários. O cartão de duas colunas sobre o app desfocado (`SignupScene`, `AccountLayout`, `PasswordPages`) continua. O redesenho pede trabalho visual com capturas de tela, e o site veio antes. Essas telas ficam no host do app, fora dos buscadores.
- **Plano escolhido no site.** O cadastro ainda ignora os `plan` e `cycle` que o site manda. O escritório entra no teste e escolhe o plano no checkout. Próximo passo: levar a escolha até o checkout, guardando-a como a OAB, com a chave listada na Política.
- **Convênios em dois lugares.** A página `/convenios/:codigo` sai de `src/site/data/convenios.ts` no build, e o cupom e o relatório saem do cadastro em Super Admin › Aquisição. Ao fechar um convênio, cadastre nos dois. Próximo passo: o build ler os convênios da API, como já faz com os planos.
- **Catálogo do seed.** O `GlobalSeeder` dá "Financeiro completo" só ao Essencial, e a produção tem esse recurso nos quatro planos. O HTML de `/planos` segue o instantâneo do seed até o navegador atualizar pela API. Defina `SITE_PLANS_URL=https://app.orvya.net/api/v1/plans` no `.env` da produção, ou acerte o seed (decisão de plano, do dono).
- **Black November.** O HTML e o JSON-LD gerados antes de 30/11 mantêm os preços promocionais. A partir de 01/12, publique de novo, junto com o 7.12.
- **App.** A entrada do app ainda carrega os shells sem divisão (cerca de 400 kB com gzip). O site não baixa mais nada disso.
- **Open Graph em WebP.** As imagens das páginas de recurso e solução são as capturas em WebP, que algumas redes, como o LinkedIn, podem não mostrar. Gere versões em PNG se a prévia falhar.

**Dependem de rede ou de mudança no lockfile**

Os contêineres de teste não têm internet, e nenhum lockfile foi regenerado.

- Tirar o Font Awesome: `apps/web/package.json`, `packages/ui/package.json` e o `.design-sync/build-dist.mjs`.
- Tirar os overrides sem uso de `frontend/package.json` (`font-awesome@3.2.1>lessc`, `>jekyll`, `multer`, `exceljs>uuid`, `webpack`…) e o `e2e` do `pnpm-workspace.yaml`.
- Tirar o `symfony/yaml` e o `fakerphp/faker` do Composer, depois de confirmar que não têm uso.
- Tirar o `sharp` do engine, depois de dar ao `scripts/tools/brand-assets.cjs` uma dependência própria (7.14).
- Adicionar o ESLint com `react-hooks`. O "lint" de hoje repete o `tsc`, e os 29 `eslint-disable` não fazem nada.
- O `laravel/tinker` **não** deve ir para `require-dev`: os procedimentos de operação (voltar versão, scripts no contexto do escritório) usam o tinker no contêiner `app`, que é instalado sem as dependências de desenvolvimento.

**PHPStan**

- **Nível.** Está no 2. Para subir de novo, o `generate-models.mjs` precisa escrever `@property` nos models. Assim a checagem de propriedades volta e o `ignoreErrors` de `property.notFound` sai.
- **Baseline.** Os 10 erros dela merecem revisão, porque alguns podem ser defeitos:
  - `TenantAsaasService` chama `ChargeGateway::simulate()`, que a interface não declara;
  - `SupportActionsService` lê `$value` de uma string, duas vezes;
  - `MonitorsController` usa o retorno `void` de `MonitorsService::remove()`;
  - `ReviewsWorkerCommand` chama `InvokedProcess::stop()`, que o contrato não tem;
  - `CalculationIndicesService` chama um callable com argumentos a mais;
  - `V8DateParser` tem uma comparação que nunca acontece;
  - `BillingAdminQueries` tem um `@param $q` sem parâmetro.

**Testes que ainda faltam** (seção 7)

- Engine com Postgres nas escritas por escritório.
- Revisão dos `::admin()` em fluxos de escritório.
- Mais do que 1 spec do Playwright no CI.
- Vetor de criptografia comum entre `Crypto.php` e `crypto.service.ts`.
- Constantes repetidas de `MonitoringSchedule`.
- Spec Playwright de ponta a ponta da origem. Hoje ela é coberta por testes de integração com o banco de verdade (`SignupTest`, `GoogleAuthTest`) e pelos testes da interface (`origin.test.ts`, `SignupPage`).

**Medição e conversões, próximos passos**

- **Google Ads.** Passar para a API (`UploadClickConversions`) e para as conversões otimizadas para leads com hash, quando a Política cobrir. A Microsoft Ads também vai para a API.
- **E-mail de marketing.** Não existe aceite de novidades por e-mail. Antes de qualquer campanha por e-mail: aceite registrado e link de descadastro (item 6 do LEIA-ME dos rascunhos).

**Outros**

- **Servidor de desenvolvimento antigo.** O `frontend/apps/web/scripts/dev-server.mjs` e o script `dev:test` ficaram: os e2e 07 e 09 (opcionais) ainda esperam o `/__orvya_dev` dele, mas o `docker-compose.dev.yml` sobe o Vite direto. Escolher entre ligar o `web-dev` ao `dev-server.mjs` ou apagar os três.
- **Documentação (7.9, "depois").** Já existem o `docs/README.md` como mapa, o `docs/arquitetura.md` e o `docs/historico/portabilidade/`. Falta separar `docs/produto/`, `docs/desenvolvimento.md`, `docs/operacao/`, `docs/integracoes/` e `docs/decisoes/`.
- **Depois da divulgação (registrado, não feito).**
  - Dividir os serviços com mais de 1.200 linhas (`MonitorsService`, `SubscriptionService`, `ActivitiesService`, `MattersService`, `TenantChargesService`, `OdsignEnvelopesService`, `AuthService`) e as páginas `CheckoutPage` e `PlanPage`.
  - Medir pelos logs, por 2 a 4 semanas, as rotas que o frontend não chama.
  - Trocar a família de ícones no app.
  - Unir o `docker-compose.demo.yml` ao de desenvolvimento e separar um `docker-compose.review.yml`.

## Decisões do dono

Já tomadas em 18/11/2026 e aplicadas:

- **Domínio oficial:** orvya.net (site na raiz, `app.` e `admin.`).
- **Contato legal:** contato@orvya.net, sem telefone. O (45) 3189-0099 é do ODSign.
- **Tabelas do Ops:** arquivar no esquema `arquivo_descontinuado`, apagando só os segredos. A migration só pode ir à produção com o backup feito e conferido.
- **WhatsApp de marketing:** bloquear sem aceite. A base legal continua a do consentimento, como na Política.

Ainda abertas:

- **Textos legais.** Revisar com o advogado e publicar os rascunhos, conferindo o "Antes de publicar" do `LEIA-ME.md`. Depois, informar a data de publicação em Super Admin › Integrações › Conversões de anúncios e ligar as ferramentas públicas.
- **Quando publicar a Política nova.** A medição interna (origem do cadastro, "Como conheceu" e soma de visitas) começa a gravar assim que esta versão for ao ar, e a Política publicada (2026-11-13) não a descreve. Ela não envia nada para fora nem usa cookie, mas convém que o dono e o advogado decidam se a Política nova sai antes ou junto desta versão.
- **Teste de balanceamento do legítimo interesse.** Escrever e arquivar o da medição e o da busca pública: a Política afirma que ele existe.
- **Oposição à medição.** Definir como a oposição de uma pessoa afeta os eventos do escritório e se ela também apaga o registro interno da origem (item 2 do LEIA-ME).
- **Reviews e Git.** Definir o prazo para tirá-los do produto (7.3, "depois").
- **Seed de demonstração no demo.orvya.net.** Decidir se o demo continua com dados de demonstração. Se continuar, ele precisa de `DEMO_SEED=true`, `APP_ENV` diferente de `production` e um `DEMO_PASSWORD` próprio. O Super Admin de demonstração não é mais criado lá, porque o `APP_URL` do demo não é local.
- **Convênios.** Definir as condições de cada um: desconto, prazo e público.
- **Indicação.** Definir a recompensa.
- **Ícones do app.** A troca da família fica para depois da divulgação.
- **Textos novos.** Aprovar os do site marcados como "Rascunho de marketing" (o que chega sozinho na home, os fluxos das soluções e os títulos novos, listados em `docs/modulos/site.md`), os três posts do blog (`rascunho: true`) e os das ferramentas e dos convênios.
- **WhatsApp do site.** Informar o número do Orvya em `WHATSAPP_NUMBER` (`src/site/config.ts`, hoje vazio). O (45) 3189-0099 é de outra empresa.
- **Comparativos.** Aprovar os textos e as fontes datadas.
- **Número da versão.** O changelog tem a entrada "[Não publicada]". A sugestão é 1.4.0, porque a 1.3.1 já foi usada na produção em 17/11 com as Redes Sociais, que foram apagadas.

## Ações fora do código (o dono executa)

**Antes de publicar a versão**

1. Fazer e conferir o backup do banco (por causa da migration do Ops).
2. Cadastrar os IPs em Super Admin › Configurações, no campo "Endereços IP autorizados a abrir este painel". A área Operação e o Horizon passam a exigir a lista em produção. Com ela preenchida, o painel inteiro só abre desses IPs.
3. Conferir o `COMPOSE_FILE` do `.env` da produção. Se ele incluir o `docker-compose.production-hmr.yml`, tire-o antes de publicar: o arquivo saiu nesta versão, e o `docker compose` falharia sem ele. A produção passa a usar só a imagem compilada.
4. Tirar o perfil `review` da produção (`COMPOSE_PROFILES` sem `review`) e manter `REVIEWS_ENABLED` sem valor ou `false`.

**Demo**

- Conferir se `superadmin@orvya.demo` existe e trocar a senha ou apagar a conta.
- Invalidar os dois tokens que estavam em `review/fluxos/tokens.env`.
- Definir `DEMO_PASSWORD`.

**Separação do ODSign**

- Confirmar se a produção divide servidor, IP, DNS ou backups com o ODSign e separar.
- Criar app, WABA e portfólio próprios na Meta, com usuário do sistema e token próprios. Depois, simplificar o desvio do `MetaClient`.
- Criar contas próprias de Google Ads, Microsoft Advertising, Meta (conta de anúncios e conjunto de dados), Google Cloud (cliente OAuth), SMS Mais, Asaas, Anthropic e Claude Code, GitHub, SMTP e DNS.
- Pedir ao ODSign que tire o `/orvya` (ods.li/orvya) do servidor dele quando o `/links` do Orvya estiver no ar.

**Proxy e site, depois de publicar**

- Acrescentar `proxy_set_header X-Forwarded-Host $host;` no `/etc/nginx/snippets/orvya-php-proxy.conf` e no bloco `server_name orvya.net`, rodar `nginx -t && systemctl reload nginx` e conferir com os `curl` de `docs/modulos/site.md` (seção "Publicação").
- Opcional: tirar do bloco `app.orvya.net` o CORS do `/api/v1/auth/me` e os dois `map $http_origin`, que o site não usa mais.
- Definir `SITE_PLANS_URL` no `.env` da produção, para o HTML sair com o catálogo real.
- Trocar o link das bios para `https://orvya.net/links?utm_source=<rede>&utm_medium=bio`.

**Divulgação**

- Verificar o domínio por DNS no Google Search Console e no Bing Webmaster Tools.
- Enviar o sitemap.
- Criar e acompanhar a caixa contato@orvya.net.
- Nas contas de anúncios:
  - criar as conversões com os nomes do Super Admin (por exemplo, "Orvya - Primeiro pagamento");
  - configurar a importação programada com o endereço do arquivo, o usuário e a senha;
  - ligar cada destino só depois da Política publicada.
- Na publicação da Política nova, atualizar os artigos da ajuda `seguranca-e-privacidade/como-protegemos-seus-dados.md` e `lgpd.md`, que repetem a Política atual.

## Portões antes e depois

Os portões rodaram no contêiner descartável do `review-checks`: é a imagem 1.2.13 da produção, com as dependências já instaladas e sem internet. O CI do GitHub não rodou, porque nada foi enviado. Nada falhava antes do trabalho.

| Portão | Antes (`f3af158`, 1.2.13) | Depois (`27c742e`, último commit de código) |
| --- | --- | --- |
| backend-style (Pint) | Passou (66 s) | Passou (69 s) |
| backend-static (PHPStan) | Passou, nível 1 (29 s) | Passou, nível 2, com baseline de 10 erros (16 s) |
| backend-tests (PHPUnit com Postgres e RLS, Redis e MinIO) | Passou: 1.445 testes e 17.291 asserções (707 s) | Passou: 1.475 testes e 17.794 asserções (745 s) |
| frontend-types | Passou (39 s) | Passou (35 s) |
| frontend-lint | Passou (39 s) | Passou (38 s) |
| frontend-tests | Passou: web com 138 arquivos e 862 testes; shared com 10 arquivos e 205 testes (244 s) | Passou: web com 150 arquivos e 913 testes; shared com 11 arquivos e 214 testes (238 s) |
| frontend-build | Passou (51 s) | Passou: 186 páginas mais a 404, sitemap com 183 endereços e 83,3 kB de JS com gzip na home (53 s) |
| services-tests (engine, realtime e court-browser) | Passou: engine com 18 arquivos e 91 testes (39 s) | Passou: engine com 19 arquivos e 93 testes (35 s) |
| e2e-types | Passou (3 s) | Passou (3 s) |
