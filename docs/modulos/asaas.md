# Módulo Asaas

Porte de `orvya-main/apps/api/src/modules/asaas` (NestJS 11 + Prisma) para `backend/app/Modules/Asaas` (Laravel 13 / PHP 8.4).

## Arquivos

| Original | Novo |
| --- | --- |
| `asaas.client.ts` | `AsaasClient.php` (+ `AsaasUpstreamError.php` para `network`/`ambiguous`) |
| `asaas.gateway.ts` (interface, `ASAAS_CAPABILITIES`) | `AsaasGateway.php` |
| `asaas.gateway.ts` (`RealAsaasGateway`) | `RealAsaasGateway.php` |
| `asaas.gateway.ts` (`SimulatedAsaasGateway`, D-08) | `SimulatedAsaasGateway.php` (Redis `asaas:sim:<escopo>:*`) |
| `asaas.service.ts` | `AsaasService.php` (`PLATFORM_WEBHOOK_EVENTS`, `TENANT_WEBHOOK_EVENTS` como constantes) |
| `webhooks.service.ts` | `WebhooksService.php` (`parseAsaasDate` e `MAX_WEBHOOK_ATTEMPTS` estáticos) |
| `webhooks.controller.ts` | `AsaasWebhooksController.php` |
| `tenant-asaas.service.ts` | `TenantAsaasService.php` (`simulatedPayload` estático) |
| `tenant-asaas.controller.ts` | `TenantAsaasController.php` |
| `tenant-charges.service.ts` | `TenantChargesService.php` (`chargesCacheVersionKey` estático) |
| `tenant-charges.controller.ts` | `TenantChargesController.php` |
| `asaas.module.ts` + registros de `onModuleInit`/construtor | `AsaasModule.php` |
| schemas de `packages/shared/src/schemas/subscription.ts` (parte A2) e rótulos `CHARGE_*`, `CARNET_STATUS_LABEL` | `Schemas.php` |
| rotas | `routes.php` |
| `asaas.gateway.test.ts`, `test/asaas.api.test.ts`, `test/asaas-tenant-recovery.api.test.ts`, `test/webhook-concurrency.api.test.ts` | `tests/Feature/AsaasTest.php` |
| `test/tenant-charges.api.test.ts` | `tests/Feature/AsaasTenantChargesTest.php` |
| (auxiliares de teste) | `tests/Feature/AsaasFixtures.php` |

Os cinco arquivos deixados pelo agente anterior (`AsaasClient`, `AsaasGateway`, `AsaasUpstreamError`, `RealAsaasGateway`, `SimulatedAsaasGateway`) foram conferidos contra o original e mantidos sem alteração; os testes abaixo os exercitam.

## Rotas (54, conferidas contra `docs/historico/portabilidade/inventario/rotas.json`: mesmos método e caminho, nenhuma sobrando ou faltando)

- `AsaasWebhooksController` (`#[PublicRoute]`, `#[SkipCsrf]`, todas 200): `POST webhooks/asaas`, `POST webhooks/asaas/platform`, `POST webhooks/asaas/tenant/{tenantId}`.
- `TenantAsaasController` (`#[RequireOffice('financial.access')]`, 28): `accounts/{id}/charge-provider` e o sinônimo `accounts/{id}/asaas` (GET, PUT, DELETE 204, `test` 200, `connect` 200, `settings` PUT, `webhook/verify` 200); `entries/{id}/charge` e `bills/{id}/charge` com o sinônimo `asaas-charge` (POST 201, GET, DELETE 204) e `.../charge/simulate-payment` (200). Credenciamento exige administrador do escritório, depois da validação do corpo, como no original.
- `TenantChargesController` (`#[RequireOffice('financial.access')]`, 23): `financial/charges` (`summary`, lista, `export` CSV, `boletos` PDF inline com `X-Boletos-Indisponiveis`, `municipal-services`, `sync` GET/POST, `{id}/link-entry`, POST, `bulk-delete`, `carnets/{carnetId}` + `cancel`/`notes`/`resend`, `{id}/detail`/`settle`/`due-date`/`notes`/`resend`, PUT/DELETE `{id}`, `{id}/invoice` GET/POST), na ordem do controller. Depois do porte (12/11/2026), mais 4 rotas do vínculo com o cadastro de contatos, fora do inventário original: `GET financial/charges/{id}/contact`, `POST financial/charges/{id}/contact` (200), `POST financial/charges/{id}/contact/new` (201) e `GET financial/charges/contacts/{contactId}`.

