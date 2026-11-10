# Processos, atendimentos e busca

## Origem → destino

| Original (`orvya-main/`) | Novo (`orvya-php/backend/`) |
| --- | --- |
| `apps/api/src/modules/matters/matters.controller.ts` | `app/Modules/Matters/MattersController.php`, `routes.php` |
| `.../matters/matters.service.ts` | `app/Modules/Matters/MattersService.php` |
| `.../matters/matter-overview.service.ts` | `app/Modules/Matters/MatterOverviewService.php` |
| `.../matters/movements.controller.ts`, `movements.service.ts` | `app/Modules/Matters/MovementsController.php`, `MovementsService.php` |
| `.../matters/demands.controller.ts` | `app/Modules/Matters/DemandsController.php`, `EconomicIndexesController.php` |
| `.../matters/demands.service.ts` | `app/Modules/Matters/DemandsService.php` |
| `.../matters/matters.util.ts` | `app/Modules/Matters/MattersUtil.php` |
| `.../matters/court-data.provider.ts` | `CourtDataProvider.php` (interface), `MockCourtDataProvider.php`, `CourtDataUtils.php` (`hasRegistrablePoles`, `mergeCourtParties`), `EngineCourtDataProvider.php` (provedor real no serviço Node) |
| `.../matters/court-link.ts` | `app/Modules/Matters/CourtLink.php` |
| `.../matters/automatic-movements.ts` | `app/Modules/Matters/AutomaticMovements.php` |
| `.../matters/matters.module.ts` | `app/Modules/Matters/MattersModule.php` (job `matters.bulk` e vínculo do provedor) |
| `packages/shared/src/schemas/matters.ts` | `app/Modules/Matters/Schemas.php` |
| `packages/shared/src/matters.ts` | `app/Core/Shared/Matters.php` |
| `apps/api/src/modules/consultations/*` | `app/Modules/Consultations/ConsultationsController.php`, `ConsultationsService.php`, `routes.php` |
| `packages/shared/src/schemas/consultations.ts` | `app/Modules/Consultations/Schemas.php` |
| `apps/api/src/modules/search/*` | `app/Modules/Search/SearchController.php`, `SearchService.php`, `SuggestController.php`, `SuggestService.php`, `Schemas.php`, `routes.php` |

## Rotas

62 rotas do inventário, conferidas contra `docs/inventario/rotas.json` com a saída de `orvya:routes` (método, caminho, status, flags e áreas): nenhuma ausente, nenhuma divergente.

- **Processos (30):** `POST /matters/search`, `GET /matters/export`, `GET /matters/print`, `POST /matters/bulk`, `POST /matters`, `POST /matters/lookup`, `GET|PUT|DELETE /matters/:id`, `close`, `reopen`, `important`, `honorary-banner`, `overview`, `report`, `parties` e `parties/export`, `parties/:partyId`, `instances`, `instances/:instanceId/monitor`, `current-instance`, `monitor`, `attach`, `attach-to`.
- **Andamentos (6):** `GET /movements`, `GET|POST /matters/:id/movements`, `GET .../:mid/position`, `PUT|DELETE .../:mid`.
- **Valores (7):** `GET /reference/demand-types`, `GET|POST /matters/:id/demands`, `GET .../export`, `POST .../recalculate`, `PUT|DELETE .../:did`.
- **Super Admin (2):** `GET /superadmin/economic-indexes`, `POST .../import`.
- **Atendimentos (12):** `GET|POST /consultations`, `GET|PUT|DELETE /:id`, `close`, `reopen`, `POST /:id/notes`, `PUT|DELETE /:id/notes/:nid`, `convert`, `report`.
- **Busca (5):** `GET /search`, `GET /suggest`, `GET /lookups/members`, `GET /lookups/teams`, `POST /stakeholder-roles`.

## Critérios de conclusão

Contrato igual ao original (nomes, status, mensagens, caminhos de validação em colchetes `parties[1].contactId`); isolamento por escritório e visibilidade (público, privado, equipe) em listas, contagens, busca, sugestões e detalhe; título por polos e ficha sequencial vindos dos triggers; bloqueio otimista por `version`/`If-Match`; lote assíncrono com `202 { jobId }` e revalidação de vínculo no consumo; exclusão em cascata com itens restritos; XLSX por `Reports::buildXlsx` e PDF pelo serviço Node.

O provedor real segue o contrato de `services/engine/README.md`: `POST /v1/court/provider/<método>` com `{ context, cnj | oabNumber + uf, courtCode, since, options }`. `onResults` usa a resposta NDJSON; `onSnapshot` lê `snapshot`; `assertActive` pode ser callable (roda aqui, antes e depois) ou `{ lawsuitMonitorId, attempt }` (conferido no serviço). Fora de testes o contêiner entrega `EngineCourtDataProvider`; em `testing`, `MockCourtDataProvider`, como `test/helpers.ts`.

## Testes

