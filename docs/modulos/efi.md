# Módulo Efí Bank (Laravel)

Porte de `apps/api/src/modules/efi` (D-27, D-28; `docs/especificacao/11_EFI_BANK.md`).

## Arquivos

| Original | Novo (`backend/app/Modules/Efi/`) |
| --- | --- |
| `efi.client.ts` | `EfiClient.php`, `EfiTokenCache.php`, `EfiUpstreamError.php` |
| `efi-pix.client.ts` | `EfiPixClient.php` (`.p12` → PEM por `openssl_pkcs12_read`, arquivos temporários 0600 apagados em `finally`) |
| `efi.status.ts` | `EfiStatus.php` |
| `efi.gateway.ts` (funções) | `EfiGateway.php` (`fromEfi`, `efiCustomer`, `toEfiRef`, `EFI_CAPABILITIES`…) |
| `efi.gateway.ts` (classes) | `RealEfiGateway.php`, `SimulatedEfiGateway.php`, `EfiMetaStore.php`, `RedisEfiMetaStore.php` |
| `efi.service.ts` | `EfiService.php` |
| `efi-pix.gateway.ts` | `EfiAccountGateway.php`, `RealEfiAccountGateway.php`, `SimulatedEfiAccountGateway.php`, `EfiPixGateway.php` (`maskDocument`) |
| `efi-account.service.ts` | `EfiAccountService.php` |
| `efi-notifications.service.ts` | `EfiNotificationsService.php` |
| `efi-account.controller.ts` | `EfiAccountController.php` |
| `efi-webhooks.controller.ts` | `EfiWebhooksController.php` |
| rotas / `onModuleInit` | `routes.php`, `EfiModule.php` |
| `statementQuery`, `freshQuery`, rótulos do extrato | `Schemas.php` |

## Rotas (11, conferidas com `php artisan route:list --path=efi`)

`GET|POST|DELETE financial/efi/{accountId}/certificate`, `POST .../certificate/test`, `GET .../balance`, `GET .../statement`, `POST .../statement/sync`, `GET .../statement/export`, `GET .../statement/{lineId}`, `GET .../statement/{lineId}/receipt` (todas `#[RequireOffice('financial.access')]`; escrita de certificado só administrador) e `POST webhooks/efi/tenant/{tenantId}/{token}` (`#[PublicRoute] #[SkipCsrf]`).

Jobs e crons (`EfiModule`): `efi.notification.fetch`, `efi.statement.sync.account`, `efi.statement.sync` (`15,45 * * * *`), `efi.certificate.check` (`0 7 * * 1`).

## Critérios de conclusão

- Rotas, status e erros do original; JSON em pt-BR com datas ISO em milissegundos.
- Sem chamada real à Efí em teste (`Http::fake` + `Http::preventStrayRequests`).
- Segredos: credencial e certificado em `AsaasService::encryptAccountKey` (formato `v1:`, AAD `FinancialAccount:{id}:{tenantId}`).
- Webhook com token em tempo constante, allowlist por `SettingsService::webhookAllowlist('efi')` e corpo `x-www-form-urlencoded` (também JSON).

## Testes (resultado real, executados por caminho)

| Arquivo | Resultado |
| --- | --- |
| `tests/Feature/EfiGatewayTest.php` | 37 passed (189 assertions) |
| `tests/Feature/EfiTest.php` | 25 passed (234 assertions) |

Comando: `docker compose --project-directory orvya-php run --rm --no-deps setup php artisan test tests/Feature/<Arquivo>.php`. `tests/Feature/EfiFake.php` é a API Cobranças em memória.

Cobertura: `efi-gateway.test.ts` inteiro; `efi-notifications.test.ts`; `efi-sync.api.test.ts` (certificado, saldo, extrato, simulada, isolamento, espelho); de `efi.api.test.ts`, credenciamento e cobrança de lançamento de ponta a ponta com a baixa pela notificação, token errado, escritório inexistente, carnê por parcela e token de outra conta.

## Divergências em relação ao original

- **Token OAuth:** o original guarda em memória do processo. No PHP cada requisição é um processo curto, então `EfiTokenCache` guarda também no Redis (cifrado, com o prazo do token). Sem Redis, vale só a requisição atual. Não há deduplicação de autorização simultânea (`inflight`).
- **mTLS:** sem conexão reaproveitada por certificado (`https.Agent`): cada chamada abre TLS novo com PEM em arquivo temporário, apagado ao final.
- **`WebhooksService.tokenMatches`:** a lógica (sha256 e comparação em tempo constante) está em `EfiWebhooksController`, sem dependência da classe do Asaas.
- **`AsaasService` e `TenantAsaasService`** são resolvidos no uso (`app()`), como `ChargeProviderRegistry`, em vez de injetados no construtor.
- **`Crypto::decryptBuffer` não foi adicionado:** o certificado não usa o formato `iv+tag+dados` (`encryptBuffer`), e sim `encryptAccountKey` (v1 + AAD), como no original. `Crypto` não foi alterado.
- **Comprovante:** gerado pelo `services/engine` (`POST /v1/pdf/efi-receipt`), não em processo.

## Defeitos do original preservados

- `billetMessage` grava uma linha vazia quando a primeira palavra passa de 100 caracteres.
- A doc 11 §11.2 cita timeout de 15 s; o código (e o porte) usa 20 s em leitura e 60 s em escrita.

## Pendências

Situação conferida em 10/11/2026: nada desta lista foi resolvido; credenciais da Efí estão fora do escopo deste ambiente.

- **Homologação real não executada.** *Comportamento atual:* o handshake mTLS, os escopos e o formato real das respostas só foram exercitados com `Http::fake` (o teste confere as opções `cert`/`ssl_key` e o PEM gerado). *Risco:* alto no primeiro uso real (erro de formato só aparece com a Efí). *Próximo passo:* homologar com uma conta sandbox da Efí os pontos de §11.7.1 e §11.11.1.
- **`.p12` com algoritmos legados (RC2) em OpenSSL 3.** *Comportamento atual:* `openssl_pkcs12_read` recusa, como o Node 17+ fazia. *Risco:* médio (escritório com certificado antigo não consegue credenciar). *Próximo passo:* testar com um certificado real exportado pela Efí e, se recusado, orientar a reexportação ou carregar o provider `legacy` do OpenSSL.
- **Casos de `efi.api.test.ts` de rotas de outros módulos.** *Comportamento atual:* espelho, isolamento e crons da Efí estão em `ChargesTest`; cancelamento e simulação pelo lançamento, conciliação noturna e o painel de carnê no Super Admin não têm caso com a Efí. *Risco:* baixo a médio. *Próximo passo:* acrescentar esses casos em `ChargesTest` e `SuperadminTest` com o `EfiFake`.