## Jobs e crons (`AsaasModule`)

- `asaas.webhook.process` (handler `WebhooksService::process`), enfileirado por `ingest` com `jobId: whk-<id>`, `delay: 15000`, `attempts: 8`, `backoff: exponential 30000`.
- `asaas.webhook.sweep` `*/5 * * * *`; `asaas.keepalive` `0 6 * * 1`.
- **Lease do processamento** (REV-022, igual ao original desde a §16 da revisão funcional): enquanto o handler roda, um processo-filho (`WebhookLease`, como o `Core/Jobs/ReservationHeartbeat`) renova `lastAttemptAt` a cada 30 s, por CAS no dono atual (`status` PROCESSING, `attempts` e o `lastAttemptAt` vigente), e devolve ao pai o último token para o CAS final. O sweep continua retomando eventos `PROCESSING` sem renovação há mais de 10 minutos, o que agora só acontece quando o dono morreu (o filho órfão para de renovar). Sem `pcntl` (PHP-FPM, processamento logo depois da resposta), não há renovação; esses handlers levam milissegundos.
- `WebhooksService` é singleton; `AsaasModule` registra o processador `TENANT`. O `PLATFORM` é registrado pelo `SubscriptionModule` (outro módulo), que carrega antes na lista de `App\Core\Modules`.

## Critérios de conclusão

