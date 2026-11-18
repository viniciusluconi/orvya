# Documento mestre: Orvya em Laravel/PHP

Reconstrução tecnológica do Orvya original (NestJS, Prisma, BullMQ) em Laravel 13 e PHP 8.4, preservando funcionalidades, contratos de API, dados e interface. A situação de cada módulo é a da [matriz de cobertura](MATRIZ_DE_COBERTURA.md), gerada a partir do código; os detalhes e testes de cada módulo ficam em [docs/modulos](../../modulos/). Regras de implementação: [guia de portabilidade](GUIA_DE_PORTABILIDADE.md).

## 1. Visão geral

SaaS jurídico multiescritório em pt-BR: processos e casos, contatos, atendimentos, atividades e prazos, agenda, CRM, documentos, publicações, buscas e monitoramento processual, cálculos jurídicos, relatórios, financeiro, faturamento e cobranças (Asaas e Efí Bank), portal do cliente, painel Super Admin (com o Atendimento do suporte do Orvya pelo WhatsApp da plataforma), assinaturas da plataforma e central de ajuda (o website institucional, o assistente Otto, a assinatura digital de documentos, os certificados A1 do escritório, o WhatsApp por escritório e as intimações eletrônicas individuais foram removidos; ver seção 3 e [descontinuados](../../modulos/descontinuados.md)).

## 2. Arquitetura

| Camada | Original | Reconstrução |
| --- | --- | --- |
| API | NestJS 11, Express 5, cluster Node | Laravel 13, PHP 8.4, PHP-FPM; tempo real (SSE de alertas) no relay Node `services/realtime` |
| Acesso a dados | Prisma 5 | Eloquent e SQL, com models gerados do `schema.prisma` |
| Banco | PostgreSQL 16 com RLS | Mesmo esquema, migrations e `rls.sql` sem alteração |
| Filas | BullMQ | Laravel Queue + Horizon, reserva renovada durante a execução; Scheduler com despachante que recupera crons perdidos |
| Validação | Zod 4 compartilhado | Esquemas PHP com a mesma semântica (`App\Core\Validation`) |
| Interface | React 19, Vite, shadcn/ui | Mesmo código |
| Geração de documentos | pdfkit, pdf-lib, docxtemplater, LibreOffice, sharp | Mesmo código em `services/engine` (Node), sem regra de negócio |
| Conectores judiciais | `search-api/engine` (19 mil linhas) | Mesmo código em `services/engine`, agendado pelo Laravel |
| Navegador | `court-browser` (Chromium) | Mesmo serviço |
| Agente de operações | `apps/ops-agent` | Removido em 11/2026 com o módulo Ops (o painel não administra infraestrutura) |
| Revisões por IA | — | `backend/app/Modules/Reviews` (executor `reviewer`) e verificações no contêiner `review-checks` |

Decisões relevantes:

- **Papéis de banco preservados.** `pgsql` (orvya_app, sujeito a RLS), `admin` (orvya_admin, BYPASSRLS) e `owner` (migrations). A conexão aplica `app.tenant_id` antes de cada consulta (`PgConnection`), e o escopo global de `tenantId` soma a defesa na aplicação.
- **Esquemas Zod portados como `Z` em PHP, em vez de Form Requests.** O validador do Laravel não aplica defaults nem transformações, e o dado gravado mudaria. A API, as mensagens e o formato `{ path, message }` ficam iguais aos do original.
- **Serviço Node único para o que depende de bibliotecas sem equivalente em PHP.** Mantém os resultados dos PDFs, DOCX e conectores, sem portar 19 mil linhas que não poderiam ser validadas sem credenciais de tribunais.
- **Tempo real fora do PHP-FPM.** `GET /api/v1/events/stream` é atendido pelo relay `services/realtime` (Node, sem dependências): uma conexão com o Redis atende todas as abas, e a autorização continua no PHP (`events/authorize` na abertura, `internal/realtime/check` no heartbeat e a cada evento, sem renovar a sessão). Se o relay cair, o nginx volta ao stream PHP do pool `app:9001` (`pm = static`, vagas em `SseCapacity`). Durante a manutenção de banco os dois caminhos fecham o stream com `retry: 10000` sem entregar eventos, e a abertura recebe 200 só com o `retry`, para o navegador reconectar quando a manutenção acabar; o relay cheio também responde com `retry` (10 a 20 s), como o pool PHP. Ver REV-001 e a §15 em `docs/historico/portabilidade/REVISAO_FUNCIONAL.md`.
- **Sem cache em memória por processo.** O PHP-FPM não mantém estado entre requisições, então os caches de 3 s do guard original não se aplicam.

