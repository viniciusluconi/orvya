# Rotina: atividades, kanban, workflows, área de trabalho, iCal, alertas, painéis e relatórios

## Origem → novo

Origem em `orvya-main/`, destino em `orvya-php/backend/`.

| Original | Novo |
| --- | --- |
| `packages/shared/src/court-hearings.ts` | `app/Core/Shared/CourtHearings.php` |
| `packages/shared/src/schemas/activities.ts`, `kanban.ts`, `workflows.ts`, `workspace.ts` | `app/Core/Shared/Schemas/Activities.php`, `Kanban.php`, `Workflows.php`, `Workspace.php` (cada módulo estende em `Schemas.php`) |
| `modules/activities/activities.controller.ts`, `activities.service.ts` | `app/Modules/Activities/ActivitiesController.php`, `ActivitiesService.php`, `routes.php` |
| `modules/activities/activity-utils.ts` | `app/Modules/Activities/ActivityUtils.php` (já existia; conferido, sem alteração) |
| `modules/activities/activity-attachments.service.ts` | `app/Modules/Activities/ActivityAttachmentsService.php` |
| `modules/activities/activity-jobs.service.ts` | `app/Modules/Activities/ActivityJobsService.php`, crons em `ActivitiesModule.php` |
| `modules/activities/activity-print.ts`, `court-hearing-match.ts`, `task-title.ts` | `app/Modules/Activities/ActivityPrint.php`, `CourtHearingMatch.php`, `TaskTitle.php` |
| `modules/activities/holidays.*`, `task-lists.*`, `activity-title-items.*` | `app/Modules/Activities/Holidays*.php`, `TaskLists*.php`, `ActivityTitleItems*.php` |
| `modules/kanban/*` | `app/Modules/Kanban/KanbanController.php`, `KanbanService.php`, `Schemas.php`, `routes.php` |
| `modules/workflows/*` | `app/Modules/Workflows/WorkflowsController.php`, `WorkflowsService.php`, `Schemas.php`, `routes.php` |
| `modules/workspace/*` | `app/Modules/Workspace/WorkspaceController.php`, `WorkspaceService.php`, `Schemas.php`, `routes.php` |
| `modules/ical/*` | `app/Modules/Ical/IcalController.php`, `IcalService.php`, `routes.php` |
| `modules/alerts/alerts.controller.ts` | `app/Modules/Alerts/AlertsController.php`, `AlertsInboxService.php` (regras do controller), `EventStream.php` (SSE), `routes.php` |
| `modules/alerts/alerts.service.ts` | `app/Modules/Alerts/AlertsService.php`, `AlertsModule.php` (`onModuleInit`) |
| `modules/alerts/alert-context.service.ts`, `movement-suggestions.service.ts`, `movement-notifications.ts`, `hearing-feedback.ts` | `app/Modules/Alerts/AlertContextService.php`, `MovementSuggestionsService.php`, `MovementNotifications.php`, `HearingFeedback.php` |
| `modules/dashboards/*` | `app/Modules/Dashboards/DashboardsController.php`, `DashboardsService.php`, `routes.php` |
| `modules/reports/*` | `app/Modules/Reports/ReportsController.php`, `ReportsService.php`, `ReportData.php`, `routes.php` |

## Rotas

85 rotas, as mesmas dos controllers originais. A lista de `php artisan route:list` foi comparada por script com os decorators dos `*.controller.ts` (verbo e caminho): nenhuma diferença.

| Grupo | Rotas |
| --- | --- |
| `/activities` (inclui anexos, checklists, comentários, lixeira, exportação e impressão) | 29 |
| `/task-lists` | 5 |
| `/holidays` | 3 |
| `/activity-title-items` | 4 |
| `/kanban` | 8 |
| `/workflows` | 7 |
| `/workspace` | 6 |
| `/ical/{token}.ics` (pública) | 1 |
| `/alerts`, `/matters/{id}/hearing-suggestions`, `/events/stream` | 14 |
| `/dashboards` | 5 |
| `/reports` | 3 |

Crons em `ActivitiesModule.php`, com os nomes e horários do original: `activities.recurrence` (`10 0 * * *`), `activities.overdue` (`0 7 * * *`), `activities.alerts` (`*/5 * * * *`), `alerts.dailyDigest` (`30 6 * * *`), `activities.trash.purge` (`30 4 * * *`). Rodam sem usuário, na conexão `admin`. Os demais módulos da rotina não registram jobs no original.

## Critérios de conclusão

- Contrato de entrada e saída igual ao original: nomes, status HTTP, códigos e mensagens de erro, `fieldErrors`.
- Permissões de atividade por perfil (`Permissions`) e visibilidade por processo, atendimento e equipe (`ActivityUtils`, `MatterAccess`).
- Isolamento por escritório nas rotas, no iCal, nos alertas, nos canais Redis e nas referências entre tabelas.
- Controle de versão (`If-Match`/`version`) e travas de concorrência: edição, conclusão, sugestão de audiência, materialização de série e aviso de andamento.
- SSE em `StreamedResponse`: `retry`, `ready`, heartbeat de 25 s, encerramento quando a sessão perde autorização e liberação do processo quando o cliente sai.
- Detector de audiências igual ao TypeScript: 6.017 textos gerados comparados com a saída do original, sem diferença (4.925 com audiência detectada).
- PDF pelo serviço Node (`Reports::buildPdf`) e XLSX por `Reports::buildXlsx`.

## Testes