- Mesma rota, mesmos decorators, mesmo JSON e mensagens; conferido por teste de registro e pelos testes de fluxo.
- Modo simulado só com `orvya.node_env !== 'production'` e `orvya.asaas.simulation_enabled`; em produção sem chave: `DISCONNECTED`, `BILLING_DISCONNECTED`/`SIMULATION_DISABLED` (testado).
- Nenhuma chamada real: `Http::preventStrayRequests()` em todos os testes do módulo; o Asaas e o serviço engine respondem por `Http::fake`.
- Segredos: chave da plataforma com `Crypto` (v1); chave da conta com AES-256-GCM, formato `v1:` e AAD `FinancialAccount:{id}:{tenantId}`, rotação por `ENCRYPTION_KEY_PREVIOUS` (testado). Token do webhook só como sha256.
- Webhooks idempotentes (`WebhookEvent` único por provider+externalId), claim atômico, CAS por `attempts` + `lastAttemptAt` em milissegundos, guarda de ordem e estorno terminal (testados).
- Chave do servidor (revisão de 14/11/2026, [registro](revisoes/integracao-asaas.md)): `ASAAS_API_KEY` vale sobre a chave do painel. Com `ASAAS_API_URL` vazia, o ambiente vem do prefixo da chave (`$aact_prod_` → produção; as demais, Sandbox). Uma chave de um ambiente com a URL do outro é recusada antes de qualquer chamada, com `409 ASAAS_ENV_MISMATCH` ("…não é do ambiente de ASAAS_API_URL…"), sem a chave na mensagem; o teste de conexão do Super Admin mostra esse código.
- Webhook da plataforma: evento fora de `PLATFORM_WEBHOOK_EVENTS` fica `IGNORED` sem nenhum efeito (antes criava a `PlatformInvoice` da cobrança). `id` e `event` precisam ser texto (o `id` aceita número): lista ou objeto no lugar responde `400 INVALID_PAYLOAD`, e `paymentRef` só guarda id textual.
- Cliente da plataforma: `asaasCustomerId` de outro ambiente (`sim_cus_…` com a chave real, ou o contrário) não é usado; a contratação, a reativação e a fatura avulsa criam o cliente na conta atual. Na contratação, um `404` ao atualizar o cliente (removido no Asaas) também leva a um cliente novo; os demais erros do Asaas continuam aparecendo para quem contrata.
- Revisão de 16/11/2026 ([registro](revisoes/integracao-asaas.md)):
  - **URL do servidor:** a barra final de `ASAAS_API_URL` é descartada, sem `…/v3//customers`.
  - **Webhook da plataforma:** evento com `payment` ou `subscription` sem `id` textual fica `IGNORED`. Antes, `where('asaasPaymentId', null)` virava `IS NULL` e alcançava uma fatura sem id no provedor, ou uma assinatura sem id remoto, de qualquer escritório.
  - **Guarda de ordem da plataforma:** `PAYMENT_DELETED` cancela a fatura em aberto (pendente, vencida ou em análise) e continua obsoleto depois de paga, estornada ou contestada, como na guarda do escritório. Antes, `CANCELED` (precedência 0) ficava abaixo de `OVERDUE` (1): "Cancelar cobrança" do Super Admin, a exclusão no Asaas e a conciliação removiam a cobrança, mas a fatura seguia "Vencida" para a régua.
  - **PIX e linha digitável da fatura do plano:** conferem o ambiente da cobrança (`409 BILLING_ENVIRONMENT_MISMATCH`), como o cartão. Antes, o simulado inventava uma linha para a cobrança real, e ela ficava gravada.
  - **Contratação de outro ambiente** (ex.: `sim_sub_…` com a chave real):
    - A retomada responde `409 BILLING_ENVIRONMENT_MISMATCH` ("Desista dela e contrate o plano de novo").
    - Desistir e cancelar (no fim do período ou já) seguem só no Orvya para os registros que não existem na conta atual. Antes, o 404 do Asaas travava o escritório em "Aguardando pagamento".
    - A sincronização do Super Admin responde 409.
  - **Super Admin › Cobranças:**
    - No Sandbox, "Simular estorno" responde `409 SANDBOX_REFUND_UNSUPPORTED` e some da tela. Antes, ia para o `confirm` do Sandbox.
    - Alterar o vencimento descarta a linha digitável guardada.
- Financeiro › Cobranças (Asaas e Efí): a coluna Emissão (`dateCreated`; no carnê e no parcelamento, a da primeira parcela) é ordenável (`sort=created`) e a lista abre da emissão mais recente para a mais antiga. `GET financial/accounts/{id}/charge-provider` informa as ordenações aceitas em `listSorts`; a tela só usa `created` quando a API publicada já o anuncia e, antes disso, segue pelo vencimento (testado em `AsaasTenantChargesTest` e `ChargesList.test.tsx`).
- Cobranças × cadastro de contatos (12/11/2026): a lista marca "Sem contato vinculado" e oferece **Vincular ao cadastro de contatos** (Trocar o contato vinculado, quando já há um). O modal mostra o pagador (nome, CPF/CNPJ e e-mail) e os contatos com o mesmo documento (`GET financial/charges/{id}/contact`, comparação só pelos dígitos). Com mais de um, é duplicidade: o espelho da Efí não vincula sozinho, e o modal oferece **Mesclar contatos** (`/app/contacts/merge?ids=…`) ou a escolha de um deles; sem nenhum, **Cadastrar contato** cria o cliente com os dados do pagador (`POST …/contact/new`, PF pelo CPF e PJ pelo CNPJ, recusado com `CONTACT_DOCUMENT_EXISTS` se o documento já está cadastrado) e vincula. Também dá para procurar qualquer contato. Na Efí, o vínculo grava o contato na cobrança (ou nas parcelas do carnê) e nas demais do mesmo CPF/CNPJ ainda sem contato, e fica lembrado em `ProviderCustomerLink` (`provider` EFI, `externalCustomerId` = documento) para as próximas cobranças desse pagador entrarem vinculadas, mesmo com a duplicidade. No Asaas, o vínculo é do cliente do provedor (todas as cobranças dele) e segue a regra de um cliente por contato em cada conta: o contato que já tem outro cliente recebe `409 CHARGE_CONTACT_HAS_CUSTOMER`. A aba **Cobranças** do contato (`GET financial/charges/contacts/{contactId}`) junta as cobranças vinculadas de todas as contas credenciadas, da emissão mais recente para a mais antiga; conta que não responde volta com `error` sem derrubar as demais. A tela só mostra a ação e a aba quando `charge-provider` traz `contactLinks` (a API publicada antes não tem as rotas). Testes: `AsaasTenantChargesTest` (Asaas e Efí simulados), `ChargesList.test.tsx` e `LinkContactModal.test.tsx`.

