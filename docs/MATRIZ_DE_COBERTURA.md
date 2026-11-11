# Matriz de cobertura

Gerada por `scripts/tools/coverage.mjs`: compara as rotas e jobs do código original com os registrados no Laravel. Estados: não iniciado, em implementação, implementado, validado ou bloqueado. "Validado" depende de testes executados e é definido em `docs/inventario/estados.json`.

**Removido:** acquisition (8 rotas), assistant (56 rotas), ops (74 rotas), signatures (26 rotas), rotas avulsas em office (3), search-api (1), superadmin (20) e 17 models; não entram nos totais.

**Rotas:** 621 de 621 presentes; 0 com divergência de autorização ou status. **Jobs:** 51 de 51 registrados. **Models:** 109 de 109 gerados.

| Módulo | Rotas originais | Presentes | Divergências | Estado |
| --- | ---: | ---: | ---: | --- |
| acquisition | 8 | 0 | 0 | removido (decisão do usuário) |
| activities | 41 | 41 | 0 | implementado |
| alerts | 14 | 14 | 0 | implementado |
| asaas | 54 | 54 | 0 | implementado |
| assistant | 56 | 0 | 0 | removido (decisão do usuário) |
| auth | 26 | 26 | 0 | implementado |
| billing | 14 | 14 | 0 | implementado |
| calculations | 18 | 18 | 0 | implementado |
| consultations | 12 | 12 | 0 | implementado |
| contacts | 14 | 14 | 0 | implementado |
| coupons | 5 | 5 | 0 | implementado |
| dashboards | 5 | 5 | 0 | implementado |
| documents | 29 | 29 | 0 | implementado |
| efi | 11 | 11 | 0 | implementado |
| financial | 39 | 39 | 0 | implementado |
| health | 5 | 5 | 0 | implementado |
| ical | 1 | 1 | 0 | implementado |
| install | 7 | 7 | 0 | implementado |
| kanban | 8 | 8 | 0 | implementado |
| matters | 45 | 45 | 0 | implementado |
| me | 14 | 14 | 0 | implementado |
| monitors | 14 | 14 | 0 | implementado |
| office | 23 | 23 | 0 | implementado |
| ops | 74 | 0 | 0 | removido (decisão do usuário: o Super Admin não administra infraestrutura; servidores, Docker, terminal e alertas saíram em 11/2026) |
| plans | 12 | 12 | 0 | implementado |
| portal | 8 | 8 | 0 | implementado |
| publications | 14 | 14 | 0 | implementado |
| reports | 3 | 3 | 0 | implementado |
| search | 5 | 5 | 0 | implementado |
| search-api | 24 | 24 | 0 | implementado |
| signatures | 26 | 0 | 0 | removido (decisão do usuário: assinatura digital descontinuada; dados em arquivo_descontinuado) |
| subscription | 58 | 58 | 0 | implementado |
| superadmin | 85 | 85 | 0 | implementado |
| workflows | 7 | 7 | 0 | implementado |
| workspace | 6 | 6 | 0 | implementado |

## Rotas ausentes (0)

Nenhum.

## Divergências de autorização ou status (0)

Nenhum.

## Rotas sem correspondente no original (31)

- `GET /events/authorize → Alerts\RealtimeController@authorize`
- `POST /internal/realtime/check → Alerts\RealtimeController@check`
- `GET /superadmin/accounts/stats → Superadmin\TenantsAdminController@stats`
- `POST /superadmin/tenants/bulk → Superadmin\TenantsAdminController@bulk`
- `POST /superadmin/users/bulk → Superadmin\UsersAdminController@bulk`
- `GET /superadmin/integrations/overview → Superadmin\PlatformAdminController@integrationsOverview`
- `PUT /superadmin/integrations/google/enabled → Superadmin\PlatformAdminController@googleEnabled`
- `GET /superadmin/features → Superadmin\PlatformAdminController@features`
- `GET /superadmin/features/tenants/{tenantId} → Superadmin\PlatformAdminController@tenantFeatures`
- `GET /superadmin/audit-logs/stats → Superadmin\PlatformAdminController@auditStats`
- `GET /superadmin/integrations/smtp/messages → Superadmin\PlatformAdminController@mail`
- `POST /superadmin/integrations/smtp/messages/{id}/retry → Superadmin\PlatformAdminController@retryMail`
- `GET /superadmin/billing/summary → Subscription\BillingAdminController@summary`
- `GET /superadmin/reviews/catalog → Reviews\ReviewsController@catalog`
- `GET /superadmin/reviews → Reviews\ReviewsController@list`
- `POST /superadmin/reviews → Reviews\ReviewsController@start`
- `GET /superadmin/reviews/{id} → Reviews\ReviewsController@detail`
- `GET /superadmin/reviews/{id}/diff → Reviews\ReviewsController@diff`
- `POST /superadmin/reviews/{id}/cancel → Reviews\ReviewsController@cancel`
- `GET /superadmin/integrations/anthropic → Reviews\AiIntegrationsController@anthropic`
- `PUT /superadmin/integrations/anthropic → Reviews\AiIntegrationsController@saveAnthropic`
- `DELETE /superadmin/integrations/anthropic → Reviews\AiIntegrationsController@removeAnthropic`
- `PUT /superadmin/integrations/anthropic/enabled → Reviews\AiIntegrationsController@anthropicEnabled`
- `POST /superadmin/integrations/anthropic/test → Reviews\AiIntegrationsController@testAnthropic`
- `GET /superadmin/integrations/github → Reviews\AiIntegrationsController@github`
- `PUT /superadmin/integrations/github → Reviews\AiIntegrationsController@saveGitHub`
- `DELETE /superadmin/integrations/github → Reviews\AiIntegrationsController@removeGitHub`
- `PUT /superadmin/integrations/github/enabled → Reviews\AiIntegrationsController@githubEnabled`
- `POST /superadmin/integrations/github/test → Reviews\AiIntegrationsController@testGitHub`
- `POST /superadmin/integrations/github/tasks → Reviews\AiIntegrationsController@createTask`
- `GET /superadmin/integrations/github/tasks/{id} → Reviews\AiIntegrationsController@task`

## Jobs ausentes ou com agendamento diferente (0)

Nenhum.

## Models sem classe (0)

Nenhum.
