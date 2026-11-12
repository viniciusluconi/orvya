# Módulo: planos, cupons e assinatura da plataforma

> O submódulo de aquisição (`modules/acquisition/*`, `packages/shared/src/acquisition.ts`) foi portado e depois removido por completo, junto com o painel de consentimento de cookies, por decisão do responsável pelo projeto (migration `2026_11_10_100000_remove_acquisition_tracking`; ver `docs/DOCUMENTO_MESTRE.md`). As linhas abaixo que o citam ficam como histórico da portabilidade.

## Origem e destino

| Original (`orvya-main`) | Novo (`orvya-php/backend`) |
| --- | --- |
| `modules/plans/plans.controller.ts` | `app/Modules/Plans/PlansController.php`, `PlansAdminController.php`, `routes.php` |
| `modules/plans/plans.service.ts` | `app/Modules/Plans/PlansService.php` |
| `modules/plans/commercial-offer.ts` | `app/Modules/Plans/CommercialOffer.php` |
| `modules/plans/plans.module.ts` | `app/Modules/Plans/PlansModule.php` (job `subscriptions.repriceBatch`) |
| `schemas/superadmin.ts` (planos) | `app/Modules/Plans/Schemas.php` |
| `modules/coupons/*` | `app/Modules/Coupons/CouponsController.php`, `CouponsService.php`, `routes.php` |
| `packages/shared/src/schemas/coupons.ts` | `app/Modules/Coupons/Schemas.php`, `app/Core/Shared/Coupons.php` |
| `subscription/subscription.controller.ts` | `app/Modules/Subscription/SubscriptionController.php` |
| `subscription/billing-admin.controller.ts` | `BillingAdminController.php` + `BillingAdminQueries.php` |
| `subscription/subscription.service.ts` | `SubscriptionService.php` (crons `subscriptions.applyScheduled`, `trial.expire`, `limits.expire`) |
| `subscription/billing-events.service.ts` | `BillingEventsService.php` (processador `PLATFORM` do pipeline de webhooks) |
| `subscription/dunning.service.ts` | `DunningService.php` (cron `subscriptions.dunning`) |
| `subscription/invoices-admin.service.ts` | `InvoicesAdminService.php` (job `billing.invoice.verify`, `toCsv`/`brDate`/`brNum`) |
| `subscription/metrics.service.ts` | `MetricsService.php` (cron `platform.metrics.snapshot`) |
| `subscription/reconcile.service.ts` | `ReconcileService.php` (crons `asaas.reconcile`, `asaas.reconcile.tenants`, job `asaas.reconcile.run`) |
| `subscription/lifecycle.service.ts` | `TenantLifecycleService.php`, `NotificationTransaction.php` |
| `subscription/billing.util.ts` | `BillingUtil.php` |
| `subscription/subscription.module.ts` | `SubscriptionModule.php` |
| `packages/shared/src/schemas/subscription.ts` (parte A1) | `app/Modules/Subscription/Schemas.php` |
| `modules/acquisition/*` | `app/Modules/Acquisition/AcquisitionService.php`, `AcquisitionController.php`, `AcquisitionPrivateController.php`, `AcquisitionAdminController.php`, `Schemas.php`, `routes.php`, `AcquisitionModule.php` (crons `acquisition.deliver`, `acquisition.expire`) |
| `packages/shared/src/acquisition.ts` | `app/Core/Shared/Acquisition.php` (regras) + `Modules/Acquisition/Schemas.php` (Zod) |
| `packages/shared/src/planPricing*` | `app/Core/Shared/PlanPricing.php` |

O trabalho parcial anterior (Plans, Coupons, `SubscriptionService`, `BillingUtil`, `TenantLifecycleService`, `Schemas`) foi conferido contra o original e aproveitado. Correções feitas nele: query `flatQuerySchema` vazia chegava como `stdClass` (erro 500 em `GET /superadmin/plans`), e os cálculos de valores devidos passaram a centavos (abaixo).

## Rotas

79 rotas do inventário (`docs/inventario/rotas.json`): planos 12, cupons 5, assinatura 58, aquisição 4. A conferência de `php artisan orvya:routes` contra o inventário deu **79 iguais, 0 divergências** de método, caminho, `public`, `noTenant`, `allowReadOnly`, `office`, `platform`, `platformAreas` e status. Os 12 jobs e crons do inventário (padrões incluídos) estão registrados.