## Testes executados (resultado real, 09/11/2026)

`docker compose --project-directory orvya-php run --rm --no-deps setup php artisan test tests/Feature/<arquivo>`:

| Arquivo | Resultado |
| --- | --- |
| `tests/Feature/AsaasTest.php` | 51 passed (325 assertions) |
| `tests/Feature/AsaasTenantChargesTest.php` | 13 passed (149 assertions) |
| `tests/Feature/Revisao/WebhookLeaseTest.php` | 4 passed (18 assertions), 10/11/2026: handler de 7 s com lease de 3 s não é retomado com o dono vivo e conclui com o token renovado; dono morto por SIGKILL → o filho para e o sweep retoma; falha depois de renovar volta a `RECEIVED` (processos de verdade, `pcntl_fork`) |
| `tests/Feature/InstallTest.php` | 13 passed (121 assertions), já com a classe real `AsaasClient` (o substituto de `AcessoDoubles.php` deixa de ser declarado) |
| `tests/Feature/AsaasPlataformaTest.php` | 17 passed (139 assertions), 16/11/2026. Casos de 14/11/2026: chave do servidor sem URL e com ambiente divergente, evento desconhecido, reentrega sem duplicar nem regredir, `id`/`event` não textuais, cliente de outro ambiente ou removido na contratação e na fatura avulsa, erro do Asaas visível. Casos de 16/11/2026: URL com barra final, estorno simulado no Sandbox recusado (pagamento e vencimento seguem), fatura vencida ou em análise cancelada (estornada continua), novo vencimento descarta a linha digitável, PIX e boleto de outro ambiente, evento sem id da cobrança ou da assinatura, contratação pendente e assinatura ativa do simulado depois da chave real. Tudo com Http::fake, sem chamada real |
| `frontend/apps/web/src/modules/superadmin/billing/InvoiceActions.test.ts` | 3 passed, 16/11/2026: o menu da fatura não oferece "Simular estorno" no Sandbox; no modo simulado, só na fatura simulada paga |

Cobertura dos testes: token e IP (allowlist por faixa) dos webhooks, 3 entregas → 1 evento, payload inválido, datas de Brasília, opções do job, falha ao enfileirar, 8 tentativas → FAILED e reprocessamento, sweep (recebido antigo e lease expirada), lease perdida (CAS), cliente HTTP (headers, 401/404/429/4xx, repetição só em GET, POST ambíguo, JSON inválido), criação ambígua resolvida por externalReference, paginação de assinatura, DELETE idempotente, `saveWebhook` mantendo o e-mail, simulação × produção, precedência env > banco, referência de outro ambiente, gateway simulado (parcelas, ciclo seguinte), fluxo A2 completo (credenciamento simulado e real com Http::fake, boleto/PIX, baixa por webhook com tarifa e alerta, fatura, cancelamento, isolamento 404, permissões, validação), keepalive, ordem de eventos do escritório e da plataforma (até o `BillingEventsService` real), adoção da cobrança órfã após falha do commit, Financeiro › Cobranças (lista, filtros, ordenação, resumo, edição, remoção em lote, CSV, NFS-e, boletos simulados e reais com restrição de host, recursos indisponíveis no Asaas) e Efí simulada pelas rotas deste módulo (troca de provedor bloqueada, carnê em uma linha, detalhe, vencimento, baixa, anotação, reenvio, sincronização e cancelamento).

