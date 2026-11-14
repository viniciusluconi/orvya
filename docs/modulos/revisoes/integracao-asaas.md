# Revisão: integração Asaas da plataforma

## O que a integração faz

Cobra as assinaturas dos escritórios pela conta Asaas da própria plataforma (parte A1 do doc 06): cria e atualiza o
cliente de cobrança de cada escritório, a assinatura recorrente e as faturas (`PlatformInvoice`), recebe os webhooks
de pagamento e de assinatura e concilia diariamente as faturas locais com as cobranças no Asaas. Sem chave, fora de
produção e com `ASAAS_SIMULATION_ENABLED`, tudo roda no gateway simulado (`SimulatedAsaasGateway`, ids `sim_…` no
Redis). As cobranças que cada escritório emite aos próprios clientes (A2, `TenantAsaasService`/`TenantChargesService`)
usam o mesmo cliente HTTP e o mesmo pipeline de webhooks, mas têm revisão própria.

## Pontos de entrada

- **Rotas públicas** (`backend/app/Modules/Asaas/routes.php`, `AsaasWebhooksController`, `#[PublicRoute]`,
  `#[SkipCsrf]`): `POST webhooks/asaas` e `POST webhooks/asaas/platform` (token `asaas-access-token`, allowlist de IP
  em `billing.webhookIps`).
- **Escritório** (`backend/app/Modules/Subscription/routes.php`, `SubscriptionController`,
  `#[RequireOffice('plan.manage')]`): `subscription`, `subscription/invoices` (+ `pix`, `boleto`, `card`),
  `subscription/checkout` (+ `preview`, `DELETE`), `change-plan`, `cancel`, `reactivate`, `undo-cancel`,
  `scheduled-change`, `billing-type`. Tela: `frontend/apps/web/src/modules/plan` (Plano, checkout e pagamento da fatura).
- **Super Admin, área Cobranças** (`BillingAdminController`, `#[RequirePlatformAreas('BILLING')]`, leitura
  `platform.read`, escrita `platform.billing.write`): `superadmin/subscriptions/*`, `superadmin/invoices/*` (emissão
  avulsa, reenvio, cancelamento, recebimento em dinheiro, estorno, vencimento, sincronização, simulação),
  `superadmin/dunning/*`, `superadmin/billing/reconciliation/*`, `superadmin/billing/webhook-events/*`,
  `superadmin/billing/asaas/webhook-status` e `remove-backoff`. Telas: `modules/superadmin/pages/billing`.
- **Super Admin, Integrações › Asaas** (`PlatformAdminController` + `PlatformConfigService`): `PUT/DELETE
  superadmin/integrations/asaas` (`platform.billing.write`), `POST …/asaas/test` (`platform.read`) e
  `POST …/asaas/webhook`. Telas: `modules/superadmin/pages/integrations` (`AsaasModal`, `tabs.tsx`).
- **Serviços e jobs**: `AsaasService` (credencial e gateway), `AsaasClient` (HTTP), `RealAsaasGateway`,
  `SimulatedAsaasGateway`, `WebhooksService` (`asaas.webhook.process`, `asaas.webhook.sweep`), `BillingEventsService`
  (processador `PLATFORM`), `SubscriptionService`, `InvoicesAdminService`, `ReconcileService` (`asaas.reconcile`,
  `asaas.reconcile.run`), `DunningService`, `MetricsService`, `InstallService` (teste da chave na instalação).

## Regras importantes

- **Credencial:** `ASAAS_API_KEY` no servidor > `billing.asaas` no painel (cifrada com `Crypto`, só os 4 últimos
  caracteres na tela) > simulado (só fora de produção e com a variável ligada) > `DISCONNECTED`. Com a chave no
  servidor, salvar ou remover pelo painel responde `409 SETTING_FROM_ENV`. A URL vem de `ASAAS_API_URL`; vazia, do
  prefixo da chave. Chave e URL de ambientes diferentes: `409 ASAAS_ENV_MISMATCH` antes de qualquer chamada.
- **Ambiente dos registros:** fatura de outro ambiente (`sim_…` × real) responde `409 BILLING_ENVIRONMENT_MISMATCH`
  nas ações sobre a cobrança. Cliente de outro ambiente é recriado na conta atual.