## 3. Inventário de módulos

Código original: 765 rotas em 53 controllers, 126 models, 70 migrations, 67 jobs (49 agendados), 135 rotas de tela. O inventário gerado do código está em `docs/historico/portabilidade/inventario/` (`rotas.json`, `jobs.json`, `models.json`, `telas.json`).

| Domínio | Módulos de origem (`apps/api/src/modules`) | Documento |
| --- | --- | --- |
| Acesso e plataforma | auth, me, install, tenants, office, health | [acesso](../../modulos/acesso.md) |
| Rotina jurídica | contacts, matters, consultations, activities, kanban, workflows, workspace, ical, alerts, dashboards, reports, search | [contatos](../../modulos/contatos.md), [processos](../../modulos/processos.md), [rotina](../../modulos/rotina.md) |
| Documentos e publicações | documents, publications, monitors, search-api | ver `docs/modulos` |
| Financeiro | financial, billing, charges, asaas, efi | ver `docs/modulos` |
| Planos | subscription, plans, coupons | ver `docs/modulos` |
| Assinatura digital (removida) | signatures | [descontinuados](../../modulos/descontinuados.md) |
| Assinatura eletrônica pelo ODSign (novo, sem equivalente no original) | — | [odsign](../../modulos/odsign.md) |
| Cálculos | calculations | ver `docs/modulos` |
| Administração | superadmin (ops removido em 11/2026) | [superadmin](../../modulos/superadmin.md), [operação](../../modulos/operacao.md), [revisões por IA](../../modulos/revisoes/README.md) |
| Atendimento do suporte pelo WhatsApp da plataforma, com o assistente de IA da fase 2 (novo, sem equivalente no original) | — (`Modules/Support`, `Modules/Support/Assistant` e `Modules/WhatsApp`) | [atendimento pelo WhatsApp](../../modulos/atendimento-whatsapp.md) |
| Portal do cliente | portal | ver `docs/modulos` |

**Removido:** o módulo `assistant` (assistente de IA Otto: chat do site, suporte por IA em `/app/support` e sua administração no Super Admin) não foi migrado e foi retirado por completo, por decisão do responsável pelo projeto: rotas, tabelas e tipos (migration `2026_11_10_000000_remove_ai_assistant`), campos de cupom e de escritório usados só por ele, templates de e-mail, rotas do nginx, o chat do website e os schemas compartilhados. O atendimento passou a ser por e-mail (suporte@orvya.net) e, em 11/2026, também pelo WhatsApp da plataforma, respondido pela equipe em Super Admin › Atendimento ([atendimento pelo WhatsApp](../../modulos/atendimento-whatsapp.md)): núcleo sem canal (`Modules/Support`) e canal (`Modules/WhatsApp`, Meta Cloud API), com respostas automáticas na fase 1 e, na fase 2, um assistente de IA novo (não é o Otto): desligado por padrão, só pela chave de API da Anthropic, sem acesso a dados dos escritórios, com ações só depois da confirmação da pessoa, fila própria no Horizon (`orvya-support`) e teto diário de gasto.

**Removido:** o website institucional (`website/`, serviço `website` do compose, porta 81 do nginx, `WEBSITE_PORT`, `WEBSITE_URL` e os testes e capturas do site) foi retirado por completo, por decisão do responsável pelo projeto. A campanha Black November 2026 está no ar até 30/11/2026, 23h59 de Brasília (seção do site em `site/components/BlackNovember.tsx` e preços promocionais criados pelo `GlobalSeeder`); sai a partir de 01/12/2026, mantendo o preço promocional genérico dos planos (`promoValue` e `promoEndsAt`), com a lógica em `packages/ui/promotions/plan-offer.mjs`.

