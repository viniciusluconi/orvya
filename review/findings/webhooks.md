# Revisão WHK: webhooks, cobranças e assinatura da plataforma

Revisor: área WHK. Base: `/root/orvya-php` (Laravel) × `/root/orvya/apps/api` (original, só leitura). Data: 2026-11-09.

## 1. Escopo coberto e o que não foi verificado

### Coberto

- **Recepção HTTP** (PHP × TS lado a lado e curl contra o demo): `POST /webhooks/asaas`, `/webhooks/asaas/platform`, `/webhooks/asaas/tenant/{tenantId}`, `/webhooks/efi/tenant/{tenantId}/{token}`. Conferi a ordem token → IP, o `sha256` comparado em tempo constante (`Crypto::safeEqual`), o 401 `WEBHOOK_UNAUTHORIZED`, o 403 `WEBHOOK_IP_FORBIDDEN`, a resposta 200 `{received:true, ignored:true}` para escritório inexistente ou excluído, o 400 de JSON malformado e de payload sem `id`/`event`, o 413 acima de 256 KB (`ParseRequest`) e o `TrustProxies` com as mesmas faixas do `trust proxy` do original.
- **Pipeline** `WebhooksService`: ingest com unicidade `provider+externalId`, `IGNORED` para conta de outro escritório, enfileiramento de `asaas.webhook.process` (delay 15 s, 8 tentativas, backoff exponencial), processamento depois da resposta, claim atômico, CAS da lease, `sweep` e `reprocess`, além do controller de reprocessamento do Super Admin.
- **Escopo PLATAFORMA** (`BillingEventsService`): `targetStatus`, guarda de ordem (precedência, `lastEventAt`, eventos de reset), `reconcilePaidAccess`, OVERDUE → PAST_DUE, notificações transacionais com chave de idempotência e estorno parcial acumulado.
- **Escopo TENANT** (`TenantAsaasService::handleEvent`): advisory lock por pagamento, `FOR UPDATE` em `FinancialEntry`/`Bill`, conferência de identidade, guarda de ordem, baixa de `Bill`, `FinancialEntry`, `Honorary.receivedValue` com retenção, `Expense` → REIMBURSED, tarifa `asaas-fee:<id>` única, alerta "Boleto pago" e o estorno ou a baixa em dinheiro desfeita.
- **Efí**: `EfiWebhooksController`, `EfiNotificationsService` (dedup `efi_<charge>_<eventId>`, fila em caso de falha, 503 quando a fila também está fora), `EfiStatus`, `ProviderChargeMirrorService::upsert`.
- **Gateways**: `SimulatedAsaasGateway` × simulado do TS (campos `netValue` 0,9801, `paymentDate`/`clientPaymentDate`/`confirmedDate`, `refundedValue`, parcelas, `installment`, próximo ciclo ao pagar) e `RealAsaasGateway` × real do TS (paginação, `confirmedCreation`, consulta por `externalReference` em erro ambíguo, 404 → null). Os campos que o código consome existem nos dois.
- **Assinatura**: `upsertInvoiceFromPayment`, `createRemoteSubscription`, `preparePlanChange`/`changePlan`/`updateRemoteValue` (pro-rata), `cancel`/`cancelNow`/`applyCancellation`/`undoCancel`, `reactivate`, `withLock`, `DunningService`, `ReconcileService` (PLATFORM e TENANTS), `CouponsService` (quote/reserve/release), `TenantLifecycleService`.
- **Dinheiro**: `Money::round` (half-up como `Math.round`), `BillingUtil::proration` (centavos, metade-para-par), `yearlyUpgradeCharge` e `monthlyValue`. Fiz uma comparação numérica PHP × TS em 43.904 combinações sintéticas e 23.128 com os preços reais do seed.
- **Concorrência**: teste com dois processos reais (`pcntl_fork`): três eventos de recebimento do mesmo pagamento processados ao mesmo tempo.

