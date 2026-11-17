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

Crons em `ActivitiesModule.php`, com os nomes e horários do original: `activities.recurrence` (`10 0 * * *`), `activities.overdue` (`0 7 * * *`), `activities.alerts` (`*/5 * * * *`), `alerts.dailyDigest` (`0 7 * * *`; no original, `30 6 * * *`), `alerts.dailyReport` (`0 19 * * *`, sem equivalente no original), `activities.trash.purge` (`30 4 * * *`). Rodam sem usuário, na conexão `admin`. Os demais módulos da rotina não registram jobs no original. Os dois e-mails diários estão descritos em "E-mails diários da agenda (17/11/2026)".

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
| `ReportsTest.php` | 14 | 74 | `reports.test.ts` (com os três relatórios financeiros) |
| `WorkflowsTest.php` | 6 | 37 | `workflows` |
| `WorkspaceTest.php` | 8 | 63 | `workspace` |

Como foram portados:

- Testes unitários do original que usavam dublês do Prisma (`activity-alerts`, `activity-print`, `alert-context`, `reports`) viraram testes com banco real e o mesmo resultado esperado.
- Concorrência e SSE usam um servidor HTTP real (`php -S`) iniciado pelo teste. As requisições simultâneas ficam presas em uma trava do Postgres e só são liberadas depois de o banco confirmar o bloqueio.
- PDF: dois testes sem `Http::fake` conferem o `%PDF-` devolvido pelo serviço Node; os demais usam `Http::fake` para conferir o conteúdo enviado.

Não portados aqui: `activities.seed` (o seed de demonstração não roda no ambiente de teste, que recusa bancos `*_test`; a contagem do seed está em `docs/modulos/seeds.md`) e `tenant-alert-atomicity` e `monitoring-flow` (os chamadores de `AlertsService::notifyInTransaction` são testados em `AsaasTest`, `MonitorsTest` e `AlertsTest::test_notifica_em_transacao_so_publica_e_enfileira_depois_do_commit`). Os relatórios `charges`, `statement` e `cash-flow` com acesso financeiro entraram em `ReportsTest`.

## Divergências

1. **`AlertsService::onModuleInit`** (separação dos avisos antigos de audiência): o original roda ao iniciar a API; aqui roda ao fim de `php artisan orvya:setup`. Mesmo efeito, testado.
2. **SSE**: a phpredis só devolve o controle por tempo de leitura, então a assinatura é refeita a cada 5 s e o servidor envia um comentário `:` nesse intervalo para perceber a saída do cliente. Uma mensagem publicada entre duas assinaturas pode se perder; a tela recarrega os dados ao reconectar. O cabeçalho sai como `Cache-Control: no-cache, no-transform, private` (o Symfony acrescenta `private`).
3. **Vários arquivos no mesmo envio**: resolvido pelo REV-003 (`Core/Http/Multipart.php`): o campo `files` repetido sem colchetes vira lista, como no multer. Conferido pela tela em 10/11/2026: três anexos enviados de uma vez numa atividade e dois na conclusão foram todos gravados e baixados do MinIO.
4. **Defeitos do original corrigidos com aprovação** (§11 da revisão funcional): o encaixe automático na coluna "A Fazer" na criação por `POST /activities` agora roda quando os campos de kanban não vêm (`null` explícito continua fora do kanban), e comentar em registro (`RECORD`) mencionando ou avisando alguém não responde mais 500.
5. **Tabelas de títulos padrão** (decisão do responsável, 12/11/2026): no original, o escritório novo começa com as tabelas de Configurações › Tabelas vazias. Aqui `TenantProvisioningService::ACTIVITY_TITLES` grava, na criação de todo escritório (instalação, cadastro, Super Admin e seeds), os títulos que o escritório "Orvya Digital" tinha em 12/11/2026: 7 de tarefas, 3 de eventos, 11 de prazos e 6 de audiências, sem observação padrão. Depois disso a tabela é do escritório; os títulos de tarefa registrados automaticamente (`TaskTitle::registerTaskTitle`) reaproveitam o padrão de mesmo nome. Os escritórios dos testes de rotina (`createTenantWithOwner`) continuam sem provisionamento e começam vazios.

## Pendências

Situação conferida em 10/11/2026. Resolvido e retirado desta lista: os relatórios financeiros (os serviços existem; no demo `cash-flow` conta e imprime e `charges`/`statement` respondem 422 tratado sem conta credenciada; coberto em `ReportsTest`), o envio de vários anexos (REV-003) e as telas, conferidas no navegador com Playwright (área de trabalho, listas, CRM, kanban, agenda, workflows, relatórios, dashboards, alertas e busca, para os quatro perfis do Silva e o coordenador do Oliveira, sem erro de console nem resposta 4xx/5xx; §10 da revisão funcional).