- **Webhook:** token comparado por `hash_equals` sobre o sha256 (`WebhooksService::tokenMatches`); sem token
  configurado, 401. Cada evento é um `WebhookEvent` único por `provider` + `externalId` (reentrega → `duplicate`, sem
  reprocessar); claim atômico, CAS por `attempts` + `lastAttemptAt`, 8 tentativas e varredura a cada 5 minutos. Guarda
  de ordem por precedência e `lastEventAt` (pagamento não regride para vencido nem cancelado; estorno parcial não
  diminui). Evento fora de `PLATFORM_WEBHOOK_EVENTS` é ignorado sem efeito.
- **Erros do Asaas:** viram `AppError` com código `ASAAS_*` e mensagem em português (`KNOWN_MESSAGES` ou a
  descrição do Asaas); a chave nunca entra em log (só o fingerprint), URL, mensagem ou resposta. Falha de rede ou 5xx
  em POST é "ambígua": a criação é conferida por `externalReference`, nunca repetida às cegas.
- **Isolamento:** `Subscription`, `PlatformInvoice`, `WebhookEvent`, `ReconciliationRun/Item` e `GlobalSetting` são
  tabelas de plataforma, fechadas para o `orvya_app` no `rls.sql` e lidas só pela conexão administrativa. As rotas
  do escritório usam sempre `Ctx::tenantId()` (fatura de outro escritório → 404).

## Integridade

### Revisão de 14/11/2026 13:52 (horário de Brasília)

**Status: não íntegro (formal).** A integração não tem achado aberto: todos foram corrigidos e cobertos por testes.
Todas as verificações passam, menos `backend-style`. Ela reprova num único arquivo, fora da integração: uma migration
existente que a revisão não pode alterar (ver "Verificações executadas" e "Riscos que continuam"). Quando esse
arquivo for corrigido fora da revisão, todas as verificações obrigatórias passam.

#### Achados

1. **(média) Chave do servidor com o ambiente errado, sem diagnóstico.** Com `ASAAS_API_KEY=$aact_prod_…` e
   `ASAAS_API_URL` no Sandbox (o padrão do `config/orvya.php` e do `.env.example`), ou o contrário, todas as chamadas
   iam ao host do outro ambiente e voltavam como "Chave inválida ou desabilitada", sem apontar a causa. Com
   `ASAAS_API_URL` vazia, o endereço ficava vazio e tudo falhava como erro de rede.
2. **(média) Evento desconhecido do webhook da plataforma criava fatura.** O processador `PLATFORM` criava a
   `PlatformInvoice` da cobrança antes de olhar o tipo do evento. Um evento fora da lista assinada (ex.:
   `PAYMENT_ANTICIPATED` de uma cobrança já recebida) deixava uma fatura "Pendente" e só então era ignorado.
3. **(média) Contratação travada por cliente de outro ambiente.** O `asaasCustomerId` gravado no modo simulado
   (`sim_cus_…`) ou removido no Asaas era sempre atualizado (`PUT /customers/{id}`): com a chave real, a contratação e a
   reativação falhavam com "Registro não encontrado no Asaas" ou erro de cliente, e a fatura avulsa do Super Admin
   era emitida para um cliente inexistente.
4. **(baixa) Evento com `id` ou `event` não textual derrubava o webhook com 500.** Uma lista ou objeto nesses campos
   (ou em `payment.id`) virava "Array" na chave de idempotência e um erro de conversão, em vez do `400
   INVALID_PAYLOAD`.
5. **(baixa, fora da integração) Verificações do frontend reprovadas:** tipos (`CalendarPage.tsx` sem o rótulo
   `RECORD`; `ContactDetailPage.tsx` com `kind: string`), cobertura de ícones (listas do site tipadas com `IconName`
   em linha tinham títulos e textos lidos como nomes de ícone) e `ContactFormPage.test.tsx` (buscava o rótulo
   "Empresa" sem o `*` de obrigatório). `GoogleAuthTest.php` reprovava no Pint.

#### Correções

