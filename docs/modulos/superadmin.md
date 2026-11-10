# Módulo Super Admin

## Origem → novo

| Original (`apps/api/src`) | Laravel (`backend/app`) |
| --- | --- |
| `modules/superadmin/superadmin.controller.ts` | `Modules/Superadmin/TenantsAdminController.php`, `ImpersonationController.php`, `UsersAdminController.php`, `PlatformAdminController.php` |
| `database.controller.ts` / `notices.controller.ts` | `DatabaseController.php` / `NoticesAdminController.php`, `NoticesController.php` |
| `tenants-admin.service.ts`, `users-admin.service.ts`, `impersonation.service.ts` | `TenantsAdminService.php`, `UsersAdminService.php`, `ImpersonationService.php` |
| `platform-config.service.ts`, `overview.service.ts`, `app-release.service.ts` | `PlatformConfigService.php`, `OverviewService.php`, `AppReleaseService.php` |
| `database.service.ts`, `database-probe.ts` | `DatabaseService.php`, `DatabaseProbe.php` |
| `notices.service.ts`, `retention.service.ts` | `NoticesService.php`, `RetentionService.php` |
| `superadmin.util.ts` (+ `toCsv/brDate/brDateTime/brNum` de invoices-admin) | `SuperadminUtil.php`, `ZipBuilder.php` |
| `superadmin.module.ts` (jobs/crons) | `SuperadminModule.php` |
| `packages/shared/src/schemas/superadmin.ts`, `database.ts`, `core/app-version.ts` | `Schemas.php` (planos ficam no módulo Plans) |
| `core/database-control.ts` | `Core/Database/DatabaseControl.php` |
| `core/database-runtime.service.ts` | `Core/Database/DatabaseRuntime.php` + `Core/Http/Middleware/DatabaseMaintenance.php` |

Jobs: `tenants.export`, `asaas.webhook.register`, `storage.copy`, `database.transfer`. Crons: `retention.purge` (`45 4 * * *`), `tenants.purge` (`0 5 * * *`), `exports.cleanup` (`*/15 * * * *`).

## Rotas

105 rotas do inventário (`file` em `modules/superadmin/`): Tenants 29, Impersonation 1, Users 14, Platform 47, Database 8, NoticesAdmin 4, Notices 2. Conferidas contra `docs/inventario/rotas.json` via `php artisan orvya:routes`: todas presentes com status, noTenant, allowReadOnly, allowImpersonationWrite, platform e platformAreas do inventário.

## Critérios

Mesmas rotas, flags, códigos de erro e mensagens; toda mutação via admin grava AuditLog; segredos (SMTP, S3, Google, Maps, Asaas) cifrados com `Crypto` no formato v1; cadastro de bancos no mesmo `connections.enc` cifrado em `DATABASE_CONTROL_DIR` (padrão `base_path('.data/database')`); 503 `DATABASE_MAINTENANCE` antes do guard, exceto `/superadmin/database/**` e GET `/auth/me`, `/auth/csrf`, `/healthz`, `/livez`, `/readyz`.

## Testes (resultado real, um arquivo por vez)

| Arquivo | Origem | Resultado |
| --- | --- | --- |
| `tests/Feature/SuperadminTest.php` | superadmin.api.test.ts | 13 passed (111 assertions) |
| `tests/Feature/SuperadminAccessTest.php` | superadmin-access + F07 e tarefa financeira de superadmin-review | 7 passed (101) |
| `tests/Feature/SuperadminOperationsTest.php` | superadmin-operations, retention.service.test, crons, ZIP | 9 passed (48) |
| `tests/Feature/DatabaseAdminTest.php` | database-admin.api.test.ts + formato do arquivo + bloqueio de cópia | 8 passed (40) |
| `tests/Feature/HealthTest.php` (de outro módulo, regressão do middleware) | — | 7 passed (34) |

Não portados: casos de `superadmin-review` e `superadmin-access` que exercitam rotas de Plans, Subscription, Invoices, Ops e Asaas (são desses módulos); `office-authorization.api.test.ts` testa só regras de escritório (processos, workflows, quadros), sem rota deste módulo; `database-restore.test`, `isolation.database`, `*-migration.database` testam infraestrutura de migração, não este módulo.

## Divergências

