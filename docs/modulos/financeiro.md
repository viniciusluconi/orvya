# Financeiro, faturamento e cobranças

| Original | Novo |
| --- | --- |
| `apps/api/src/modules/financial/financial.controller.ts` | `backend/app/Modules/Financial/FinancialSettingsController.php`, `FinancialEntriesController.php`, `FinancialBillsController.php`, `routes.php` |
| `modules/financial/settings.service.ts` | `backend/app/Modules/Financial/FinancialSettingsService.php` |
| `modules/financial/entries.service.ts` | `backend/app/Modules/Financial/EntriesService.php` |
| `modules/financial/bills.service.ts` | `backend/app/Modules/Financial/BillsService.php` |
| `modules/financial/cashflow.service.ts` | `backend/app/Modules/Financial/CashFlowService.php` (ExcelJS → PhpSpreadsheet) |
| `modules/financial/financial.module.ts` e crons dos construtores | `backend/app/Modules/Financial/FinancialModule.php` |
| `packages/shared/src/schemas/financial.ts` e `previewSchema` do controller | `backend/app/Modules/Financial/Schemas.php` |
| `modules/billing/billing.controller.ts` | `backend/app/Modules/Billing/HonorariesController.php`, `ExpensesController.php`, `BillingSummaryController.php`, `routes.php` |
| `modules/billing/billing.service.ts` | `backend/app/Modules/Billing/BillingService.php` |
| `modules/billing/util.ts` | `backend/app/Modules/Billing/BillingUtil.php` |
| `packages/shared/src/schemas/billing.ts` | `backend/app/Modules/Billing/Schemas.php` |
| `modules/charges/charge-gateway.ts` | `backend/app/Modules/Charges/ChargeGateway.php`, `ChargeDetailsGateway.php`, `ChargeMirrorGateway.php`, `SimulatableGateway.php`, `ChargeGatewayUtils.php` |
| `modules/charges/charge-provider.registry.ts` | `backend/app/Modules/Charges/ChargeProviderRegistry.php` |
| `modules/charges/provider-charge-mirror.service.ts` | `backend/app/Modules/Charges/ProviderChargeMirrorService.php` |
| `modules/charges/charges.module.ts` (jobs do `onModuleInit`) | `backend/app/Modules/Charges/ChargesModule.php` |

**Rotas:** 53 de 53. `/financial` tem 39 (13 de configurações, 16 de lançamentos, transferências e fluxo de caixa, 10 da central de cobrança e faturas); faturamento tem 14 (`/honoraries` 5, `/expenses` 8, `/billing/summary` 1). Método, caminho, atributos de acesso e status foram comparados entre `php artisan orvya:routes` e `docs/inventario/rotas.json`, sem diferença. O módulo `charges` não tem controller; as 23 rotas da aba Cobranças são de `asaas/tenant-charges.controller.ts` e foram portadas no módulo Asaas.

**Jobs:** `bills.overdue` (`0 8 * * *`), `financial.recurring` (`0 1 * * *`), `efi.charges.sync` (`*/30 * * * *`), `efi.charges.sync.full` (`0 3 * * *`) e o job `efi.charges.sync.account`.

**Critérios de conclusão:** contrato de entrada e saída igual ao original (nomes, status, mensagens); dinheiro em centavos inteiros (`App\Core\Shared\Money`), como o original; isolamento por escritório; permissões `financial.access` e `honoraries.access`; visibilidade de processo; recorrência, transferências, numeração de faturas, retenções, baixa e estorno; planilha do fluxo de caixa; espelho das cobranças com trava por conta; crons que isolam a falha de um escritório ou conta.

## Testes

Executados por caminho, um arquivo de cada vez, em 2026-11-09:

| Arquivo | Resultado | Cobre |
| --- | --- | --- |
| `tests/Feature/FinancialTest.php` | 12 aprovados, 339 asserções | Categorias, contas, centros de custo, anexos, lançamentos, totais, proteção por cobrança ativa, recorrência, transferências, fluxo de caixa, XLSX, impressão pela central de relatórios, esquemas |
| `tests/Feature/FinancialBillsTest.php` | 7 aprovados, 209 asserções | A faturar, emissão, retenções, numeração, PDF (blocos enviados ao gerador), baixa, estorno, cancelamento, `bills.overdue`, falha isolada nos crons, permissões e isolamento |
| `tests/Feature/BillingTest.php` | 8 aprovados, 133 asserções | Honorários, despesas, multipart por linha, anexos, KPIs, gravação condicional, permissões, visibilidade, utilitários |
| `tests/Feature/ChargesTest.php` | 13 aprovados, 141 asserções | Espelho (gravação, comparação estável, sincronização, trava, conta ocupada, datas de pagamento, leitura, situação, limpeza), crons e job por conta, registro de provedores, utilitários; integração Efí sobre `EfiFake` nas rotas `/financial/charges` |
| `tests/Feature/ReportsTest.php` (do módulo Relatórios) | 13 aprovados, 59 asserções | Rodado sem alterações, para conferir o uso de `CashFlowService` |