O controller de aquisição tem 8 rotas. O inventário lista 4 porque não captura decorators na mesma linha. As outras 4 também foram portadas: `GET /public/acquisition` (`Cache-Control: no-store`), `POST /public/acquisition`, `POST /public/acquisition/stage` (públicas) e `POST /acquisition/complements`.

## Critérios de conclusão

- Todas as rotas e jobs do escopo registrados, com as mesmas flags do inventário.
- Prévia e efetivação usam o mesmo cálculo: `previewCheckout`/`checkout` e `preparePlanChange` (prévia e troca) geram o mesmo `quoteToken`. O token recusado devolve 409 `PREVIEW_CHANGED`.
- Valores devidos em centavos inteiros: pro-rata (metade-para-par, exato), crédito de mensal para anual, MRR anual/12, desconto de cupom, estorno (restante e acumulado), divergência de valor na conciliação e somas de métricas e régua.
- Asaas chamado pelos nomes do original (`App\Modules\Asaas\AsaasService`, `WebhooksService`, `TenantAsaasService::simulatedPayload`, `SimulatedAsaasGateway`), resolvidos sob demanda. O processador `PLATFORM` é registrado no `WebhooksService` por `resolving()`.
- Nenhuma chamada externa real nos testes: modo simulado do Asaas e `Http::fake` para a Meta.

## Testes (resultado real, um arquivo por vez)

| Arquivo | Origem | Resultado |
| --- | --- | --- |
| `tests/Feature/PlansTest.php` | `plans.api.test.ts`, `plan-promotion.test.ts` | 6 passed |
| `tests/Feature/CouponsTest.php` | `coupons.api.test.ts` + desconto em centavos | 6 passed |
| `tests/Feature/SubscriptionTest.php` | `subscription.api.test.ts`, `billing-events.test.ts`, `invoices-admin.csv.test.ts`, trial e limites | 27 passed |
| `tests/Feature/SubscriptionIntegrityTest.php` | `subscription-integrity.api.test.ts`, parte de `billing-notification-recovery.api.test.ts` | 19 passed |
| `tests/Feature/SubscriptionAdminTest.php` | rotas do Super Admin sem caso no original (emissão avulsa, reenvio, vencimento, cancelamento, estorno, agendamento, reativação, régua, conciliação, webhooks, permissões) | 8 passed |
| `tests/Feature/SubscriptionCardPaymentTest.php` | pagamento da fatura com o cartão digitado no Orvya (sem caso no original): aprovado, recusado, validação, escopo, fatura PIX paga com cartão, resposta inconclusiva, resposta perdida, limite de tentativas e token fora do webhook | 9 passed |
| `tests/Feature/AcquisitionTest.php` | `acquisition.api.test.ts`, `acquisition.test.ts` | 14 passed |
| `tests/Feature/SignupTest.php` | (Auth, consome AcquisitionService/BillingUtil/CommercialOffer) | 8 passed |
| `tests/Feature/GoogleAuthTest.php` | (Auth) | 25 passed |
| `tests/Feature/HealthTest.php` | (Health, consome CommercialOffer) | 6 passed, 1 failed (ver pendências) |

`tests/Feature/PlanosFixtures.php` contém as fixtures e o gateway simulado com falha programada (`FalhaSimulatedGateway`, `AsaasServiceComFalha`). Eles substituem os `vi.spyOn(SimulatedAsaasGateway.prototype, ...)` do original e só são usados nos testes.

## Checkout dentro do Orvya (cartão, Pix e boleto)

Decisão do responsável pelo projeto (12/11/2026): a contratação acontece numa página só (`/app/plan/checkout`), no padrão dos checkouts de SaaS, e nenhuma forma de pagamento leva para a página do Asaas. A tela tem os dados de cobrança (resumidos quando completos, com "Alterar"), a escolha entre cartão, Pix e boleto em blocos, o botão de pagar e o resumo do pedido com o ciclo, a economia do anual em relação ao mensal, o total de hoje, a renovação e o que o plano inclui.