## Divergências

- **`inline: true`** (`setImmediate`): o processamento roda em `app()->terminating`, depois de a resposta ser enviada (FPM) e uma única vez por evento. Fora de requisição HTTP (worker/console) fica com a fila e o sweep.
- **Boletos em lote**: a junção dos PDFs e o boleto simulado são feitos pelo serviço engine (`POST /v1/pdf/boletos`); `failed` concatena primeiro os ids que falharam no download e depois os que o engine não conseguiu ler (no original, na ordem de iteração).
- **Concorrência real** (dois processos com `FOR UPDATE` bloqueado, `lockDatabaseRows` do original): reproduzida desde 10/11/2026 em `AsaasConcorrenciaTest` (§14 da revisão funcional), com dois webhooks do mesmo pagamento num servidor `php -S`: o segundo espera a trava consultiva do primeiro, e há uma baixa, uma tarifa e um alerta. Os demais testes de ordem continuam sequenciais.
- Defeito do original reproduzido: em `keepalive`, sem simulação e sem chave da plataforma, `platform()` lança `BILLING_DISCONNECTED` fora do `catch` e o cron falha (testado em `test_keepalive_em_producao_sem_chave_propaga_billing_disconnected_como_o_original`).
- **Valor recebido do honorário no webhook** (REV-019, **decisão definitiva**, §16 da revisão funcional): o original grava `(Number(h.value) * ratio).toFixed(2)` em ponto flutuante no webhook e `fromCents(Math.round(cents(h.value) * ratio))` na baixa manual, que divergem em R$ 0,01. Exemplo: honorário de 10,10 com 5% retido (`ratio` 0,95; exato 9,595): 9,59 no webhook do original e 9,60 na baixa manual. Aqui os dois caminhos usam centavos com arredondamento meio para cima (`Billing/BillingUtil::receivedValue`, chamado por `TenantAsaasService` no webhook e por `BillsService` na baixa manual) e gravam 9,60. A decisão fica: o cálculo em centavos é o matematicamente correto e elimina a inconsistência entre os dois caminhos do original. **Para reverter** (reproduzir o original byte a byte), troque só a chamada do webhook em `TenantAsaasService` por `Js::toFixed((float) $h->value * $ratio, 2)`; a baixa manual já é igual à do original. Teste que fixa o comportamento atual: `Review/WebhooksReviewTest`.
- **Confirmado e depois recebido** (REV-007, defeito do original corrigido): com a cobrança já baixada, um evento de status de precedência maior (`CONFIRMED` → `RECEIVED`, no cartão ou na Efí) só atualiza `chargeStatus`, sem repetir baixa, tarifa nem alerta. No original o status ficava `CONFIRMED` e a conciliação dos escritórios o "corrigia" em toda execução.
- **Webhook em formulário** (REV-021): em `/api/v1/webhooks` o corpo `x-www-form-urlencoded` é lido como o `urlencoded({ extended: false })` do original (`Qs::parsePlain`): `payment[id]` fica como chave literal.
- `Schemas::checkAdjustments` usa `fdiv` para que `installmentCount: 0` produza erro de validação (como o `Infinity` do JS) em vez de `DivisionByZeroError`.

## Pendências

Situação conferida em 10/11/2026. Resolvido e retirado: a concorrência real de baixa, agora testada com dois webhooks simultâneos do mesmo pagamento num servidor de verdade (`AsaasConcorrenciaTest`: uma baixa, uma tarifa, um alerta; §14 da revisão funcional).

- **Asaas real.** *Comportamento atual:* modo simulado fora de produção; a chave é conferida com `Http::fake` (`InstallTest`, `AsaasTest`). *Risco:* depende de credenciais, fora do escopo deste ambiente. *Próximo passo:* homologação com chave sandbox.