Origem dos casos: `financial.api.test.ts`, `billing.api.test.ts`, `entry-attachments.test.ts`, `cron-isolation.test.ts`, `office-authorization.test.ts` e `.api.test.ts` (faturamento), `query-contracts.api.test.ts`, `review.api.test.ts` e o primeiro caso de `efi-sync.api.test.ts`.

**Não portado:**

- "100 faturas simultâneas" de `financial.api.test.ts`: o PHPUnit roda em um processo só. Há teste sequencial da numeração; a concorrência real não foi exercida. O SQL de numeração (`INSERT ... ON CONFLICT ... RETURNING`) é o mesmo do original.
- Demais casos de `efi-sync.api.test.ts`, `tenant-charges.api.test.ts`, `webhook-concurrency.api.test.ts` e `tenant-alert-atomicity.api.test.ts`: exercitam Efí e Asaas (webhooks, certificado, extrato) e ficam com as suítes desses módulos.
- Telas não conferidas no navegador. O PDF da fatura foi testado até os blocos enviados ao gerador (`Http::fake`), sem gerar o arquivo no serviço Node.

## Divergências

- `BillsService::markPaid` recebe `bool $inTransaction` no lugar do `client` (transação Prisma). Nenhum outro módulo do original usa esse argumento.
- `ProviderChargeMirrorService` trata `150` e `150.0` como iguais ao comparar a cobrança com o JSONB. No JavaScript os dois já são o mesmo número.
- `BillingService::filesByRow` aceita `files_1` e `files_1[n]`, além dos nomes do original: o PHP troca o ponto por sublinhado e a interface envia campo repetido como `nome[]`.
- Valor numérico em JSON com três ou mais casas decimais: resolvido pelo REV-006 (`Js::toFixed`, a mesma expansão binária do `toFixed(2)` do original).
- Sem campos para gravar, `EntriesService::update` não executa o `UPDATE`. Sem efeito visível: a tabela não tem `updatedAt`.

**Comportamentos do original mantidos, que parecem defeito:**

- A despesa devolve `attachmentKeys` no JSON (chaves internas do armazenamento), o que o lançamento financeiro evita.
- Anexo de despesa é removido pela posição, sem a proteção contra alteração concorrente que o lançamento tem.
- `deleteAccount` apaga espelho, extrato e conta em comandos separados, sem transação.

**Corrigido nesta etapa:** `ProviderChargeMirrorService::sync` falhava em toda sincronização (`"$begin…$today"`: o PHP lê `…` como parte do nome da variável); despesa com mais de um arquivo na mesma linha perdia os anexos, porque `files_0[0]` não era reconhecido; três expectativas erradas nos testes (chave de anexo de outro escritório, `startDate` em ISO completo e contagem da série mensal: são 29 ocorrências).

## Pendências

Os três comportamentos do original listados acima esperam decisão do responsável (análise, correção proposta e teste na §10 da revisão funcional):

- **`attachmentKeys` da despesa no JSON.** *Comportamento atual:* `GET /expenses/:id` e a listagem devolvem as chaves internas do armazenamento (confirmado em 10/11/2026). *Risco:* baixo (a chave não dá acesso sem credenciais do S3, mas expõe a organização interna e diverge do lançamento, que esconde). *Próximo passo:* §10.
- **Anexo de despesa removido pela posição**, sem a proteção contra alteração concorrente do lançamento. *Risco:* baixo (duas pessoas removendo anexos da mesma despesa ao mesmo tempo podem remover o errado). *Próximo passo:* §10, junto com o anterior.
- **`deleteAccount` sem transação.** *Comportamento atual:* apaga espelho de cobranças, extrato e conta em comandos separados, depois de conferir lançamentos e transferências sem bloqueio. *Risco:* baixo a médio (um lançamento criado entre a conferência e a exclusão faz a FK recusar a conta depois de o espelho e o extrato já terem sido apagados). *Próximo passo:* §10.