**Removido:** o rastreamento de aquisição e o painel de consentimento de cookies que o liberava foram retirados por completo, por decisão do responsável pelo projeto: módulo `acquisition` (8 rotas `public/acquisition*`, `acquisition/*` e `superadmin/acquisition`, crons `acquisition.deliver` e `acquisition.expire`), envio de conversões à Meta (`META_*`, pixel e Conversions API), tabelas `AcquisitionVisitor` e `ConversionOutbox`, gatilhos de ativação em `Contact`, `Matter` e `Activity`, colunas `acquisition`, `acquisitionVisitorId`, `acquisitionIntent`, `activatedAt` e `firstPurchaseAt` de `Tenant` (migration `2026_11_10_100000_remove_acquisition_tracking`), a linha correspondente do `rls.sql`, o campo `conversions` das respostas de cadastro, o card de primeiros passos, a intenção de plano guardada no navegador, o relatório e os filtros de origem no Super Admin, `packages/ui/acquisition` e `packages/shared/src/acquisition.ts`. A Política de Privacidade passa a dizer que o Orvya não usa cookies de análise, de publicidade nem pixels de terceiros. Continuam os campos `signupSources` e `signupSourceOther` do usuário ("Como conheceu o Orvya", aceitos pela API de cadastro e exibidos no Super Admin): são dados informados pela pessoa, não rastreamento. Eles eram preenchidos pelo card de primeiros passos, que saiu.

## 4. Regras de negócio

A fonte das regras é o código. Regras transversais já implementadas no núcleo: matriz de permissões por perfil e por área de plataforma (`Core/Shared/Permissions`), visibilidade de processos e itens vinculados (`ActivityUtils`, `MatterAccess`), modo somente leitura por situação do escritório, impersonação com auditoria, idempotência por chave (`RequestIntent`), retenções e dinheiro (`Money`), dias úteis e feriados (`Dates`), CPF, CNPJ e CNJ (`Validators`). As regras específicas estão no documento de cada módulo.

## 5. Frontend

`frontend/` contém a interface, num monorepo pnpm que nasceu do original e segue evoluindo: `apps/web` (área do escritório em `/app`, Super Admin em `/superadmin`, portal em `/portal`, telas públicas), `packages/ui` (design system sobre shadcn/ui), `packages/tokens` (tokens e CSS gerado) e `packages/shared` (schemas Zod e regras usadas no navegador). Consome a mesma API `/api/v1`. O build é feito na imagem do Nginx.

## 6. Modelo de dados

122 models em `database/prisma/schema.prisma` (os do assistente, da aquisição antiga, da assinatura digital, dos certificados A1 e os 9 do Ops, arquivados em 18/11/2026, foram removidos; entraram os do ODSign, do atendimento pelo WhatsApp, do assistente do Atendimento e, em 18/11/2026, os da medição de origem, das conversões de anúncios e dos convênios), nos domínios: plataforma, infraestrutura, referência global, escritório e acesso, contatos, processos e atendimentos, atividades e kanban, documentos, faturamento e financeiro, publicações e monitoramento, cálculos e cupons. 68 tabelas têm `tenantId`: as 11 de `RlsCoberturaTest::ADMIN_ONLY` (sessões, assinaturas e faturas da plataforma, caixa de saída, webhooks e outras) ficam sem nenhum privilégio para o papel de runtime e são tratadas por caminhos administrativos, como no original; as demais têm RLS forçado com a política por escritório (`tenant_isolation`, ou a dos catálogos globais). `tests/Feature/RlsCoberturaTest.php` confere essa divisão no banco aplicado. Identificadores cuid, nomes de tabela e coluna em PascalCase/camelCase, e todos os triggers e funções são os das migrations originais.

## 7. Contratos de API

Prefixo `/api/v1`, mesmos métodos e formatos: sessão por cookie opaco `orvya_sid`, CSRF por double-submit `orvya_csrf` + `X-CSRF-Token`, `X-Orvya-Context` para detectar troca de sessão em outra aba, erros em `{ error: { code, message, details, requestId } }`, paginação `{ items, nextCursor, total }` e `{ data, page, pageSize, total }`, datas ISO UTC com milissegundos, Decimal e BigInt como string.

## 8. Filas e agendamentos

