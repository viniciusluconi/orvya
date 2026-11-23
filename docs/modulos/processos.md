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

62 rotas do inventário, conferidas contra `docs/historico/portabilidade/inventario/rotas.json` com a saída de `orvya:routes` (método, caminho, status, flags e áreas): nenhuma ausente, nenhuma divergente.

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
- Defeitos do original: em `exportParties`, a coluna E-mail saía vazia (corrigido, §11 da revisão funcional); em `exportXlsx` de valores, provisão sem percentual saía como 0 (`Number('')`; corrigido, a célula fica vazia, §13). `creditsRemaining` (instância automática) é sempre 0 de propósito: sobra, com `creditsUsed`, do modelo antigo de créditos de consulta, nenhuma tela o lê, e as vagas de monitoramento saem em `GET /lawsuit-monitors/quota` (§13).
- Valor monetário ausente em `PUT /matters/:id` não altera a coluna (equivale a `undefined` no Prisma); `null` limpa.
- Fim de transação com FK diferida violada chega como `PDOException` (não `QueryException`); o `ExceptionRenderer` mapeia o SQLSTATE 23503 dos dois para 409 `IN_USE` (coberto com uma FK diferida real em `Revisao/FkDiferidaTest`). Não há caminho deste módulo que chegue a isso sem corrida, pois as referências são validadas antes.

## Pendências

Situação conferida em 10/11/2026. Resolvido e retirado desta lista: o vínculo de publicações ao salvar processo com CNJ (`PublicationLink` existe; `PublicationsTest::test_salvar_processo_com_numero_vincula_as_publicacoes_ja_recebidas` cobre criação e edição) e as telas, conferidas no navegador com Playwright: lista, novo, histórico, detalhe, edição e valores do processo, e atendimentos, para os quatro perfis do Silva e o coordenador do Oliveira, sem erro de console nem resposta 4xx/5xx (§10 da revisão funcional).

Em 10/11/2026 (noite), saíram também: a provisão sem percentual na exportação de valores (célula vazia), o `creditsRemaining` (campo de contrato sem uso, documentado acima) e a FK diferida violada no commit (já respondia 409; a pendência estava desatualizada e o caso ganhou teste). Ver §13 da revisão funcional. Antes, o e-mail vazio na exportação de partes foi corrigido com aprovação (lê `address`; §11).

Nenhuma pendência aberta neste módulo.

## Fora do escopo do módulo

`app/Core/Database/PgConnection.php`: commit recusado agora limpa o escritório aplicado. Sem isso, depois de um commit com FK diferida violada, a conexão seguia crendo que o `set_config` valia enquanto o banco já o tinha desfeito: as consultas seguintes do mesmo processo rodavam com o RLS do escritório anterior e, em worker de longa duração, `UPDATE`s afetavam 0 linhas sem erro. `MattersTest::test_banco_recusa_vinculos_entre_escritorios` cobre o caso.

## Alterações posteriores ao porte

Em 11/11/2026, por decisão do responsável: o cadastro de processo começa pelo tipo e pelo número (a busca no tribunal preenche o restante) e separa as partes em polo ativo e polo passivo, sem distinguir clientes dos demais envolvidos (o cliente é marcado na própria linha). O polo fica em `MatterParty.pole` (`ACTIVE`, `PASSIVE` ou `THIRD`, este vindo da busca); os registros antigos receberam o polo pela qualificação na migration `2026_11_13_100000_matter_party_pole_and_responsible_team`, e os sem polo conhecido seguem inferidos pela qualificação. O responsável pode ser um usuário ou uma equipe (`Matter.responsibleTeamId`, exatamente um dos dois, como nas atividades): os membros da equipe veem e editam o processo, recebem os avisos de andamento, publicação e portal, aparecem no filtro por responsável e nos painéis, e a equipe não pode ser excluída enquanto responder por processo ativo. Os casos de paridade com `responsibleId` nulo passaram a divergir do original de propósito (ver `accepted.json`).