### Não verificado (e por quê)

- `TenantChargesService` em detalhe (carnês, reenvio, NFS-e, boletos em PDF, `settle`, `changeDueDate`), `MetricsService` e `PlansService`. Ficaram fora por tempo; li só o necessário para os fluxos de pagamento.
- `RealEfiGateway`/`EfiClient` campo a campo contra a API Efí. Não há chamada real permitida, e os testes existentes (`EfiTest`, `EfiGatewayTest`) já usam fakes.
- Checkout de ponta a ponta no demo. Não fiz para não mudar o estado da assinatura dos escritórios fictícios (Oliveira está em TRIAL e pode ser usado por outras áreas). Os fluxos de assinatura foram exercitados no banco de teste via PHPUnit.
- Webhook com token válido via curl no demo. Os tokens só existem como hash (ou cifrados), e o demo não tem nenhum `WebhookEvent` nem conta com cobrança habilitada. Os cenários com token válido estão nos testes PHPUnit (`AsaasTest` e o novo `WebhooksReviewTest`).
- Frontend das telas de assinatura e cobranças (outra área).

**Avaliação geral:** o porte dessa área é muito fiel, quase linha a linha. Não encontrei pagamento duplicado, pagamento perdido, cobrança em valor errado nem assinatura em estado incorreto que seja exclusivo do Laravel. Os problemas abaixo são, na maioria, defeitos herdados ou divergências pequenas.

## 2. Problemas

### WHK-01: cobrança confirmada e depois recebida fica "CONFIRMED" para sempre, e a conciliação de escritórios a "corrige" todo dia sem convergir (defeito herdado)

- **Gravidade:** média (defeito herdado; não muda dinheiro, mas o status fica errado e o ruído de conciliação é permanente).
- **Módulo:** Asaas (escopo TENANT) e Subscription/Reconcile.
- **Onde:**
  - `backend/app/Modules/Asaas/TenantAsaasService.php:926`: retorno antecipado `PROCESSED` quando o status atual já é pago, sem gravar o novo `chargeStatus`.
  - `backend/app/Modules/Subscription/ReconcileService.php:256`.
  - Original: `apps/api/src/modules/asaas/tenant-asaas.service.ts:666` e `subscription/reconcile.service.ts:197`.
  - Afeta o job `asaas.reconcile.tenants` (03:30), o `chargeStatus` do lançamento ou da fatura (telas Financeiro e Faturas) e o painel Super Admin > Conciliação.
- **O que acontece:**
  1. No cartão (`PAYMENT_CONFIRMED` seguido de `PAYMENT_RECEIVED`) e na Efí (`identified`/`approved` → `paid`), o segundo evento cai no retorno antecipado e o `chargeStatus` fica `CONFIRMED`.
  2. A conciliação TENANTS compara `CONFIRMED` (local) com `RECEIVED` (remoto) e vê precedência maior. Então gera `STATUS_MISMATCH` com `fix`, injeta um `PAYMENT_RECEIVED` sintético (novo `WebhookEvent` `ASAAS_RECONCILE`), que de novo não altera nada, e marca o item como `AUTO_FIXED`.
  3. Isso se repete em toda execução, sem fim, e inflaciona `divergences`/`autoFixed`.
- **O que deveria acontecer:** o recebimento posterior grava `chargeStatus = RECEIVED` (precedência maior), ou a conciliação trata `CONFIRMED`/`RECEIVED` como equivalentes para a baixa.
- **Evidência:** `WebhooksReviewTest::test_defeito_herdado_confirmado_depois_recebido_fica_confirmado_e_conciliacao_repete_todo_dia` passa:
  - `chargeStatus` = `CONFIRMED` depois de CONFIRMED + RECEIVED;
  - duas execuções de `ReconcileService::start('TENANTS')` geram 2 itens `AUTO_FIXED` para o mesmo pagamento;
  - continua `CONFIRMED`, e há pelo menos 2 `WebhookEvent` `ASAAS_RECONCILE`.
