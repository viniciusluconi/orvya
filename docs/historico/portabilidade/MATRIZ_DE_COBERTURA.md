# Matriz de cobertura

Gerada por `scripts/tools/coverage.mjs`: compara as rotas e jobs do código original com os registrados no Laravel. Estados: não iniciado, em implementação, implementado, validado ou bloqueado. "Validado" depende de testes executados e é definido em `docs/historico/portabilidade/inventario/estados.json`.

**Removido:** acquisition (8 rotas), assistant (56 rotas), ops (74 rotas), signatures (26 rotas), rotas avulsas em office (3), search-api (1), superadmin (19) e 17 models; não entram nos totais.

**Rotas:** 622 de 622 presentes; 2 com divergência de autorização ou status. **Jobs:** 51 de 51 registrados. **Models:** 109 de 109 gerados.

| Módulo | Rotas originais | Presentes | Divergências | Estado |
| --- | ---: | ---: | ---: | --- |
| acquisition | 8 | 0 | 0 | removido (decisão do usuário) |
| activities | 41 | 41 | 0 | implementado |
| alerts | 14 | 14 | 0 | implementado |
| asaas | 54 | 54 | 0 | implementado |
| assistant | 56 | 0 | 0 | removido (decisão do usuário) |
| auth | 26 | 26 | 1 | em implementação |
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
| superadmin | 86 | 86 | 1 | em implementação |
| workflows | 7 | 7 | 0 | implementado |
| workspace | 6 | 6 | 0 | implementado |

## Rotas ausentes (0)

Nenhum.

## Divergências de autorização ou status (2)

- `POST /auth/forgot-password: status: 204 → 200`
- `GET /superadmin/system: platform: "platform.read" → "platform.ops.read"`

## Rotas sem correspondente no original (117)