Corrigidos com aprovação em 10/11/2026 (§11 da revisão funcional): comentário com menção em registro (categoria `TASK`, comentário e avisos no mesmo commit), encaixe automático em "A Fazer" em `POST /activities` sem os campos de kanban, `dueDate` da audiência e do evento criados ao tratar publicação (com migration para as antigas) e a tela de integrações pedindo contas a quem não tem acesso financeiro.

Em 13/11/2026, a partir dos artigos da central de ajuda, as preferências de Meu perfil › Notificações passaram a valer: **Tarefas atrasadas** tem chave própria (`overdueTasks`, antes o aviso diário seguia `tasks`) e o e-mail do resumo só sai para quem escolhe (`NotificationPrefs::EMAIL_OPT_IN_KEYS`, como `movements`); **Financeiro** (`financial`) desliga os avisos de fatura vencida (`BillsService`) e de honorário de êxito a cobrar no encerramento do processo (`MattersService::createAlerts`, novo `prefKey`), pelo filtro `AlertsService::withInApp` dos avisos gravados em lote; o aviso do certificado da Efí, marcado como importante, continua chegando aos administradores; **Comentários nas atividades** ganhou a opção na tela (a chave `comments` já era respeitada). A opção "Processos baixados na justiça" (`archived`) saiu da tela: não existe aviso de processo baixado.

- **Aviso de processo baixado (13/11/2026, para decisão).** *Comportamento atual:* não há detecção de baixa ou arquivamento definitivo nos andamentos; a preferência `archived` existia só na tela e foi retirada. *Próximo passo:* o responsável decide se vale criar o aviso (regra de quais movimentos contam como baixa, por tribunal) e, com ele, devolver a opção.

## E-mails dos avisos com o conteúdo completo (17/11/2026)

A pedido do responsável, os e-mails dos avisos deixaram de ser só um convite para abrir as notificações ("Há uma atualização para você no Orvya") e passaram a reproduzir a notificação e o registro inteiro. Montagem em `Modules/Alerts/AlertMail.php`, chamado por `AlertsService::createNotifications`; peças visuais em `MailTemplates` (`mailNotification`, `mailHeading`, `mailEntries`, `mailDetailsHtml`, `mailLongText`).

- **Assunto e prévia:** o título do aviso, com o título do processo nos andamentos e na publicação única (`2 novos andamentos recebidos · Maria x Banco — Orvya`); a prévia e a frase do destaque trazem o vínculo ou o texto. O título do destaque continua o da categoria (`MAIL_ALERT_TITLES`).
- **Mensagem:** o cartão da notificação como no sino (título, vínculo, texto, categoria e hora) e, por tipo: os andamentos inteiros, do mais recente (data e instância, título em negrito, texto, "Movimentado por" e a audiência de `CourtHearings::detectCourtHearing`); as publicações da importação (`publicationIds`: data, diário, CNJ, processo visível e texto, como `publicationText` da tela); os detalhes e as observações da atividade (`activityId`); a lista das atrasadas (`overdueBefore`, até 30). O botão abre o destino do aviso (`link`), com rótulo por tipo (**Ver andamentos**, **Ver publicações**, **Abrir prazo**…).
- **Resumo diário (`alerts.dailyDigest`):** cada compromisso com horário, tipo, título, processo ou atendimento, responsável, envolvidos, local, fórum, sala virtual e observações. Compromisso que a pessoa não vê na Agenda continua contado, como "Compromisso em processo restrito", sem os detalhes. Ampliado no mesmo dia: ver "E-mails diários da agenda (17/11/2026)".
- **Permissões:** o conteúdo é lido uma vez por aviso, na conexão da transação em andamento (`prepare`), e montado por destinatário (`render`). Processo da publicação só aparece se visível (`visibleMatterWhere`); colaborador (sem `publications.access`) recebe só o cartão; atrasadas e resumo filtram por `visibleActivityWhere`.
- **Conferência no envio:** todo e-mail de aviso leva `authorization`. `MailService::authorizedRecipient` cancela (`CANCELED`) quando o vínculo deixou de estar ativo, o e-mail foi desligado na preferência ou, com `activityId`, a atividade deixou de ser visível. Para andamentos (`matterId`) a regra anterior continua, inclusive o escritório em dia.
- **Texto longo:** acima de `MailTemplates::COLLAPSE_AFTER` (700 caracteres), `<details>` com o trecho de 420 caracteres e "Ver mais"/"Ver menos" no `<summary>`, mostrados por um bloco `<style>` próprio (o Gmail descarta o bloco inteiro quando estranha uma regra). Gmail, Outlook e Yahoo trocam ou removem as tags e mostram o texto inteiro, sem o trecho repetido (os rótulos têm `display:none` inline e o Outlook para Windows nem recebe o `<summary>`). A alternativa em texto puro descarta o `<summary>`.
- **Tamanho:** até 70 KB de HTML no conteúdo variável (o Gmail corta a mensagem a partir de 102 KB), 20 andamentos ou publicações por e-mail; o texto que passa disso é resumido, com o aviso, e os registros que ficam de fora são contados.
- **Falha na montagem:** sai o e-mail anterior (`AlertMail::fallback`) e o aviso no sino não é afetado; a transação de quem notificou (a coleta de andamentos) não é desfeita.
- **Ícone:** `mailTemplate` passou a achar o ícone do aviso com o modelo em minúsculas (`alert.movement`): antes, todos os avisos saíam com o ícone genérico de notificação.
- **Nota de sigilo:** os e-mails de aviso e o resumo diário trazem no quadro de nota `MailTemplates::CONFIDENTIAL_NOTE`.

