# Monitoramento processual, gateway de buscas e portal do cliente

## Origem e destino

| Original (`apps/api/src`, `packages/shared`) | Laravel (`backend/app/Modules`) |
| --- | --- |
| `modules/monitors/monitors.controller.ts` | `Monitors/MonitorsController.php`, `Monitors/routes.php` |
| `modules/monitors/monitors.service.ts` (jobs e crons no construtor) | `Monitors/MonitorsService.php`, `Monitors/MonitorsModule.php` |
| `modules/monitors/monitoring-schedule.ts`, `engine/lib/dates.ts` (`nextDayStart`, `dateKeyInTimezone`) | `Monitors/MonitoringSchedule.php` |
| `modules/matters/automatic-movements.ts` na transação administrativa da coleta | `Matters/AutomaticMovements::persistCourtMovements(..., 'admin')` |
| `packages/shared/src/schemas/lawsuit-search.ts` | `Monitors/Schemas.php` |
| `modules/search-api/search-api.controller.ts` | `SearchApi/SearchApiController.php`, `SearchApi/SearchCatalogController.php`, `SearchApi/routes.php` |
| `modules/search-api/search-api.service.ts` | `SearchApi/SearchApiService.php` (gateway de `/v1/court/admin/<método>`) |
| crons de `search-api.service.ts` e `publication-capture.service.ts` | `SearchApi/SearchApiModule.php`, `SearchApi/SearchApiJobs.php` (`/v1/court/jobs/<nome>`) |
| `engine/lib/process-search/catalog.ts` (`validateModalityParameters`, `cnjAccepted`) | `SearchApi/ModalityParameters.php` |
| `packages/shared/src/schemas/search-api.ts`; apelidos `captchaSettingsSchema`, `publicCourtSettingsSchema`, `courtAccountSchema` | `SearchApi/Schemas.php` |
| `modules/portal/portal.controller.ts`, `portal.service.ts` | `Portal/PortalController.php`, `Portal/PortalService.php`, `Portal/routes.php` |
| `packages/shared/src/schemas/portal.ts` | `Portal/Schemas.php` |

## Rotas

- `lawsuit-monitors`: 14 rotas de `MonitorsController` e `GET lawsuit-monitors/catalog`.
- `superadmin/api-buscas`: 24 rotas, com `#[RequirePlatformAreas('OPERATIONS')]` na classe; `availability` usa a área `PLATFORM`, como no original.
- `portal`: 8 rotas `#[PortalRoute]`.

Contagem por `artisan route:list`, resultado na seção Testes.

Jobs e crons (opções iguais às do original): `monitors.search` (`monitor-search-<id>-<tentativa>`, 5 tentativas, exponencial 10 s), `monitors.import` (1 tentativa), `monitors.auto-import` (`monitor-auto-<id>-<tentativa>-<índice>`, 5 tentativas, exponencial 10 s), `monitors.collect` (`monitor-collect-<id>`, 1 tentativa, removido ao terminar), `monitors.auto-import.recover`, `monitors.search.recover`, `monitors.sync` (`* * * * *`), `monitors.oab.weekly` (`0 5 * * 0`), e os oito `searchApi.*` com os padrões do README do engine.

`searchApi.datajud.enrich` aplica no Laravel as mesmas guardas de `enrichDatajud` (integração ligada e com chave, escritórios ativos com monitoramento) e chama `PlanLimitsService::monitoringQuota` para cada escritório antes de chamar o engine.

`searchApi.publications` (`SearchApiJobs::capturePublications`, desde 11/11/2026) grava a situação de cada pesquisa em diários: o engine devolve `synced` e `failed`; as que falharam ficam com `PublicationSearch.lastError`/`lastErrorAt` (aviso e selo "Falha na captura" em Configurar publicações) e as lidas voltam ao normal. Sem resposta do engine, todas as pesquisas que a rodada leria (ativas e fora da carência de 48 h) ficam marcadas e o erro segue para a fila. A falha não avança `lastSyncAt`: o período é lido de novo na rodada seguinte (com a releitura de 7 dias), sem perder publicações.