- `POST /auth/phone/code → Auth\AuthController@phoneCode`
- `POST /auth/phone/verify → Auth\AuthController@phoneVerify`
- `POST /auth/reset-password/code → Auth\AuthController@resetWithCode`
- `POST /webhooks/smsmais → Auth\SmsWebhookController@delivery`
- `GET /events/authorize → Alerts\RealtimeController@authorize`
- `POST /internal/realtime/check → Alerts\RealtimeController@check`
- `GET /superadmin/accounts/stats → Superadmin\TenantsAdminController@stats`
- `POST /superadmin/tenants/bulk → Superadmin\TenantsAdminController@bulk`
- `POST /superadmin/users/bulk → Superadmin\UsersAdminController@bulk`
- `GET /superadmin/integrations/overview → Superadmin\PlatformAdminController@integrationsOverview`
- `PUT /superadmin/integrations/google/enabled → Superadmin\PlatformAdminController@googleEnabled`
- `PUT /superadmin/integrations/sms/enabled → Superadmin\PlatformAdminController@smsEnabled`
- `PUT /superadmin/integrations/sms → Superadmin\PlatformAdminController@saveSms`
- `DELETE /superadmin/integrations/sms → Superadmin\PlatformAdminController@removeSms`
- `POST /superadmin/integrations/sms/test → Superadmin\PlatformAdminController@testSms`
- `GET /superadmin/features → Superadmin\PlatformAdminController@features`
- `GET /superadmin/features/tenants/{tenantId} → Superadmin\PlatformAdminController@tenantFeatures`
- `GET /superadmin/audit-logs/stats → Superadmin\PlatformAdminController@auditStats`
- `GET /superadmin/system/resources → Superadmin\System\SystemController@resources`
- `POST /superadmin/system/actions/{action} → Superadmin\System\SystemController@action`
- `DELETE /superadmin/system/errors → Superadmin\System\SystemController@clearErrors`
- `POST /superadmin/system/releases → Superadmin\System\SystemController@release`
- `GET /superadmin/system/releases/status → Superadmin\System\SystemController@releaseStatus`
- `POST /superadmin/system/releases/notes → Superadmin\System\SystemController@releaseNotes`
- `GET /superadmin/system/releases/notes/{id} → Superadmin\System\SystemController@releaseNotesTask`
- `POST /superadmin/system/releases/{id}/cancel → Superadmin\System\SystemController@cancelRelease`
- `GET /superadmin/system/vps → Superadmin\System\SystemController@vps`
- `POST /superadmin/system/vps/hostname → Superadmin\System\SystemController@hostname`
- `POST /superadmin/system/vps/dns → Superadmin\System\SystemController@dns`
- `GET /superadmin/integrations/smtp/messages → Superadmin\PlatformAdminController@mail`
- `POST /superadmin/integrations/smtp/messages/{id}/retry → Superadmin\PlatformAdminController@retryMail`
- `POST /subscription/invoices/{id}/card → Subscription\SubscriptionController@payWithCard`
- `GET /superadmin/billing/summary → Subscription\BillingAdminController@summary`
- `GET /financial/charges/contacts/{contactId} → Asaas\TenantChargesController@byContact`
- `GET /financial/charges/{id}/contact → Asaas\TenantChargesController@contactCandidates`
- `POST /financial/charges/{id}/contact → Asaas\TenantChargesController@linkContact`
- `POST /financial/charges/{id}/contact/new → Asaas\TenantChargesController@createContact`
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
- `GET /odsign/connection → Odsign\OdsignController@connection`
- `PUT /odsign/connection → Odsign\OdsignController@saveConnection`
- `POST /odsign/connection/test → Odsign\OdsignController@testConnection`
- `POST /odsign/connection/webhook-url → Odsign\OdsignController@rotateWebhook`
- `DELETE /odsign/connection → Odsign\OdsignController@disconnect`
- `GET /odsign/envelopes → Odsign\OdsignController@list`
- `GET /odsign/envelopes/counts → Odsign\OdsignController@counts`
- `GET /odsign/envelopes/export → Odsign\OdsignController@export`
- `POST /odsign/envelopes → Odsign\OdsignController@create`
- `POST /odsign/sync → Odsign\OdsignController@sync`
- `GET /odsign/envelopes/{id} → Odsign\OdsignController@get`
- `PATCH /odsign/envelopes/{id} → Odsign\OdsignController@link`
- `POST /odsign/envelopes/{id}/send → Odsign\OdsignController@send`
- `POST /odsign/envelopes/{id}/resend → Odsign\OdsignController@resend`
- `POST /odsign/envelopes/{id}/void → Odsign\OdsignController@void`
- `DELETE /odsign/envelopes/{id} → Odsign\OdsignController@remove`
- `POST /odsign/envelopes/{id}/restore → Odsign\OdsignController@restore`
- `GET /odsign/envelopes/{id}/events → Odsign\OdsignController@events`
- `GET /odsign/envelopes/{id}/documents/{kind} → Odsign\OdsignController@download`
- `POST /odsign/envelopes/{id}/archive → Odsign\OdsignController@archive`
- `POST /webhooks/odsign/tenant/{tenantId}/{token} → Odsign\OdsignWebhooksController@receive`
- `GET /superadmin/support/conversations → Support\SupportController@list`
- `GET /superadmin/support/conversations/counts → Support\SupportController@counts`
- `POST /superadmin/support/conversations → Support\SupportController@start`
- `GET /superadmin/support/conversations/{id} → Support\SupportController@show`
- `POST /superadmin/support/conversations/{id}/messages → Support\SupportController@send`
- `POST /superadmin/support/conversations/{id}/files → Support\SupportController@sendFile`
- `GET /superadmin/support/conversations/{id}/files/{item} → Support\SupportController@file`
- `GET /superadmin/support/conversations/{id}/templates → Support\SupportController@templates`
- `POST /superadmin/support/conversations/{id}/templates → Support\SupportController@sendTemplate`
- `POST /superadmin/support/conversations/{id}/take → Support\SupportController@take`
- `POST /superadmin/support/conversations/{id}/release → Support\SupportController@release`
- `POST /superadmin/support/conversations/{id}/close → Support\SupportController@close`
- `PUT /superadmin/support/conversations/{id}/contact → Support\SupportController@contact`
- `POST /superadmin/support/conversations/{id}/typing → Support\SupportController@typing`
- `GET /superadmin/support/contacts → Support\SupportController@contactsList`
- `DELETE /superadmin/support/contacts/{id} → Support\SupportController@deleteContact`
- `GET /superadmin/support/quick-replies → Support\SupportController@quickReplies`
- `PUT /superadmin/support/quick-replies → Support\SupportController@saveQuickReplies`
- `GET /superadmin/support/settings → Support\SupportController@settingsView`
- `PUT /superadmin/support/settings → Support\SupportController@saveSettings`
- `GET /superadmin/support/assistant → Support\SupportController@assistantView`
- `PUT /superadmin/support/assistant → Support\SupportController@saveAssistant`
- `GET /superadmin/integrations/whatsapp → WhatsApp\WhatsAppIntegrationController@get`
- `PUT /superadmin/integrations/whatsapp → WhatsApp\WhatsAppIntegrationController@save`
- `DELETE /superadmin/integrations/whatsapp → WhatsApp\WhatsAppIntegrationController@remove`
- `PUT /superadmin/integrations/whatsapp/enabled → WhatsApp\WhatsAppIntegrationController@enabled`
- `POST /superadmin/integrations/whatsapp/test → WhatsApp\WhatsAppIntegrationController@test`
- `POST /superadmin/integrations/whatsapp/verify-token → WhatsApp\WhatsAppIntegrationController@verifyToken`
- `GET /superadmin/integrations/whatsapp/overview → WhatsApp\WhatsAppIntegrationController@overview`
- `POST /superadmin/integrations/whatsapp/refresh → WhatsApp\WhatsAppIntegrationController@refresh`
- `POST /superadmin/integrations/whatsapp/webhook → WhatsApp\WhatsAppIntegrationController@webhook`
- `POST /superadmin/integrations/whatsapp/numbers/{id}/use → WhatsApp\WhatsAppIntegrationController@useNumber`
- `POST /superadmin/integrations/whatsapp/numbers/{id}/register → WhatsApp\WhatsAppIntegrationController@registerNumber`
- `GET /superadmin/integrations/whatsapp/templates → WhatsApp\WhatsAppIntegrationController@templates`
- `POST /superadmin/integrations/whatsapp/templates → WhatsApp\WhatsAppIntegrationController@createTemplate`
- `POST /superadmin/integrations/whatsapp/templates/sync → WhatsApp\WhatsAppIntegrationController@syncTemplates`
- `POST /superadmin/integrations/whatsapp/templates/recommended → WhatsApp\WhatsAppIntegrationController@recommended`
- `PUT /superadmin/integrations/whatsapp/templates/{id} → WhatsApp\WhatsAppIntegrationController@updateTemplate`
- `DELETE /superadmin/integrations/whatsapp/templates/{id} → WhatsApp\WhatsAppIntegrationController@deleteTemplate`
- `GET /webhooks/whatsapp → WhatsApp\WhatsAppWebhookController@verify`
- `POST /webhooks/whatsapp → WhatsApp\WhatsAppWebhookController@receive`

## Jobs ausentes ou com agendamento diferente (0)

Nenhum.

## Models sem classe (0)

Nenhum.