Execução em 09/11/2026, cada arquivo por caminho (`php artisan test tests/Feature/<arquivo>.php`), banco `orvya_test`:

| Arquivo | Origem | Resultado |
| --- | --- | --- |
| `MattersTest.php` | `matters.api.test.ts`, lote de `list-bulk-actions`, worker e impersonação de `isolation.api.test.ts`, FK cruzada de `isolation.database.test.ts`, `review` e `office-authorization` | 36 aprovados, 541 asserções |
| `MattersFlowsTest.php` | Caminhos sem caso próprio: blocos de PDF, conteúdo de XLSX, lote, permissões, ordenações | 10 aprovados, 136 asserções |
| `MattersLookupTest.php` | `matter-lookup.api.test.ts` | 3 aprovados, 32 asserções |
| `MattersRulesTest.php` | `packages/shared/src/matters.test.ts`, `automatic-movements.test.ts`, polos, `court-link`, provedores | 16 aprovados, 182 asserções |
| `ConsultationsTest.php` | `consultations.api.test.ts`, `office-authorization`, `review` | 9 aprovados, 102 asserções |
| `SearchTest.php` | `search.api.test.ts`, sugestões de `review` | 8 aprovados, 114 asserções |

Total: 82 testes, 1107 asserções, nenhuma falha. PDF e conectores são exercitados com `Http::fake()`; a saída do `MockCourtDataProvider` é comparada com valores gerados pelo algoritmo TypeScript original.

**Casos que dependiam de outros módulos:** os módulos já existem, e os cenários foram para os testes deles: vínculo e coleta pelo monitoramento em `MonitorsTest` (inclusive o vínculo de publicações ao importar processo), sugestões de audiência em `AlertsHearingSuggestionsTest`, documentos, honorários e portal em `DocumentsTest`, `BillingTest` e `PortalTest`, e ID de outro escritório no corpo em `ReferenciasEntreEscritoriosTest` e `IsolamentoBancoTest`.

## Divergências e observações

- `contains` insensível (`title`, `subject`, `name`...) escapa `%` e `_`, como manda o guia (`Db::likeEscape`). No Prisma esses caracteres valem como curinga: ali um termo `%` traria tudo, aqui busca o literal. `SearchTest` fixa o comportamento atual.
- Defeitos do original mantidos: em `exportParties`, a coluna E-mail sai vazia (`first` lê `.email`, e os contatos guardam `.address`); em `exportXlsx` de valores, provisão sem percentual sai como 0 (`Number('')`); `creditsRemaining` é sempre 0.
- Valor monetário ausente em `PUT /matters/:id` não altera a coluna (equivale a `undefined` no Prisma); `null` limpa.
- Fim de transação com FK diferida violada chega como `PDOException` (não `QueryException`): pelo `ExceptionRenderer`, responde 500 em vez de 409. Não há caminho deste módulo que chegue a isso sem corrida, pois as referências são validadas antes.

## Pendências

Situação conferida em 10/11/2026. Resolvido e retirado desta lista: o vínculo de publicações ao salvar processo com CNJ (`PublicationLink` existe; `PublicationsTest::test_salvar_processo_com_numero_vincula_as_publicacoes_ja_recebidas` cobre criação e edição) e as telas, conferidas no navegador com Playwright: lista, novo, histórico, detalhe, edição e valores do processo, e atendimentos, para os quatro perfis do Silva e o coordenador do Oliveira, sem erro de console nem resposta 4xx/5xx (§10 da revisão funcional).

- **E-mail vazio na exportação de partes** (`GET /matters/:id/parties/export`, defeito do original mantido). *Comportamento atual:* a coluna E-mail sai vazia porque o código lê `.email` e o contato guarda `.address` (confirmado com uma parte que tem e-mail cadastrado). *Risco:* baixo; a planilha perde uma informação que a tela mostra. *Próximo passo:* decisão do responsável; análise na §10 da revisão funcional.
- **Provisão sem percentual sai como 0 e `creditsRemaining` sempre 0** (defeitos do original mantidos). *Risco:* baixo, informativo. *Próximo passo:* tratar junto com a exportação de partes, se o responsável aprovar.
- **FK diferida violada no commit responde 500.** *Comportamento atual:* chega como `PDOException`, e o `ExceptionRenderer` responde 500 em vez de 409. *Risco:* baixo; só acontece em corrida, porque as referências são validadas antes. *Próximo passo:* mapear SQLSTATE 23503 no `ExceptionRenderer` também para `PDOException`.

## Fora do escopo do módulo

`app/Core/Database/PgConnection.php`: commit recusado agora limpa o escritório aplicado. Sem isso, depois de um commit com FK diferida violada, a conexão seguia crendo que o `set_config` valia enquanto o banco já o tinha desfeito: as consultas seguintes do mesmo processo rodavam com o RLS do escritório anterior e, em worker de longa duração, `UPDATE`s afetavam 0 linhas sem erro. `MattersTest::test_banco_recusa_vinculos_entre_escritorios` cobre o caso.