- **O método de cobrança não mudou.** A contratação continua criando a assinatura no Asaas como antes (`POST /subscription/checkout`); para quem escolhe cartão, a recorrência remota segue em `UNDEFINED` (`BillingUtil::hostedBillingType`), o que mantém a troca de plano, de valor e de vencimento sem tokenização.
- **Cartão sem tokenização e sem guarda no Orvya.** A primeira fatura (e qualquer fatura em aberto, pela página de planos) é paga em `POST /subscription/invoices/:id/card`, que chama `POST /v3/payments/{id}/payWithCreditCard` do Asaas com `creditCard` e `creditCardHolderInfo` (CPF/CNPJ, celular, CEP e número do titular; sem e-mail próprio, vale o de cobrança). Os dados atravessam o backend só nessa requisição: não são gravados, não entram em log (corpo marcado com `#[\SensitiveParameter]`, sem log de corpo no `AsaasClient`), não voltam na resposta nem nos erros, e o evento interno do pagamento sai sem `creditCard`. No navegador, o formulário fica só em memória (sem rascunho, sem cache de mutação) e é limpo depois da aprovação. Como a API do Asaas exige a chave, o cartão passa pelo backend: pelo guia PCI-DSS do próprio Asaas, essa integração mantém a infraestrutura do Orvya no escopo PCI (HTTPS obrigatório e nada de dados de cartão em logs, monitoramento ou backups).
- **Renovação.** Sem tokenização não há cartão salvo: a fatura de cada renovação continua sendo gerada pelo Asaas e é paga no Orvya ("Pagar fatura" abre cartão, Pix ou boleto num modal). As formas oferecidas seguem a fatura: `UNDEFINED` aceita as três; PIX ou boleto aceitam a própria forma e o cartão (a API passa a cobrança para `UNDEFINED` antes do cartão, sem mudar a forma do plano).
- **Proteções.** Trava `lock:subscription:<tenantId>` (a mesma da contratação), no máximo 5 tentativas de cartão por escritório em 15 minutos e 20 por dia (`RateLimitService`), prazo de 60 s na chamada de cartão (o mínimo pedido pelo Asaas) e nenhuma repetição automática: com resposta inconclusiva, a API consulta a cobrança e bloqueia nova tentativa na mesma fatura por 2 minutos (`CARD_PAYMENT_VERIFYING`), porque o Asaas não trata o pagamento com cartão como idempotente. A auditoria (`subscription.invoice.card`) registra só o resultado (`APPROVED`, `ANALYSIS`, `DECLINED`, `UNCERTAIN`). O `WebhooksService` descarta `creditCardToken` dos eventos recebidos, caso a tokenização venha a ser ativada na conta.
- **Resultado.** Cartão aprovado entra no mesmo pipeline dos webhooks (`applyRemotePayment`) e ativa o plano na hora; em análise, a tela avisa e o webhook conclui. Recusa volta como 422 `CARD_DECLINED` com a mensagem do Asaas, e a nova tentativa paga a mesma fatura, sem outra contratação. Pix e boleto mostram o QR Code e a linha digitável na própria página, e a assinatura é consultada até a confirmação.
- **Compatibilidade.** `GET /subscription` devolve `cardInApp: true`. Sem esse campo (frontend publicado antes do backend), a tela mantém o cartão na página segura do Asaas.
- **Simulado e sandbox.** No modo simulado, `SimulatedAsaasGateway::payWithCreditCard` recusa os cartões de recusa do sandbox (`5184019740373151`, `4916561358240741`) e aprova os demais, gerando a cobrança do ciclo seguinte como "Simular pagamento".
- A rota nova não faz parte do inventário do original (`docs/inventario/rotas.json`).

## Divergências e decisões