Em 12/11/2026, a pedido do responsável: a aba Atividades do processo abre com a situação **Todas** (em aberto, vencidas, concluídas e canceladas), que passou a ser a primeira opção do filtro; a ordenação da API mantém as em aberto (vencidas primeiro) antes das concluídas e canceladas. Os links com `activityStatus` (como "vencidas" no resumo do processo) seguem abrindo a situação pedida.

Em 23/11/2026, a pedido do responsável: o juízo do processo tem um formato único em todo o app, como "3º Juizado Especial Cível de Cascavel/PR", "5ª Vara Cível de Cascavel/PR", "Juizado Especial Cível de São Miguel do Iguaçu/PR" e "1ª Vara Federal de Cascavel/PR". A regra está em `packages/shared/src/court-names.ts` (`normalizeCourtName`, `normalizeMatterCourt`, `courtUf`) e no espelho `app/Core/Shared/CourtNames.php`, com os mesmos casos em `court-names.test.ts` e `tests/Feature/CourtNamesTest.php`.

- **Leitura dos nomes:** vale para o que chega das buscas (Comunica/DJEN, DataJud, JUS.BR e conectores dos tribunais), do cadastro e da importação antiga. Sai o "Juízo da", o "da Comarca de" e o nome do sistema ("PROJUDI"); o ordinal é corrigido ("02ª" → "2ª", "Terceira" → "3ª", "1º Vice-Presidência" → "1ª"); as abreviações são expandidas ("VF", "JEC", "Jui Esp Civ", "Esp.") e também as siglas da importação de 05/10/2026 ("3jfz — Cascavel", "Fp — Cascavel", "4vr — Cascavel"). A cidade vai para o fim ("Cascavel - 4ª Vara Criminal", "Foro de Marília - 3ª Vara Cível", "Foro Central" → capital) e a UF vem do nome, do número CNJ (segmento, tribunal e, na Justiça Federal, a origem) ou da sigla do tribunal; sem cidade, não há "/UF".
- **Competência pela classe:** órgão com várias competências fica com uma só. Execução de título, cobrança, monitória e procedimento comum ficam Cível; classe com "Fazenda Pública" e execução fiscal, Fazenda Pública; ação penal, inquérito e termo circunstanciado, Criminal; o procedimento do juizado escolhe o juizado; família, infância e juventude, execução penal e registros públicos seguem a mesma regra. Sem classe, o nome fica com todas as competências. Juízo Único (inclusive as secretarias e varas "do Juízo Único de X"), Vara Única e Vara Judicial respondem por todas as competências e ficam com o próprio nome, seja qual for a classe: "Juízo Único de Salto do Lontra/PR", "Vara Única de São Domingos/SC".
- **O que fica como veio:** câmaras, turmas, gabinetes, núcleos e o que não é reconhecido com segurança, só com os ajustes de forma acima.
- **Entre os campos do processo** (courtDivision; courtBranch e courtForum, das buscas e da importação), vence o do grau da instância, com competência única no nome recebido e confirmada pela classe; no empate, o primeiro campo (o Juízo Único empata com qualquer classe, então "Salto do Lontra - Juízo Único" no juízo do processo fica, mesmo com "Juizado Especial Cível de Salto do Lontra" vindo da busca). As siglas antigas perdem para o nome completo dos tribunais; foro ou cidade sozinhos completam o campo anterior.
- **Onde vale:** na resposta do provedor no engine (`withCourtName` em `routes/court.ts`: busca por número, busca em lote e capa da coleta), nos resultados guardados mostrados na tela de buscas, na consulta pelo número do cadastro, no cadastro e na edição (`MattersService::columns`), na importação dos resultados e no preenchimento pelo monitoramento (`MonitorsService`) e pelo DataJud (`enrichDatajud`, que agora só completa processo sem juízo). O juízo fica num campo só (courtDivision), com courtBranch e courtForum vazios, como o formulário já fazia ao salvar.
- **Processos existentes:** a migration `2026_11_23_110000_normalize_court_names` reescreve o juízo dos processos judiciais sem mudar a data de alteração e guarda os valores anteriores no esquema `arquivo_juizo`; o down os restaura.