1. `AsaasService::serverTarget`: a URL da chave do servidor vem de `ASAAS_API_URL` ou, vazia, do prefixo da chave;
   `platform()` confere a chave com o ambiente (`AsaasClient::checkKeyEnvironment`) e recusa com `409
   ASAAS_ENV_MISMATCH`, mensagem com os nomes das variáveis e sem a chave. `platformConfig()` mostra o ambiente e a
   URL efetivos.
2. `BillingEventsService::dispatch`: evento fora de `AsaasService::PLATFORM_WEBHOOK_EVENTS` → `IGNORED` antes de
   qualquer leitura ou gravação; `payment`/`subscription` só seguem quando são objetos.
3. `AsaasService::sameEnvironment` (também usado por `forReference`). `SubscriptionService::ensureCustomer` só
   atualiza o cliente do mesmo ambiente e, num `404`, cria outro; os demais erros continuam subindo.
   `InvoicesAdminService::create` cria o cliente quando o gravado é de outro ambiente.
4. `WebhooksService::ingest`: `id` texto ou número e `event` texto, senão `400 INVALID_PAYLOAD`; `paymentRef` por
   `refOf` (só id textual).
5. `CalendarPage.tsx` (`RECORD: 'Registros'`), `ContactDetailPage.tsx` (`kind: DocumentItem['kind']`), tipo
   `IconCard` em `site/content/types.ts` usado por `HomePage.tsx` e `InfoPages.tsx` (o ícone segue conferido pelo
   tipo `IconName`, que é `keyof ICONS`), `ContactFormPage.test.tsx` (rótulo por `/^Empresa\*?$/`) e `GoogleAuthTest.php`
   (`use App\Models\PendingSignup`).

Testes novos: `backend/tests/Feature/AsaasPlataformaTest.php` (9 testes, 57 asserções, `Http::fake` e
`preventStrayRequests`, nenhuma chamada ao Asaas real): chave do servidor sem URL (produção e Sandbox pelo prefixo),
chave de outro ambiente recusada sem chamada e sem expor a chave (direto e pelo teste de conexão do Super Admin),
evento desconhecido sem fatura, mesmo evento reentregue sem duplicar nem regredir o pagamento, `id`/`event` não
textuais com 400 (serviço e rota pública), cliente `sim_cus_…` e cliente removido na contratação com a chave real,
fatura avulsa com cliente do simulado e erro do Asaas visível sem trocar o cliente.

Documentação atualizada: `docs/modulos/asaas.md` (critérios e testes).

#### Verificações executadas (14/11/2026)

| Verificação | Resultado |
| --- | --- |
| `backend-tests` filtrado (`AsaasPlataformaTest`) | Passou: 9 testes, 57 asserções |
| `backend-tests` (completo) | Passou: 1373 testes, 16225 asserções |
| `backend-static` | Passou |
| `backend-style` | Reprova só em `database/migrations/2026_11_13_200000_phone_verification_sms.php` (ordem dos `use` e `class_definition`); migration existente, que a revisão não pode alterar. `GoogleAuthTest.php` corrigido |
| `frontend-types` | Passou (depois das correções) |
| `frontend-lint` | Passou |
| `frontend-tests` | Passou: 782 testes em 130 arquivos |
| `frontend-build` | Passou |
| `services-tests` | Passou: 91 testes do engine e 11 do realtime |
| `e2e-types` | Passou |

#### Riscos que continuam

- **Estilo da migration `2026_11_13_200000_phone_verification_sms.php`:** a correção é trocar a ordem dos dois `use`
  (`Illuminate\Database\Migrations\Migration` antes de `Illuminate\Support\Facades\DB`), sem mudar o SQL. Precisa ser
  feita fora da revisão (migrations existentes são somente leitura aqui); renomear a migration para contornar mudaria
  o histórico de quem já a aplicou.
- Asaas real sem homologação de ponta a ponta: depende de credenciais sandbox (pendência já registrada em
  `docs/modulos/asaas.md`).
- `PAYMENT_UPDATED` da plataforma não tem guarda de ordem por data (a do escritório tem): uma entrega atrasada pode
  regravar valor e vencimento anteriores de uma fatura em aberto. A conciliação diária corrige a diferença; uma guarda
  pela data exigiria marcar `lastEventAt` também nas alterações feitas pelo Super Admin.
- `POST superadmin/integrations/asaas/test` exige só `platform.read` (como no original) e grava o resultado do
  último teste.