- **Correção sugerida:** no ramo `PAYMENT_RECEIVED|CONFIRMED`, quando já está pago e liquidado, gravar `chargeStatus` (+ `chargeLastEventAt`) se `PRECEDENCE[p.status] > PRECEDENCE[current]`, sem repetir baixa, tarifa nem alerta.
- **Risco da correção:** baixo. Precisa manter o retorno antecipado para não duplicar a tarifa nem o alerta (já coberto por `test_dois_recebimentos_simultaneos...`).

### WHK-02: `Honorary.receivedValue` no webhook usa centavos half-up, e o original usa `toFixed(2)` em ponto flutuante (diferença de 1 centavo)

- **Gravidade:** baixa (divergência intencional: o Laravel corrige uma inconsistência do original).
- **Onde:**
  - `backend/app/Modules/Asaas/TenantAsaasService.php:938` → `Billing/BillingUtil::receivedValue`.
  - Original: `tenant-asaas.service.ts:682` (`(Number(h.value) * ratio).toFixed(2)`). Já a baixa manual do original, em `financial/bills.service.ts:291`, usa `fromCents(Math.round(cents(h.value) * ratio))`.
- **O que acontece:** honorário de R$ 10,10 em fatura com 5% retido. O original grava 9,59 pelo webhook e 9,60 pela baixa manual. O Laravel grava 9,60 nos dois caminhos.
- **Evidência:**
  - `WebhooksReviewTest::test_fatura_paga_estorno_e_exclusao_tardia_seguem_o_original` confirma `receivedValue = '9.60'`.
  - `node -e '(10.1*0.95).toFixed(2)'` → `9.59`.
- **Correção sugerida:** nenhuma no Laravel; registrar como decisão. Se a paridade estrita for exigida, só o original deveria mudar.

### WHK-03: pro-rata mensal → anual pode diferir em 1 centavo com preço negociado que gera meio centavo exato

- **Gravidade:** baixa.
- **Onde:** `backend/app/Modules/Subscription/BillingUtil.php:227` (`yearlyUpgradeCharge`, inteiros) × `subscription.service.ts:581` (`round2(newPrice - curPrice*remaining/daysPeriod)`, float).
- **O que acontece:** nos casos de meio centavo exato, o float do original arredonda para baixo e o Laravel para cima. Exemplo: anual R$ 49,90, mensal atual R$ 49,90, 7 de 28 dias. O original cobra 37,42 e o Laravel 37,43.
- **Evidência:**
  - Script `review/webhooks/prorata_ts.js` (reproduz o TS) + `review/webhooks/prorata_php.php` (chama `BillingUtil`): 46 divergências em 43.904 combinações sintéticas, todas de ±0,01 e só no caso mensal → anual.
  - Com os preços reais do seed (`review/webhooks/prorata_real_ts.js`): 0 divergências em 23.128.
  - O pro-rata no mesmo ciclo não diverge.
- **Correção sugerida:** manter. O Laravel aplica a regra declarada (half-up) sem ruído de ponto flutuante.

### WHK-04: corpo `application/x-www-form-urlencoded` nos webhooks é interpretado com chaves aninhadas (o original usa `extended: false`)

- **Gravidade:** baixa (o Asaas envia JSON; a Efí envia só `notification=<token>`, que funciona igual).
- **Onde:** `backend/app/Core/Http/Middleware/ParseRequest.php:39` (`Qs::parse` estendido para todas as rotas) × `apps/api/src/main.ts:32` (`urlencoded({ extended: false })` em `/api/v1/webhooks`).
- **O que acontece:**
  - Original: `payment[id]=x` vira a chave literal `"payment[id]"`; o evento é gravado e o handler responde `IGNORED` (sem `payment`).
  - Laravel: monta `payment.id` e processa o pagamento.