`JobsService` registra handlers por nome, com as mesmas opções do BullMQ (tentativas, backoff, atraso, deduplicação por `jobId`, retenção). O estado consultado em `GET /jobs/:id` fica no Redis, com prefixo próprio `orvya_php:`. Cada job roda no contexto de escritório e usuário de quem enfileirou. Os crons são despachados pelo Scheduler (`JobsService::dispatchDueCrons`, a cada minuto, no fuso `America/Sao_Paulo`) e executados pelo Horizon, num pool fixo de workers (`HORIZON_PROCESSES`; o supervisor não reduz o pool com job em execução). Cada ocorrência devida é reivindicada atomicamente no Redis e enfileirada uma vez, inclusive a perdida durante uma parada do scheduler, como os repeatable jobs do BullMQ. A reserva de um job em execução tem prazo curto (`retry_after = 90`) e é renovada a cada 20 s por um processo-filho (`ReservationHeartbeat`): se o worker morrer, o job volta à fila em até 90 s, como o lock renovado do BullMQ. O painel do Horizon exige sessão de Super Admin com acesso à área Operação.

## 9. Integrações

Asaas, Efí Bank (cobranças e Pix), ODSign (assinatura eletrônica: cada escritório conecta a própria conta pelo OAuth 2.0 com PKCE, desde 16/11/2026, e recebe os eventos por webhook), WhatsApp da plataforma (Meta Cloud API: o Atendimento do suporte do Orvya, com webhook próprio em `/api/v1/webhooks/whatsapp`; não há WhatsApp por escritório), Google (login), SMTP, S3 compatível, fontes judiciais (Comunica CNJ, DataJud, JUS.BR, tribunais), provedor de CAPTCHA configurável no painel, Banco Central, IBGE, IPEA e B3 (índices econômicos), Anthropic (revisões por IA do Super Admin, pela API ou pelo Claude Code) e GitHub (estado do repositório, commit e envio por ação explícita do administrador). O agente de operações e o terminal SSH do Super Admin foram removidos. No ambiente local não há credenciais: Asaas opera em modo simulado e as demais integrações ficam desconectadas.

## 10. Organização

```text
orvya-php/
├── backend/            Laravel: app/Core (fundação), app/Modules/<Modulo>, app/Models (gerados), database/sql
├── frontend/           apps/web e packages (ui, tokens, shared)
├── services/           engine (Node), court-browser, realtime
├── infra/              Dockerfiles, nginx, php, postgres
├── scripts/            orvya.ps1, orvya.sh, tools (geradores e matriz)
├── tests/e2e/          jornadas Playwright
├── docs/
├── docker-compose.yml
└── .env.example
```

## 11. Reaproveitado e reimplementado

**Copiado:** `apps/web`, `packages/*`, `e2e`, migrations SQL e `rls.sql`, e os geradores e conectores Node listados na seção 2.

**Reimplementado em PHP:** núcleo (`core/`), todos os controllers, services e regras de negócio dos módulos, validações, jobs, agendamentos e seeds.

## 12. Estratégia de compatibilidade

Hashes de senha (argon2 e bcrypt) e sessões continuam válidos com o mesmo formato. O criptograma de segredos (`v1:iv:tag:dados`, AES-256-GCM) é compatível com a mesma `ENCRYPTION_KEY`. O registro em `_prisma_migrations` permite usar uma cópia do banco original: as migrations já aplicadas são reconhecidas. Chaves S3 mantêm a organização `tenants/{id}/...`.

## 13. Execução e publicação

Instruções no [README](../../../README.md). Em outro servidor: `COMPOSER_DEV=0`, `APP_ENV=production`, `APP_DEBUG=false`, `PHP_OPCACHE_VALIDATE=0`, `APP_URL` em HTTPS e credenciais próprias, com TLS terminado em um proxy reverso à frente do Nginx.

## 14. Critérios de equivalência

Um módulo só é considerado validado quando: todas as rotas existem com a mesma autorização e o mesmo status (matriz de cobertura); os casos de teste relevantes da suíte original foram portados e passam; e os fluxos principais funcionam pela interface no ambiente Docker. Divergências e dependências externas que impedem validação ficam registradas no documento do módulo e na seção de pendências do README.