- **Centavos em vez de `Number`** (REV-020, **decisão definitiva**, §16 da revisão funcional; no pro-rata mensal → anual, 46 divergências de ±R$ 0,01 em 43.904 combinações sintéticas, `review/webhooks/prorata_*`, e nenhuma com os preços do seed): o original calcula com ponto flutuante (`Math.round`, `roundHalfEven` com tolerância 1e-9). Aqui o cálculo é exato em inteiros (`Subscription/BillingUtil::proration` e `yearlyUpgradeCharge`). Nos casos de ruído de ponto flutuante o resultado pode diferir em R$ 0,01 do original, a favor do valor matematicamente correto. Exemplo da combinação sintética: troca de mensal de R$ 139,90 para anual de R$ 249,00 com 21 de 28 dias restantes; exato 249 − 139,90 × 21/28 = 144,075 → **144,08** aqui; em ponto flutuante o original chega a `144.07499999999998863` e cobra **144,07**. Outros casos: um percentual de cupom cujo produto em float cai em `x,xx4999…`, ou um empate de pro-rata fora da tolerância. A decisão fica: o original era inconsistente com o seu próprio arredondamento declarado. **Para reverter**, troque o corpo de `yearlyUpgradeCharge` por `round2(newPrice − currentPrice × daysRemaining / daysPeriod)` em float (`Math.round((n + Number.EPSILON) * 100) / 100` do `billing.util.ts`) e o de `proration` pelo `roundHalfEven` de float com tolerância 1e-9; `review/webhooks/prorata_php.php` confere o resultado contra a saída do original (`ts.csv`).
- **Conciliação assíncrona** (`POST /superadmin/billing/reconciliation/runs`): o original roda em `setImmediate` no mesmo processo. Aqui o run vai para a fila (`asaas.reconcile.run`, já registrado). Sem fila disponível, executa na própria requisição para não deixar o run travado em `RUNNING`.
- `recordRegistration`, `recordFirstPurchase` e `acquisitionVisitorId` saíram com a remoção do rastreamento de aquisição (documento mestre, §3).
- Defeito do original corrigido: em `previewCheckout`, um preço negociado num ciclo sem linha no catálogo lia `prices.find(...)!.value` e dava 500. Agora responde 422 `VALIDATION_ERROR` no campo `cycle` ("Este plano não tem preço de tabela neste ciclo. Escolha outro ciclo ou fale com o suporte."), pelas rotas do escritório e do Super Admin (§13 da revisão funcional).
- `GET /superadmin/dashboard` (`mrrSeries`) é do módulo Superadmin e não foi testado aqui.
- Casos do original não portados: queda do processo após o commit e Redis fora (`asyncChild`), e a constraint temporária na outbox (exige DDL no banco de testes). A concorrência com `Promise.all` do checkout passou a ter equivalente com dois processos em `AssinaturaConcorrenciaTest` (§14 da revisão funcional). Dos testes de recuperação de notificação ficou o caso de reprocessamento sem duplicar o e-mail.
- `brDateTime` (sem uso no escopo) usa `d/m/Y H:i` em America/Sao_Paulo no lugar de `toLocaleString('pt-BR')`.

## Pendências

Situação conferida em 10/11/2026. Resolvido e retirado: a falha do `HealthTest` de `readyz` com cadastro de bancos corrompido (passa; e o comportamento das rotas comuns com o cadastro ilegível ficou coberto em `DatabaseAdminTest`) e o `tests/Feature/AcessoDoubles.php`, apagado. Também retirado: o `GET /superadmin/dashboard` (`mrrSeries`), coberto em `SuperadminDashboardTest` com assinaturas de valores conhecidos (§14 da revisão funcional). Em 10/11/2026 (noite), também a prévia do checkout com preço negociado fora do catálogo, que passou a responder 422 (§13 da revisão funcional).

- **Queda do processo após o commit e Redis fora (`asyncChild`)** (ver "Divergências e decisões"). *Comportamento atual:* a concorrência do checkout está coberta com dois processos (`AssinaturaConcorrenciaTest`, §14 da revisão funcional): a contratação é serializada pela trava `lock:subscription:<tenantId>` no Redis, não por `RequestIntent`, e o segundo pedido simultâneo recebe 409 `SUBSCRIPTION_BUSY`. A queda do processo entre o commit e a criação remota, e o Redis fora durante o checkout, continuam sem teste. *Risco:* baixo a médio (com o Redis fora, a trava não é obtida e o checkout responde erro; uma queda no meio deixa a assinatura `PENDING_PAYMENT`, que o checkout seguinte retoma). *Próximo passo:* teste que derruba o processo do servidor `php -S` depois do primeiro commit e confere a retomada.