## Publicações: regras do servidor

- **Limite de nomes** (`publicationNames`): cadastro e ativação de pesquisa conferem o limite e gravam na mesma transação, sob `pg_advisory_xact_lock("<tenantId>:publication-names")` (`PublicationsService::withNamesLock`). Pedidos simultâneos no limite: um passa, o outro recebe 402 `PLAN_LIMIT_REACHED` (`PublicationsConcorrenciaTest`). Pesquisa inativa não ocupa vaga. O downgrade acima do limite é recusado em `SubscriptionService::limitExcess`.
- **Abrangência por estado** (`ONE_STATE`, `MANY_STATES`): o DJEN é consultado nos tribunais dos estados escolhidos e nos superiores (STJ, TST, TSE, STM; o STF não é consultado no DJEN), como a tela informa.
- **Destinatários**: só membros ativos e que não são do portal. Ao salvar a pesquisa, a tela tira quem não está mais ativo (não aparece entre as opções e o servidor o recusaria).

## Critérios de conclusão

- Mesmos caminhos, flags e validações: coberto por `SearchApiGatewayTest` (todas as rotas e métodos do engine) e `MonitorsTest`.
- Busca, importação, lote, pausa, nova tentativa, coleta e cota: `MonitorsTest` com o provedor fictício.
- Portal restrito ao contato da sessão e sessão APP/PORTAL isoladas: `PortalTest`.
- Nenhuma chamada externa: `Http::fake` em todos os testes que tocam o engine.

## Testes executados

Resultado real, um arquivo por vez (`php artisan test tests/Feature/<Arquivo>.php`), em 09/11/2026:

| Arquivo | Resultado |
| --- | --- |
| `tests/Feature/MonitorsTest.php` | 27 aprovados, 150 asserções |
| `tests/Feature/SearchApiGatewayTest.php` | 11 aprovados, 149 asserções |
| `tests/Feature/PortalTest.php` | 4 aprovados, 27 asserções |

`artisan route:list`: `lawsuit-monitors` 15, `superadmin/api-buscas` 24, `portal` 8.

Em 11/11/2026 (revisão de integridade, `docs/modulos/revisoes/monitoramento.md`): `SearchApiGatewayTest` 12 aprovados, 154 asserções; `PublicationsTest` 17 e `PublicationsConcorrenciaTest` 2 (19 aprovados, 290 asserções); suíte completa do backend com 1240 aprovados.

## Divergências e limites

1. **Andamentos da coleta na conexão admin.** Resolvido: `Matters/AutomaticMovements::persistCourtMovements` recebe `$connection` (padrão `pgsql`), e a coleta chama com `'admin'` (`MonitorsService.php`), no mesmo commit de andamentos, alerta, e-mail e watermark. A cópia `AdminCourtMovements.php` não existe mais.
2. **Catálogo vem do engine.** `modalityById` e `modalityWithAvailability` leem `/v1/court/admin/catalog`, com 60 s de cache (prazo igual ao original). O catálogo depende de `courts.ts` (1512 linhas), que não foi portado. Sem engine, criar busca por OAB, modalidade ou `COURT_SELECTION` por OAB falha com o erro do engine; a busca por CNJ não usa o catálogo. Na listagem, se o engine falhar, o rótulo de uma busca `MODALITY` cai para "Fonte específica" em vez de derrubar a tela.
3. **`assertActive` depende do provedor.** Com o provedor real vai como `{ lawsuitMonitorId, attempt }` (conferido pelo engine a cada etapa); com o fictício, como função, porque ele só aceita função.
4. **Auditoria e limite de taxa do painel** (`searchApi.*`, `sensitive()`) ocorrem no engine, conforme o README; o gateway não os duplica.
5. **Comandos operacionais.** `requestMonitoringRound` e `recoverMovementAlerts` têm os comandos do CLI original em `php artisan orvya:cli monitoring:verify | monitoring:round [tenantId] [--apply] | monitoring:recover-alerts <datas> [--apply]` (`Core/Console/MaintenanceCommands.php`). Conferidos no demo em 10/11/2026: `verify` e as simulações sem `--apply` respondem. Sem teste automatizado (ver pendências).
6. **`Schemas::publicCourtSettingsSchema`**: o `Z::preprocess` entrega `null` para campo ausente, então a conversão de `''` em `null` de `captchaDailyBudgetUsd` foi feita no objeto, para não apagar o orçamento quando o campo não é enviado.
7. **Rota do catálogo.** `SearchApi` carrega depois de `Monitors`, então `GET lawsuit-monitors/{id}` recusa `catalog` por expressão regular.
8. **Job adicional:** `monitors.import` não constava da lista do pedido, mas existe no original e foi registrado, pois `import-batch` depende dele.