- **Assistant (removido por decisão do usuário):** sem o ramo `support` de `extendTrial` e sem rótulos `assistant.*` de auditoria (registros antigos aparecem pela própria chave). As tabelas do Assistant foram removidas do banco.
- **Modelos com `tenantId`:** o DMMF do Prisma foi substituído por `information_schema` (tabelas com coluna `tenantId`); a exportação usa o Model gerado da tabela (casts e datas ISO). Tabela sem Model é apagada no purge mas não exportada.
- **Barreira de escrita no banco e nos jobs** (`prisma.service` `$use` e `JobsService.checkDatabase` do original): portada em `Core/Database/PgConnection::assertDatabaseAvailable` (em manutenção, fora da drenagem, só leituras e escritas de `Session` e `AuditLog`; com a seleção de outra geração, nada passa) e em `JobsService::checkDatabase` (o job falha e é tentado de novo). Leituras cruas continuam liberadas, porque em SQL não há como separá-las das leituras de model. Coberta em `DatabaseAdminTest::test_barreira_na_conexao_e_nos_jobs_durante_a_troca`.
- **Processos residentes:** sem tick por processo na API (PHP-FPM). O worker marca presença e conclui a troca no evento `Looping` (inclusive com fila pausada) e sai com `exit(0)` quando a seleção muda, para o supervisor recarregar; a API conta requisições em andamento num contador Redis e é dispensada de `requiredRoles` (cada requisição carrega a seleção atual). Encerramento de streams SSE durante a manutenção não portado.
- **Controle ilegível:** rotas de status e `/superadmin/database` seguem passando (pedido do coordenador, para `/readyz` informar o estado); demais rotas recebem 503 `DATABASE_CONTROL_UNAVAILABLE`.
- **Boot:** sem Redis a verificação de volume perdido é ignorada (o original falharia o bootstrap). `connectionUrl` virou `connectionConfig` (array de conexão Laravel); diretório não recebe fsync.
- **Cópia de banco:** fora de `APP_ENV=production` o `pg_dump`/`pg_restore` só aceita servidores locais/rede interna (`DATABASE_COPY_BLOCKED`); nenhum teste executa as ferramentas (`Process::fake`). Prazo da cópia é verificado entre etapas (sem AbortSignal).
- **Fila:** `retry-failed` reenfileira e `clean-completed` apaga registros do `JobsService` (sem BullMQ); `failedJobs[].finishedOn` sai nulo.
- **`GET /superadmin/system`:** `version.node/nest/prisma` nulos; acrescidos `php` e `laravel`.
- **`GET /superadmin/integrations/charges/tenants`:** o inventário não traz `platform` (o `@R()` do original está separado do método por um comentário); seguido o inventário, então a rota exige sessão de escritório como qualquer rota sem atributo. Provável defeito do original, mantido.
- Dependências de outros módulos usadas pelo nome original (`AsaasService`, `MetricsService`, `OpsCliService`, `SubscriptionService`, `TenantLifecycleService`, `PlanLimitsService`, `TenantsService`, `ChargeProviderRegistry`): presentes no momento dos testes. `OpsAlertRule` é consultado com fallback nulo.

## Pendências

Situação conferida em 10/11/2026. Resolvido e retirado: a barreira de escrita no banco e nos jobs (portada; ver acima) e o controle ilegível, agora coberto em `DatabaseAdminTest` (arquivo corrompido, outra chave e volume perdido).

- **Troca e transferência de banco sem teste de ponta a ponta.** *Comportamento atual:* `transfer`/`runTransfer`, a cópia com `pg_dump`/`pg_restore`, a falha ou o prazo vencido mantendo a origem e `database.transfer.recover` só são exercitados com `Process::fake` ou por leitura de código. *Risco:* alto se houver regressão, porque é a operação que move os dados de produção. *Próximo passo:* teste com um segundo banco descartável no mesmo Postgres (como o `orvya_probe` usado nesta revisão) e as ferramentas reais, cobrindo troca, cópia, falha no meio e recuperação.
- **Edição de conexão, remoção de conexão inativa e certificado de CA** sem teste. *Risco:* médio. *Próximo passo:* casos em `DatabaseAdminTest`.
- **Encerramento dos streams SSE durante a manutenção** não portado (ver "Processos residentes"). *Comportamento atual:* com o relay `services/realtime`, as abas seguem conectadas ao Redis; a autorização no PHP passa pelo middleware de manutenção a cada heartbeat. *Risco:* baixo. *Próximo passo:* confirmar no relay que o 503 da checagem encerra o stream.
- **Resposta 503 do cadastro ilegível sem `requestId`.** *Comportamento atual:* o middleware responde `{ error: { code, message } }` sem o `requestId` das demais respostas de erro (e com o JSON escapando acentos). *Risco:* baixo (suporte sem o identificador para rastrear). *Próximo passo:* usar o renderizador de erros padrão no middleware.
