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
  servidor, salvar ou remover pelo painel responde `409 SETTING_FROM_ENV`. A URL vem de `ASAAS_API_URL`, sem a barra
  final; vazia, vem do prefixo da chave. Chave e URL de ambientes diferentes: `409 ASAAS_ENV_MISMATCH` antes de
  qualquer chamada.
- **Ambiente dos registros:** os ids `sim_…` só existem no simulado, e os demais só com a chave real.
  - Fatura de outro ambiente responde `409 BILLING_ENVIRONMENT_MISMATCH` nas ações sobre a cobrança, inclusive PIX e
    linha digitável.
  - Cliente de outro ambiente é recriado na conta atual.
  - A contratação pendente de outro ambiente não é retomada: o checkout responde o mesmo 409 e orienta desistir e
    contratar de novo.
  - Desistir e cancelar seguem só no Orvya para a assinatura e as faturas que não existem na conta atual.
  - A sincronização da assinatura pelo Super Admin responde 409.
- **Webhook:**
  - Token comparado por `hash_equals` sobre o sha256 (`WebhooksService::tokenMatches`); sem token configurado, 401.
  - Cada evento é um `WebhookEvent` único por `provider` + `externalId` (reentrega → `duplicate`, sem reprocessar).
  - Claim atômico, CAS por `attempts` + `lastAttemptAt`, 8 tentativas e varredura a cada 5 minutos.
  - Guarda de ordem por precedência e `lastEventAt`: pagamento não regride para vencido nem cancelado, e estorno
    parcial não diminui.
  - `PAYMENT_DELETED` cancela a fatura em aberto (pendente, vencida ou em análise) e é obsoleto depois de paga,
    estornada ou contestada.
  - Ficam `IGNORED`, sem efeito, o evento fora de `PLATFORM_WEBHOOK_EVENTS` e o `payment`/`subscription` sem `id`
    textual.
- **Simulação (Super Admin › Cobranças):**
  - No modo simulado, pagamento, vencimento e estorno passam pelo gateway simulado e pelo mesmo pipeline.
  - No Sandbox, só confirmar e vencer (`/sandbox/payment/{id}/confirm` e `overdue`); o estorno responde
    `409 SANDBOX_REFUND_UNSUPPORTED`.
- **Linha digitável:** consultada uma vez e guardada na fatura. Outro valor ou vencimento a descarta, inclusive o
  "Alterar vencimento" do Super Admin.
- **Erros do Asaas:** viram `AppError` com código `ASAAS_*` e mensagem em português (`KNOWN_MESSAGES` ou a
  descrição do Asaas); a chave nunca entra em log (só o fingerprint), URL, mensagem ou resposta. Falha de rede ou 5xx
  em POST é "ambígua": a criação é conferida por `externalReference`, nunca repetida às cegas.
- **Isolamento:** `Subscription`, `PlatformInvoice`, `WebhookEvent`, `ReconciliationRun/Item` e `GlobalSetting` são
  tabelas de plataforma, fechadas para o `orvya_app` no `rls.sql` e lidas só pela conexão administrativa. As rotas
  do escritório usam sempre `Ctx::tenantId()` (fatura de outro escritório → 404).

## Integridade

### Revisão de 16/11/2026 19:25 (horário de Brasília)

**Status: íntegro.** Os achados abaixo foram corrigidos e cobertos por testes. Todas as verificações obrigatórias
passam.

**Pendência da revisão anterior.** As revisões de 14/11/2026 terminaram como "não íntegro" só por causa do estilo da
migration `2026_11_13_200000_phone_verification_sms.php`. O arquivo já está com os `use` na ordem certa no
repositório. Esta revisão não o alterou, e `backend-style` passa sem ajuste.

#### Conferido sem achado

- **Precedência da chave:** `ASAAS_API_KEY` vale sobre a chave do painel em `platform()`, `platformConfig()` e
  `platformWebhookToken()` (o `ASAAS_WEBHOOK_TOKEN` também vale sobre o do painel). Salvar ou remover pelo painel com a
  chave no servidor responde `409 SETTING_FROM_ENV`, e a tela esconde "Configurar" e "Remover chave".
- **Modo simulado:** só sem chave, fora de produção e com `ASAAS_SIMULATION_ENABLED`. Em produção sem chave,
  `DISCONNECTED`.