Testes em `AlertMailTest.php` (andamentos, atividade, publicações e colaborador, tamanho máximo, atrasadas, resumo diário, conferência no envio e o recolhimento); `ActivitiesIsolationTest` e `AlertsTest` passaram a conferir o conteúdo no e-mail de quem tem acesso.

- **E-mail das publicações capturadas do DJEN (17/11/2026, para decisão).** *Comportamento atual:* a captura (`publication-capture.service.ts`, no engine) cria o aviso sem `email`, como no original; só a importação manual envia e-mail, embora a preferência **Publicações** venha ligada para e-mail. *Próximo passo:* o responsável decide se a captura passa a enviar (o e-mail já sairia com as publicações inteiras, passando os ids das novas no aviso).

## E-mails diários da agenda (17/11/2026)

A pedido do responsável, o resumo da manhã passou a sair às 7h com cada atividade completa, e foi criado o relatório do fim do dia. Os dois saem por `ActivityJobsService::dailyAgenda` e são montados em `AlertMail::dailyDigest` e `AlertMail::dailyReport`, no layout padrão (`MailTemplates::mailTemplate`, modelos `alerts.dailyDigest` e `alerts.dailyReport`).

- **Destinatários:** o responsável (ou os membros da equipe responsável) e os envolvidos, com vínculo ativo; um e-mail por pessoa e escritório, com a chave da outbox por dia (`digest:` ou `report:` + dia, escritório e pessoa). Todo e-mail leva `authorization` com o `userId`: no envio, `MailService::authorizedRecipient` cancela o de quem perdeu o vínculo.
- **Frequência:** `notificationPrefs.dailyDigest` e `notificationPrefs.dailyReport` (`EVERY_DAY`, `BUSINESS_DAYS` ou `NONE`), independentes, com `BUSINESS_DAYS` por padrão (`AuthService::defaultPreferences` e a falta da chave), que pula fins de semana e feriados nacionais. Meu perfil › Notificações tem uma linha para cada um.
- **Compromissos do dia (`0 7 * * *`):** as atividades em aberto com `dueDate` de hoje, na ordem da Agenda (dia inteiro, sem horário e por horário, depois o título), sem registros.
- **Relatório do dia (`0 19 * * *`):** as atividades com `dueDate` de hoje em qualquer situação e, depois, as de outros dias (ou sem data) concluídas hoje, pela hora da conclusão. Quadro com as contagens e três seções pela situação (`AlertMail::REPORT_SECTIONS`): **Cumpridas** (`DONE`), **Não cumpridas** (`CANCELED`) e **Pendentes** (`OPEN`); seção vazia mostra o aviso próprio. As seções dividem o mesmo limite de 70 KB. Assunto `Relatório do dia dd/mm/aaaa — Orvya` e prévia com as contagens.
- **Cada atividade (`AlertMail::agendaEntries`):** tipo e horário, título, responsável, envolvidos, prioridade, processo ou atendimento, atividade principal (só se a pessoa também a vê), local, fórum, sala virtual, alerta, autor, **Observações**, checklists com o progresso e os itens; no relatório, primeiro **Concluída em** (data, hora e quem concluiu) e, depois das observações, **Resultado** ou **Motivo do cancelamento**. A de outro dia mostra a data no lugar do horário; a que a pessoa não vê na Agenda aparece só com o tipo e o horário. O quadro CRM e a repetição, que a página também mostra, ficaram de fora: quase toda atividade está na coluna "A Fazer" do quadro padrão e a linha só repetiria isso.
- **Fuso:** os horários seguem `UserPreference.timezone`, como a Agenda (`AlertMail::zone`); o rótulo é "horário de Brasília" quando o relógio coincide com o de Brasília e, senão, a cidade do fuso ("horário de Manaus"). O dia do e-mail continua o de Brasília, como o `dueDate`.

Testes em `DailyAgendaMailTest.php` (horários dos crons, atividade completa, atividade principal oculta, fuso do perfil, as três seções, a de outro dia concluída hoje, seções vazias e singular, preferências independentes e dias úteis); `ProfilePage.test.tsx` confere as duas linhas da tela e a gravação da frequência do relatório.

## Arquivos fora do escopo

- `app/Core/Support/Reports.php`: `fmtDateTime` passou de `d/m/y, H:i` para `d/m/Y, H:i` (o original imprime `08/10/2026, 16:02`).