- **Evidência:** `WebhooksReviewTest::test_webhook_form_urlencoded_e_interpretado_com_colchetes_aninhados` (o payload gravado tem `payment` como objeto).
- **Correção sugerida:** em `/api/v1/webhooks`, usar parse "plano" (`parse_str` sem colchetes, ou só pares chave=valor).
- **Risco:** nenhum para a Efí. O token continua obrigatório, então não há bypass de autenticação.

### WHK-05: sem renovação periódica da lease (heartbeat) no processamento de webhook

- **Gravidade:** baixa (sem impacto prático hoje; os handlers são só banco e levam milissegundos).
- **Onde:** `backend/app/Modules/Asaas/WebhooksService.php:164` (`process`) × `webhooks.service.ts` (o `setInterval` de 30 s renova `lastAttemptAt` enquanto o handler roda).
- **O que acontece:** um handler que demore mais de 10 minutos (banco travado, lock longo) teria a lease expirada pelo `sweep`, que reabre o evento como `RECEIVED` e o reprocessa em paralelo. O CAS final impede a sobrescrita do status, e os handlers são idempotentes sob advisory lock; por isso não há efeito em dinheiro.
- **Correção sugerida:** documentar a decisão (PHP síncrono, sem timer), ou renovar a lease em pontos de controle.

### WHK-06: "Reprocessar falhas" com filtro `status` diferente de FAILED não reprocessa nada

- **Gravidade:** baixa.
- **Onde:** `backend/app/Modules/Subscription/BillingAdminController.php:322-324`. No original (`billing-admin.controller.ts:434`), o `status: 'FAILED'` sobrescreve o filtro `status` vindo da tela.
- **O que acontece:**
  - Original: com `status=RECEIVED,FAILED` (ou só `RECEIVED`) no corpo, a ação ainda reprocessa todos os FAILED que batem com os demais filtros.
  - Laravel: aplica `whereIn(status)` **e** `status = FAILED`; com `status=RECEIVED` o resultado é `queued: 0`.
- **Evidência:** comparação de código (determinística). A tela só manda os filtros correntes, então só acontece se o operador estiver filtrando por outro status ao clicar.
- **Correção sugerida:** remover a chave `status` de `$b` antes de chamar `eventsWhere`.
- **Risco:** nenhum.

## 3. Divergências de contrato

| rota | campo/aspecto | original | Laravel |
|---|---|---|---|
| `POST /webhooks/asaas[/platform]`, `/webhooks/asaas/tenant/{id}`, `/webhooks/efi/tenant/{id}/{token}` | token inválido / escritório inexistente / > 256 KB / JSON malformado | 401 `WEBHOOK_UNAUTHORIZED` / 200 `{received,ignored}` / 413 `PAYLOAD_TOO_LARGE` / 400 `BAD_REQUEST` | idêntico (curl no demo, ver §6) |
| `POST /webhooks/*` (form-urlencoded) | `payment[id]=…` | chave literal, evento `IGNORED` | objeto aninhado, evento processado (WHK-04) |
| `POST /superadmin/billing/webhook-events/reprocess-failed` | filtro `status` no corpo | ignorado (sempre FAILED) | combinado com FAILED (WHK-06) |
| webhook TENANT `PAYMENT_RECEIVED` em fatura com retenção | `Honorary.receivedValue` | `toFixed(2)` float (ex.: 9,59) | centavos half-up (9,60) (WHK-02) |
| `POST /subscription/change-plan` (mensal → anual) | `prorationAmount` | float + `round2` | inteiro half-up (±0,01 só em meio centavo exato; 0 casos com os preços do seed) (WHK-03) |

## 4. Suspeitas a confirmar (sem evidência suficiente)