- **Sandbox e produção:** o ambiente vem da URL ou do prefixo da chave, com `ASAAS_ENV_MISMATCH` antes de qualquer
  chamada (servidor, painel e instalação).
- **Webhook:**
  - `Crypto::safeEqual` (`hash_equals`) entre o sha256 do cabeçalho e o hash do token configurado; sem token, 401;
    depois, a lista de IPs.
  - O mesmo evento duas vezes vira `duplicate` pelo índice único `provider` + `externalId`, sem reprocessar nem
    regredir.
  - Os eventos sintéticos (conciliação, simulador, cartão) têm id aleatório e não colidem.
- **Erros do Asaas:** `AsaasClient` traduz 401, 404, 429, 4xx (com `KNOWN_MESSAGES` ou a descrição do Asaas) e 5xx.
  Os logs levam só o fingerprint da chave, e nenhuma mensagem ou resposta leva a chave nem o token.
- **Autorização:**
  - Rotas do escritório: `#[RequireOffice('plan.manage')]` e `Ctx::tenantId()`; fatura de outro escritório → 404.
  - Super Admin › Cobranças: `#[RequirePlatformAreas('BILLING')]`, leitura com `platform.read` e escrita com
    `platform.billing.write`.
  - Integrações › Asaas: área Plataforma; salvar, remover e registrar o webhook exigem `platform.billing.write`.
- **RLS:** `Subscription`, `PlatformInvoice`, `WebhookEvent`, `ReconciliationRun/Item` e `GlobalSetting` estão
  revogados do `orvya_app` em `rls.sql` e só são lidos pela conexão administrativa.

#### Achados

1. **(alta) A fatura vencida não era cancelada.**
   - Na guarda de ordem do `BillingEventsService`, `CANCELED` (fora de `PRECEDENCE`, valendo 0) ficava abaixo de
     `OVERDUE` e `AWAITING_RISK_ANALYSIS` (1). Por isso o `PAYMENT_DELETED` dessas faturas virava `IGNORED_STALE`.
   - O "Cancelar cobrança" do Super Admin removia a cobrança no Asaas e mostrava "Cobrança cancelada.", mas a fatura
     seguia "Vencida".
   - O mesmo acontecia com a exclusão feita no Asaas (webhook) e com a conciliação, que ainda contava o caso como
     corrigido.
   - A régua (só faturas `OVERDUE`) seguia suspendendo e cancelando o escritório por uma dívida que não existia mais.
   - A guarda do escritório (`TenantAsaasService`) já cancelava a cobrança vencida.
2. **(média) "Simular estorno" no Sandbox confirmava a cobrança.**
   - `InvoicesAdminService::simulate` mandava qualquer evento diferente de vencimento para
     `POST /sandbox/payment/{id}/confirm`.
   - A tela oferecia "Simular estorno" nas faturas pagas também no Sandbox.
   - O Asaas não tem estorno simulado, e a ação "estorno" virava uma confirmação.
3. **(média) "Alterar vencimento" mantinha a linha digitável antiga.**
   - O Super Admin mudava o vencimento sem descartar o `identificationField` guardado.
   - O código de barras muda com o vencimento, mas o escritório continuava recebendo a linha do vencimento anterior.
   - O `PAYMENT_UPDATED` seguinte também não a descartava, porque o vencimento local já era o novo.
4. **(média) Contratação e assinatura de outro ambiente travavam o escritório.**
   - Caso: um `sim_sub_…` criado no simulado, com a chave real conectada depois.
   - Retomar o checkout, desistir, cancelar (no fim do período ou já) e sincronizar falhavam com o 404 do Asaas
     ("Registro não encontrado no Asaas").
   - O escritório ficava preso em "Aguardando pagamento", sem saída pela tela nem pelo Super Admin.
5. **(baixa) PIX e linha digitável da fatura não conferiam o ambiente** (o cartão conferia).
   - Com a chave real, a fatura `sim_…` respondia 502 "indisponível".
   - No simulado (fora de produção), a fatura real recebia um PIX e uma linha inventados, e a linha ficava gravada na
     fatura.
