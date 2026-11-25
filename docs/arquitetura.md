# Arquitetura do Orvya

Como o produto é montado hoje. A história do porte do NestJS para o Laravel (decisões de equivalência, inventário do original e revisões) está em [historico/portabilidade](historico/portabilidade/DOCUMENTO_MESTRE.md).

## Camadas

| Camada | Tecnologia | Onde |
| --- | --- | --- |
| API | Laravel 13, PHP 8.4, PHP-FPM (pool comum e pool de conexões longas) | `backend/` |
| Acesso a dados | Eloquent e SQL, com models gerados do `schema.prisma` | `backend/app/Models`, `backend/database/prisma/schema.prisma` |
| Banco | PostgreSQL 16 com RLS por escritório | `backend/database/sql/rls.sql`, migrations em `backend/database/migrations` |
| Filas e agendamentos | Laravel Queue + Horizon; Scheduler que despacha os crons uma vez por ocorrência | `app/Core/Jobs`, contêineres `horizon` e `scheduler` |
| Validação | `App\Core\Validation\Z`, com a semântica do zod (defaults e transformações) | `app/Core/Validation`, `Schemas.php` de cada módulo |
| Interface | React 19, Vite, shadcn/ui; uma SPA para app, portal e Super Admin. O site e a central de ajuda ficam fora deste repositório (`docs/modulos/site-externo.md`) | `frontend/apps/web`, `frontend/packages/*` |
| Documentos | pdfkit, pdf-lib, docxtemplater e LibreOffice, sem regra de negócio | `services/engine` |
| Conectores judiciais | DJEN (Comunica PJe), DataJud, JUS.BR e tribunais, agendados pelo Laravel | `services/engine/src/modules/search-api` |
| Tempo real | Relay SSE em Node; a autorização continua no PHP | `services/realtime` |
| Navegador | Chromium para os conectores que exigem navegador | `services/court-browser` |
| Arquivos | S3 compatível (MinIO local; o bucket da produção vem do Super Admin) | `app/Core/Services/StorageService.php` |

## Decisões que valem para todo código novo

- **Papéis de banco.** `pgsql` (orvya_app, sujeito a RLS), `admin` (orvya_admin, BYPASSRLS) e `owner` (migrations). A conexão aplica `app.tenant_id` antes de cada consulta (`PgConnection`); o escopo global de `tenantId` soma a defesa na aplicação. Consultas do escritório usam `X::query()`; `X::admin()` só sem escopo de escritório, sempre com `tenantId` explícito.
- **Esquemas `Z` em vez de Form Requests.** O validador do Laravel não aplica defaults nem transformações. As respostas de erro seguem `{ path, message }` em português.
- **Node só para o que não tem equivalente em PHP.** PDFs, DOCX, imagens e conectores ficam no engine; a regra de negócio fica no PHP.
- **Tempo real fora do PHP-FPM.** `GET /api/v1/events/stream` vai ao relay; se ele cair, o nginx volta ao stream PHP do pool `app:9001`.
- **Sem estado em memória por processo.** O PHP-FPM não guarda nada entre requisições; cache e limites ficam no Redis.
- **Integrações externas.** Credenciais cifradas em Super Admin › Integrações (ou no `.env`, que vale mais), chamada num serviço próprio, envio por job com novas tentativas e falha que nunca interrompe o fluxo principal. O que é novo e externo nasce desligado por flag.

## Filas

`JobsService` registra handlers por nome, com tentativas, backoff, atraso, deduplicação por `jobId` e retenção. Cada job roda no contexto de escritório e usuário de quem enfileirou. Os crons são despachados pelo Scheduler a cada minuto, no fuso `America/Sao_Paulo`, reivindicados atomicamente no Redis e executados pelo Horizon; a reserva de um job em execução é renovada enquanto ele roda. O Horizon tem quatro supervisores de pool fixo: `orvya` (fila principal: e-mails, webhooks e crons, `HORIZON_PROCESSES`, padrão 4), `support` (assistente do Atendimento, `orvya-support`, `HORIZON_SUPPORT_PROCESSES`, padrão 2), `long` (`orvya-long`, `HORIZON_LONG_PROCESSES`, padrão 2) e `ai` (análise com IA dos escritórios, `orvya-ai`, `HORIZON_AI_PROCESSES`, padrão 2, prazo de 900 s: a minuta e a revisão de peça têm job de até 840 s). A fila longa recebe os jobs registrados com `JobsService::LONG` (prazo de 3.400 s): as rotinas `searchApi.*`, que esperam o engine por até 30 min, a exportação de escritório, a cópia do armazenamento, a importação de monitoramentos, as ações em lote dos processos, o reajuste de planos em lote e a conciliação do Asaas. A fila e o prazo de um job podem vir do registro do handler (`register`/`cron` com `$opts`); a opção passada ao `enqueue` prevalece.

## Publicação

A produção usa a imagem compilada (`docker-compose.yml` + `docker-compose.production.yml`), com o TLS num proxy do servidor (modelo em `infra/nginx/host-orvya.conf`). O `orvya:setup` roda a cada subida: migrations, RLS, armazenamento, catálogos globais e, só em desenvolvimento com `DEMO_SEED=true`, os dados fictícios. A troca de versão pelo Super Admin reconstrói as imagens a partir da pasta do servidor.