1. **Estorno total de cobrança de escritório mantém a tarifa** (herdado): o lançamento de saída `asaas-fee:<id>` continua liquidado depois de `PAYMENT_REFUNDED`. Depende de como o Asaas trata a tarifa no estorno (não verificável sem a API real).
2. **Estorno ou chargeback da fatura da plataforma não altera a assinatura** (herdado; parece intencional): `PAYMENT_REFUNDED` deixa a assinatura `ACTIVE` com o período pago, como no original (`WebhooksReviewTest` documenta).
3. **Reativação de assinatura SUSPENDED/PAST_DUE** (herdado): não zera `dunningStage` nem as faturas vencidas. Se `cancelAfterDays` for atingido depois, a régua ainda cancela, a menos que o Super Admin informe `graceDays`. Precisa da regra de negócio para decidir.
4. **Reativação de assinatura CANCELED com cobrança** (herdado, possivelmente intencional): libera o período (`currentPeriodEnd = agora + ciclo`) antes do pagamento da nova 1ª fatura.

## 5. Dívidas de teste observadas

- Não havia teste de **concorrência real** (processos simultâneos) no pipeline. O novo `test_dois_recebimentos_simultaneos_do_mesmo_pagamento_geram_uma_tarifa` cobre: três processos, uma tarifa, um alerta, todos `PROCESSED`.
- Não havia teste de `PAYMENT_RECEIVED_IN_CASH_UNDONE` em **fatura com honorários e despesas**, nem de `PAYMENT_DELETED` depois de pago no escopo TENANT. Agora estão cobertos.
- Não havia teste de `PAYMENT_CONFIRMED` → `PAYMENT_RECEIVED` (nem do inverso atrasado) na plataforma com contagem de e-mails `invoice-paid`. Agora estão cobertos.
- Conciliação TENANTS: não há teste de convergência, que é o que expõe WHK-01.
- `reprocess-failed` com filtros combinados: sem teste (WHK-06).

## 6. Arquivos criados

- `backend/tests/Feature/Review/WebhooksReviewTest.php`: 6 testes, todos passando (`docker compose exec -T app php artisan test tests/Feature/Review/WebhooksReviewTest.php` → 6 passed, 55 assertions):
  - `test_fatura_paga_estorno_e_exclusao_tardia_seguem_o_original` (retenção, `Expense`, `DELETED` obsoleto, `UNDONE` reabre; WHK-02);
  - `test_defeito_herdado_confirmado_depois_recebido_fica_confirmado_e_conciliacao_repete_todo_dia` (WHK-01);
  - `test_plataforma_confirmado_depois_recebido_um_unico_email_e_exclusao_tardia_ignorada` (também o estorno total);
  - `test_plataforma_confirmado_atrasado_depois_de_recebido_e_obsoleto`;
  - `test_webhook_form_urlencoded_e_interpretado_com_colchetes_aninhados` (WHK-04);
  - `test_dois_recebimentos_simultaneos_do_mesmo_pagamento_geram_uma_tarifa` (concorrência real com `pcntl_fork`).
- `review/webhooks/prorata_ts.js`, `review/webhooks/prorata_real_ts.js`: reproduzem o cálculo do original (Node, rodado fora de `/root/orvya`).
- `review/webhooks/prorata_php.php`: compara com `BillingUtil` (`docker compose exec -T app php -r "$(sed 1d review/webhooks/prorata_php.php)" < review/webhooks/ts.csv`).
- `review/webhooks/ts.csv`, `review/webhooks/ts_real.csv`: saídas do original.
- `review/webhooks/big.json`: corpo de 270 KB para o teste de 413.
- Comando curl usado no demo, para os 6 endpoints com token errado, inexistente, grande e malformado:
  `curl -s -X POST http://127.0.0.1:8088/api/v1/<rota> -H 'Content-Type: application/json' -H 'asaas-access-token: errado' -d '{"id":"evt_rev1","event":"PAYMENT_RECEIVED"}'`
  Saída: 401 / 200 ignored / 413 / 400, como no original.