6. **(baixa) Evento da plataforma sem `id` da cobrança ou da assinatura.**
   - Exige o token válido do webhook.
   - Com `payment.id` ou `subscription.id` nulo, `where('…Id', null)` virava `IS NULL` e alcançava uma fatura ainda sem
     id no provedor, ou uma assinatura sem id remoto, de qualquer escritório. Um `PAYMENT_RECEIVED` assim podia marcar
     como paga a fatura de outro escritório.
   - Sem a chave `id`, o evento falhava 8 vezes até `FAILED`.
7. **(baixa) `ASAAS_API_URL` com barra final** gerava `…/v3//customers` em todas as chamadas.

#### Correções

1. **Guarda de ordem:** em `BillingEventsService::applyPayment`, `CANCELED` sai da comparação por precedência. Uma regra
   própria só o recusa quando a fatura não está em aberto (paga, estornada, em estorno ou contestada); a regra antiga
   para fatura paga ficou dentro dela.
2. **Simulação no Sandbox:**
   - `InvoicesAdminService::simulate` recusa `PAYMENT_REFUNDED` com `409 SANDBOX_REFUND_UNSUPPORTED` ("O Sandbox do
     Asaas não simula estorno. Use "Estornar"…"). Pagamento e vencimento seguem iguais.
   - Na tela (`InvoiceActions.tsx`, `InvoiceDetailPage.tsx`), "Simular estorno" só aparece com `canSimulateRefund`:
     fatura simulada no modo simulado.
3. **Linha digitável:** `InvoicesAdminService::updateDueDate` zera `identificationField` quando a data muda. A próxima
   consulta busca a linha nova.
4. **Outro ambiente** (`SubscriptionService`, auxiliar `inEnvironment`):
   - A retomada do checkout responde `409 BILLING_ENVIRONMENT_MISMATCH` ("Desista dela e contrate o plano de novo"),
     sem chamar o Asaas.
   - `abandonCheckout`, `cancel` (fim do período) e `cancelNow` só chamam o provedor para os ids do ambiente do
     gateway. Os demais registros são cancelados só no Orvya.
   - `sync` usa `platform($asaasSubscriptionId)` e responde 409.
5. **PIX e boleto:** `invoicePix` e `invoiceBoleto` usam `platform($inv->asaasPaymentId)`.
6. **Evento sem id:** `BillingEventsService::dispatch` só segue com `payment`/`subscription` de `id` textual não vazio;
   os demais ficam `IGNORED`.
7. **URL:** `AsaasService::serverTarget` descarta a barra final da URL.

**Testes novos:** `backend/tests/Feature/AsaasPlataformaTest.php` ganhou 8 casos e chegou a 17 testes e 139 asserções,
todos com `Http::fake`, `preventStrayRequests` e nenhuma chamada ao Asaas real:

- URL com barra final;
- estorno simulado no Sandbox recusado sem chamada, com pagamento e vencimento indo aos endpoints do Sandbox;
- fatura vencida cancelada pelo Super Admin (fica `CANCELED`, e a régua não a vê mais); exclusão vinda do Asaas
  cancelando a fatura em análise e sendo obsoleta para a estornada;
- novo vencimento descartando a linha, e o escritório recebendo a linha nova;
- PIX e boleto de outro ambiente com 409 nos dois sentidos, sem linha gravada;
- eventos com `id` nulo, ausente, lista ou vazio ignorados, sem pagar a fatura sem id nem mexer na assinatura;
- contratação pendente do simulado depois da chave real: retomar dá 409, desistir funciona e a nova contratação nasce
  na conta real;
- assinatura ativa do simulado: sincronizar dá 409, e agendar e antecipar o cancelamento funcionam sem chamada.

No frontend, `frontend/apps/web/src/modules/superadmin/billing/InvoiceActions.test.ts` (3 testes) cobre o menu da
fatura no Sandbox e no simulado. Cada teste novo do backend reprova sem a correção correspondente.

**Documentação atualizada:** `docs/modulos/asaas.md` (critérios e testes) e `docs/modulos/planos.md` (seção "Ambiente
das cobranças e simulação").

#### Verificações executadas (16/11/2026)

| Verificação | Resultado |
| --- | --- |
| `backend-tests` filtrado (`AsaasPlataformaTest`) | Passou: 17 testes, 139 asserções |
| `backend-tests` filtrado (`AsaasTest`, `AsaasPlataformaTest`, `SubscriptionTest`, `SubscriptionAdminTest`, `SubscriptionIntegrityTest`, `WebhooksReviewTest`) | Passou: 129 testes, 983 asserções (antes da correção da guarda, com `SubscriptionCardPaymentTest`: 137 testes) |
| `backend-tests` (completo, depois de todas as correções) | Passou: 1425 testes, 17032 asserções |
| `backend-static` | Passou |
| `backend-style` | Passou, sem ajustes |
| `frontend-types` | Passou |
| `frontend-lint` | Passou (657 arquivos conferidos nos tokens) |
| `frontend-tests` | Passou: 841 testes em 136 arquivos |
| `frontend-build` | Passou |
| `services-tests` | Passou: 91 testes do engine e 11 do realtime |
| `e2e-types` | Passou |

Durante a validação final, `backend/app/Core/Services/MailTemplates.php` mudou fora desta revisão. A integração usa
esse arquivo no reenvio da fatura e nos avisos da cobrança. Continuam iguais as assinaturas de `mailTemplate`,
`mailDetails` e `escapeHtml`, e os templates da cobrança da plataforma continuam cadastrados. Com o arquivo novo,
`backend-style` passou, e os testes filtrados da integração e de e-mail também (87 testes, 830 asserções).

A mesma edição externa nos avisos por e-mail (`AlertsService` ganhou o parâmetro `AlertMail`, e `AlertMailTest` é
novo) reprovou a validação final em 5 testes fora da integração. A falha continuou depois de três reexecuções, e a
revisão corrigiu só os testes:

- `ActivitiesJobsTest` e `MonitorsTest` passam `AlertMail` às subclasses de `AlertsService`, que ainda chamavam o
  construtor com dois argumentos;
- no `AlertMailTest`, a comparação de `authorization` não depende da ordem das chaves, que o JSONB reordena.

Depois disso, passaram os 68 testes de `ActivitiesIsolationTest`, `ActivitiesJobsTest`, `AlertMailTest`, `AlertsTest`
e `MonitorsTest` (370 asserções).

`backend/app/Modules/Alerts/AlertMail.php` mudou de novo durante a validação seguinte. A cobrança da plataforma não
usa `AlertMail` nem `AlertsService`. Com o arquivo novo, passaram 142 testes (888 asserções): os dos avisos e os da
integração (`AsaasPlataformaTest`, `AsaasTest`, `WebhooksReviewTest`).

#### Riscos que continuam

- **Asaas real sem homologação de ponta a ponta:** depende de credenciais Sandbox (pendência já registrada em
  `docs/modulos/asaas.md`).
- **`PAYMENT_UPDATED` da plataforma sem guarda de ordem por data** (já registrado em 14/11). A conciliação diária
  corrige a diferença.
- **Conciliação e registros de outro ambiente:**
  - Com a chave real, as faturas `sim_…` em aberto saem como `MISSING_REMOTE` e são canceladas pelo ajuste
    automático.
  - As pagas aparecem como divergência aberta enquanto o vencimento estiver na janela de 60 dias.
  - O comportamento foi mantido: cancelar a cobrança fictícia evita que ela siga em aberto para a régua.
- **Assinatura real cancelada no simulado (só fora de produção, sem dinheiro real):** desistir ou cancelar uma
  assinatura `sub_…` com a plataforma no modo simulado não a inativa na conta Sandbox. Ao reconectar a chave, ela pode
  seguir gerando cobranças lá até ser removida no painel do Asaas.
- **Outros 404 com assinatura de outro ambiente:**
  - "Desfazer cancelamento" e "Forma de pagamento" continuam respondendo com o 404 do Asaas, sem travar: dá para
    cancelar ou desistir.
  - A troca de plano responde `409 REMOTE_SUBSCRIPTION_MISSING`.
- **Teste de conexão:** `POST superadmin/integrations/asaas/test` continua exigindo só `platform.read`, como no
  original.
- **Fatura vencida cancelada não reativa o escritório sozinha:** a régua para de avançar, mas a assinatura e o
  escritório continuam inadimplentes ou suspensos até o Super Admin reativá-los. Comportamento mantido; é uma decisão
  de negócio.
- **Mensagem de `BILLING_ENVIRONMENT_MISMATCH` das faturas** ("Reconecte a integração correspondente…", do original):
  é voltada ao Super Admin, e o escritório também a vê no PIX, boleto ou cartão de uma fatura de outro ambiente. A
  saída para ele continua sendo "Desistir da contratação", que agora funciona.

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