Executados um arquivo por vez (`php artisan test tests/Feature/<Arquivo>.php`), com Postgres, Redis, MinIO e o serviço `engine` do Compose. Resultado da última execução: 15 arquivos, 230 testes, 1.664 asserções, todos aprovados.

| Arquivo | Testes | Asserções | Origem dos casos |
| --- | --- | --- | --- |
| `ActivitiesTest.php` | 54 | 470 | `activities`, `activities-team-responsible`, `activity-records`, `activity-title-items`, `activity-attachments`, `reliability` (alertas), `activity-print`, `task-title` |
| `ActivitiesConcurrencyTest.php` | 6 | 37 | `activities-concurrency` e os casos concorrentes de `movement-hearing-suggestions` |
| `ActivitiesContractsTest.php` | 5 | 18 | `contracts.test.ts` e `shared.test.ts` (esquemas da rotina) |
| `ActivitiesCourtHearingsTest.php` | 39 | 232 | `court-hearings.test.ts` |
| `ActivitiesIsolationTest.php` | 17 | 49 | `isolation.api`, `isolation.references`, `office-authorization` (casos destas rotas) |
| `ActivitiesJobsTest.php` | 6 | 17 | `activity-alerts.test.ts` |
| `AlertsTest.php` | 9 | 65 | `alerts.api`, `alert-context.service.test.ts` |
| `AlertsHearingSuggestionsTest.php` | 46 | 291 | `movement-hearing-suggestions`, `matter-hearing-suggestions`, `hearing-suggestion-feedback` |
| `AlertsStreamTest.php` | 8 | 40 | SSE de `alerts.api` e de `isolation.api` |
| `DashboardsTest.php` | 5 | 78 | `dashboards`, `performance` (onboarding) |
| `IcalTest.php` | 3 | 151 | `ical` |
| `KanbanTest.php` | 5 | 57 | `kanban` |
| `ReportsTest.php` | 13 | 59 | `reports.test.ts` |
| `WorkflowsTest.php` | 6 | 37 | `workflows` |
| `WorkspaceTest.php` | 8 | 63 | `workspace` |

Como foram portados:

- Testes unitários do original que usavam dublês do Prisma (`activity-alerts`, `activity-print`, `alert-context`, `reports`) viraram testes com banco real e o mesmo resultado esperado.
- Concorrência e SSE usam um servidor HTTP real (`php -S`) iniciado pelo teste. As requisições simultâneas ficam presas em uma trava do Postgres e só são liberadas depois de o banco confirmar o bloqueio.
- PDF: dois testes sem `Http::fake` conferem o `%PDF-` devolvido pelo serviço Node; os demais usam `Http::fake` para conferir o conteúdo enviado.

Não portados, por dependerem de código fora desta frente: `activities.seed` (seed de demonstração), `tenant-alert-atomicity` e `monitoring-flow` (webhooks Asaas e monitoramento chamam `AlertsService::notifyInTransaction`), e os casos de `reports.test.ts` que imprimem `charges`, `statement` e `cash-flow` (só a recusa 403 sem acesso financeiro foi testada).

## Divergências

1. **`AlertsService::onModuleInit`** (separação dos avisos antigos de audiência): o original roda ao iniciar a API; aqui roda ao fim de `php artisan orvya:setup`. Mesmo efeito, testado.
2. **SSE**: a phpredis só devolve o controle por tempo de leitura, então a assinatura é refeita a cada 5 s e o servidor envia um comentário `:` nesse intervalo para perceber a saída do cliente. Uma mensagem publicada entre duas assinaturas pode se perder; a tela recarrega os dados ao reconectar. O cabeçalho sai como `Cache-Control: no-cache, no-transform, private` (o Symfony acrescenta `private`).
3. **Vários arquivos no mesmo envio**: o PHP guarda só o último quando o campo `files` se repete sem colchetes. O backend aceita `files[]` (testado com dois arquivos), mas o SPA envia `files` repetido. Ver pendências.
4. **Defeitos do original reproduzidos**:
   - Na criação de atividade, o encaixe automático na coluna "A Fazer" do quadro padrão nunca acontece: o esquema sempre entrega `kanbanColumnId` (como `null`), e a regra só vale quando a chave está ausente.
   - Comentar em um registro (`RECORD`) mencionando ou avisando outra pessoa responde 500, porque o tipo não tem categoria de alerta. O porte mantém a categoria nula no mesmo ponto; este caso não tem teste dedicado.

## Pendências

- **Relatórios financeiros**: `cash-flow`, `charges` e `statement` chamam `App\Modules\Financial\CashFlowService`, `App\Modules\Asaas\TenantChargesService` (+ `Schemas::chargeListQuery`) e `App\Modules\Efi\EfiAccountService` (+ `Schemas::statementQuery`), ainda não portados. Até lá, essas três opções respondem 500 a quem tem acesso financeiro. `Financial\Schemas::cashFlowQuery` já existe com o nome esperado.
- **Envio de vários anexos pelo SPA**: trocar `form.append('files', …)` por `files[]` no frontend (`ActivityAttachments.tsx`, `ActivityCompletion.tsx`, `PendingAttachments.tsx`; o mesmo padrão aparece em documentos, faturamento, financeiro e assinaturas) ou adotar um leitor de multipart próprio no backend. Hoje, ao enviar dois arquivos pela tela, só o último é gravado.
- Telas não conferidas no navegador.

## Arquivos fora do escopo

- `app/Core/Support/Reports.php`: `fmtDateTime` passou de `d/m/y, H:i` para `d/m/Y, H:i` (o original imprime `08/10/2026, 16:02`).