## Casos do original não portados

- Concorrência real com barreira de banco: `monitor-import-concurrency` e "serializa ativações concorrentes" (`monitoring-quota`) passaram a ter equivalente em 10/11/2026, `MonitorsConcorrenciaTest` (dois processos, conferência em `pg_locks`; §14 da revisão funcional).
- Casos de `search-api.api.test.ts` que validam o comportamento interno do engine (cifragem, DataJud pelo transporte real, lista diária, fallback do conector): pertencem ao `services/engine` e não foram exercitados aqui.
- `monitor-cancellation` com servidor HTTP intermediário: coberto só em parte, por pausa e descarte de geração.
- Demais casos de `monitoring-quota` (redução de capacidade, instâncias com o mesmo CNJ, reativação), que testam `PlanLimitsService`, de outro módulo.
- Permissão `records.create`: todos os perfis a têm em `Permissions`, então a recusa não é alcançável com os perfis do helper.
- O caminho real pelo engine não foi testado de ponta a ponta: todas as chamadas foram simuladas com `Http::fake`.

## Pendências

Situação conferida em 10/11/2026. Resolvido e retirado: a cópia `AdminCourtMovements` e a falta dos comandos de CLI (divergências 1 e 5). Também retirados (§14 da revisão funcional): os testes dos comandos `monitoring:round` e `monitoring:recover-alerts`, com e sem `--apply` (`MonitorsCliTest`), e a concorrência real de importação e de ativação, com dois processos e conferência em `pg_locks` (`MonitorsConcorrenciaTest`).

- **Caminho real pelo engine sem teste de ponta a ponta.** *Risco:* depende de credenciais de tribunais, fora do escopo deste ambiente. *Próximo passo:* homologação com credenciais.
- **Releitura semanal por OAB (`monitors.oab.weekly`) sem estado visível de falha.** A falha só vai ao log; nada se perde, porque `lastSyncAt` não avança e a semana seguinte relê o período. *Próximo passo:* decidir onde mostrar (a busca já concluída não tem campo próprio para isso).
- **Ajuste de limite que vence** (`customLimits.publicationNames.expiresAt`) pode deixar mais pesquisas ativas que o plano; a captura não as corta. *Próximo passo:* regra de produto (desativar as excedentes ou só bloquear novas ativações, como hoje).
- **Escritório inadimplente para de receber andamentos e publicações (13/11/2026, para decisão).** *Comportamento atual:* com a assinatura `PAST_DUE` (fatura vencida, antes da suspensão no 15º dia), as rodadas, a sincronização e a coleta do monitoramento (`MonitorsService`: `requestMonitoringRound`, `syncAll`, `collectMonitoring`, gravação dos andamentos) e a captura de publicações do engine (`publication-capture.service.ts`) só aceitam `ACTIVE` e `TRIAL`, e o e-mail de andamento (`MailService`) também. O app continua aberto para edição e mostra só "Regularize para manter o acesso". *Risco:* prazo perdido por publicação não recebida enquanto o escritório ainda trabalha normalmente. *Próximo passo:* o responsável decide entre manter (pressão para regularizar; então avisar no banner e no e-mail de atraso que a coleta parou) ou incluir `PAST_DUE` nesses filtros até a suspensão.

