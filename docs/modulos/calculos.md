# Cálculos jurídicos

Porte de `packages/shared/src/calc` (motor) e `apps/api/src/modules/calculations` (API, índices, sincronização e jobs).

Com a funcionalidade `rgpsCalculations` liberada, `/app/calculos` passa a ser a tela inicial com as calculadoras em
cards, e este cálculo aparece como **Atualização judicial** (novo em `/app/calculos/novo`, lista em
`/app/calculos/atualizacao` e em Meus cálculos), ao lado dos cálculos previdenciários pela Fábrica de Cálculos
([calculos-previdenciarios.md](calculos-previdenciarios.md)). Sem ela, nada muda nesta tela. Os links antigos com
filtros (`?matterId=`, `?contactId=`, `?q=`, `?status=`) continuam abrindo a lista.

## Origem → novo

| Original | Laravel |
| --- | --- |
| `calc/engine/decimal.ts` (decimal.js, precisão 40, meio para o par) | `app/Core/Shared/Calc/Engine/Dec.php` (bcmath) |
| `engine/calculate.ts`, `correction.ts`, `interest.ts`, `accumulators.ts`, `currency.ts`, `local-date.ts`, `validate.ts`, `errors.ts`, `types.ts`, `provider.ts`, `in-memory-provider.ts` | `Engine/Calculate.php`, `Correction.php`, `Interest.php`, `Accumulators.php` + `SuffixProduct.php` + `SegmentSum.php`, `Currency.php`, `LocalDate.php`, `Validate.php`, `CalcError.php` + `ValidationFailed.php`, `Types.php`, `IndexProvider.php`, `InMemoryProvider.php` |
| `calc/presentation/*.ts` | `app/Core/Shared/Calc/Presentation/{Sheet,Messages,Format,Defaults,DateGenerator}.php` |
| `calc/contracts.ts` | `app/Modules/Calculations/Schemas.php` |
| `calculations.controller.ts` | `CalculationsController.php`, `CalculationIndicesController.php`, `routes.php` |
| `calculations.service.ts`, `indices.service.ts` | `CalculationsService.php`, `CalculationIndicesService.php` |
| `calculations.module.ts` + registro de jobs no construtor | `CalculationsModule.php` |
| `compute.ts`, `load-provider.ts`, `lru.ts`, `dates.ts`, `derive.ts`, `stale.ts`, `seed.ts`, `sync.ts`, `runtime.ts`, `outbound.ts` | `Compute.php`, `LoadProvider.php` + `SeriesNotLoaded.php`, `LruCache.php`, `Dates.php`, `Derive.php`, `Stale.php`, `Seed.php`, `Sync.php` + `SeriesInvalid.php`, `CalculationRuntime.php` + `CalculationCancellation.php`, `Outbound.php` |
| `connectors/*.ts` | `Connectors/{SourceHttp,BcbSgs,BcbSite,IbgeSidra,Ipeadata,B3,SourceUnavailable,SourceRejected}.php` |
| `pdf.ts` (pdfkit) | `POST /v1/calculations/pdf` do `services/engine`, chamado por `EngineClient::binary` |

O motor em `app/Core/Shared/Calc` veio do agente anterior; foi conferido arquivo a arquivo contra o TypeScript e pelos testes abaixo, sem alteração.

**PDF da planilha** (`services/engine/src/modules/calculations/pdf.ts`, desde 12/11/2026 no design system): A4 retrato com o logo, o título em Amazon Ember Light (300) sem caixa alta e a descrição em Grafite; os parâmetros do cálculo num painel no fundo de campo (`identity-field`, cantos de 6 pt), rótulo em Grafite e valor em Marinho; a tabela em Amazon Ember com algarismos tabulares e o sinal de menos (−) nos negativos, cabeçalho sem caixa alta em até duas linhas, números alinhados à direita, divisórias `identity-line-subtle` e a linha Totais (que ocupa Nº e Descrição) no fundo de campo; larguras calculadas pelo conteúdo (números e datas numa linha; descrição e período dos juros com o que sobra); o resumo à direita com os subtotais em Marinho e o total geral em Bruma; as notas (parcelas a vencer, data do cálculo e cobertura dos índices) e o rodapé "Gerado por … no Orvya · Página X de Y" em todas as páginas. As fontes ficam em `services/engine/public/fonts` (Amazon Ember Light, Bold e as itálicas, em TrueType, e a Roboto do mesmo peso só para o que a Ember não desenha, como o ○) e são registradas por `core/fonts.ts`; sem os arquivos, o PDF falha em vez de trocar de fonte. A mudança vale depois do rebuild da imagem do engine.

## Rotas (18)

`/api/v1/calculations`: `GET /`, `GET /indices`, `POST /compute`, `POST /pdf`, `POST /`, `GET /{id}`, `PUT /{id}`, `DELETE /{id}`, `POST /{id}/run`, `POST /{id}/duplicate`, `GET /{id}/pdf`, `POST /{id}/save-pdf`.
`/api/v1/superadmin/calculation-indices` (área OPERATIONS): `GET /availability` (`platform.read`, área PLATFORM), `GET /` e `GET /jobs` (`platform.read`), `POST /sync`, `POST /{code}/sync`, `POST /IPC_FIPE/values` (`platform.write`).

Jobs: `calculations.indices.sync` (fila, 2880 tentativas a cada 30 s) e cron `calculations.indices.tick` (`* * * * *`, fuso de Brasília). Conferido com `php artisan orvya:routes`.

## Critérios de conclusão

- Motor idêntico ao golden: valores, escala (`"1075.00"` × `"1075"`), arredondamentos e erros comparados com `assertSame` após ordenar chaves.
- Operações decimais iguais às do decimal.js 10.6.0 (fixture conferida com o decimal.js da imagem do engine: 3.627 casos, 0 divergências).
- Planilha, mensagens de erro e aviso, formatos e gerador de datas iguais aos do TypeScript em todos os casos do golden.
- Rotas, permissões, isolamento, RLS, concorrência, snapshots, PDF, Documentos e sincronização cobertos por testes de API; fontes externas sempre com `Http::fake`.

## Testes (executados um a um, resultado real)

| Arquivo | Origem | Resultado |
| --- | --- | --- |
| `tests/Unit/CalcParityTest.php` | `engine/parity.test.ts` + oráculo decimal.js | 60 passaram (3745 asserções) |
| `tests/Unit/CalcIndependentTest.php` | `engine/independent.test.ts` | 16 passaram (20) |
| `tests/Unit/CalcPresentationTest.php` | `presentation/*` contra `tests/Fixtures/calc/presentation.json` | 60 passaram (272) |
| `tests/Unit/CalculationSourcesTest.php` | `calculation-sources.test.ts` + rede dos conectores | 13 passaram (51) |
| `tests/Unit/CalculationSchedulerTest.php` | `calculation-scheduler.test.ts` | 5 passaram (11) |
| `tests/Feature/CalculationsTest.php` | `calculations.api.test.ts` + ramos de `sync.ts` sem teste na origem | 24 passaram (240), 24/11/2026, com fonte fora do ar, complementar sem sobrescrever o publicado, carga inicial vazia e cobertura da meta SELIC ([revisão da integração](revisoes/integracao-indices.md)) |

Fixtures em `tests/Fixtures/calc/`: `golden.json` e `series.json` (cópias idênticas, mesmo SHA-256), `decimal-ops.json` e `presentation.json` (gerado executando o TypeScript original, somente leitura, no Node da imagem do engine). O PDF dos testes vem do serviço Node real; a validação confere `%PDF`, tipo e nome, não o layout.

## Divergências e pendências

- **Inventário:** `docs/historico/portabilidade/inventario/rotas.json` lista 17 rotas; o controller original tem 18 (`GET /superadmin/calculation-indices`, usada pela suíte original, falta no inventário). As 18 foram portadas.
- **JSON vazio:** o corpo chega decodificado como array PHP, onde `{}` e `[]` são iguais. `freeField: []` vira campo livre vazio (o original recusa com `INVALID_FIELD`) e `items: {}` dá `NO_ITEMS` (o original dá `INVALID_FIELD`).
- **Cache de séries:** o LRU (40 séries, 6 h, invalidado pela `seriesVersion`) é por processo; no PHP-FPM vale por processo do pool.
- **Trava:** a trava consultiva usa uma conexão própria (`admin_calculations_lock`, cópia em tempo de execução da `admin`), para manter o trabalho em outra conexão como no original. Os limites de tempo das transações interativas do Prisma (10 e 30 min) não existem no Laravel; vale o timeout de 1800 s do `HandlerJob`.
- **Cancelamento:** `onWorkerStopping` virou o repasse de SIGTERM/SIGQUIT ao cancelamento enquanto o job roda, mantendo o tratamento do worker. Fora do worker não há cancelamento. O SIGTERM só deve chegar quando o Horizon encerra: com o pool do Horizon dimensionado pela fila (`minProcesses` 1), o supervisor terminava o worker do tick a cada minuto e toda rodada abortava com "Worker interrompido"; o pool agora é fixo (`config/horizon.php`, `Revisao/HorizonEscalaTest`; ver §12 de `docs/historico/portabilidade/REVISAO_FUNCIONAL.md`). Uma rodada cancelada não grava o `backfillRetry`, então o tick seguinte refaz o backfill pendente.
- **Rede:** limite de 32 MB lido por streaming e prazo total de 30 s conferido entre blocos (uma leitura parada é limitada pelo timeout de socket de 30 s). Esperas entre tentativas usam `Sleep` (falsificado nos testes). O caminho real de streaming foi conferido contra `http://engine:3300/health`; nenhuma fonte pública foi chamada.
- **Sem verificação real:** as fontes BCB/IBGE/IPEA/B3 só foram exercitadas com respostas simuladas, como na origem. O IPC-IBGE continua sem valores (lacuna da origem); desde a §16 da revisão funcional aparece como indisponível (ver Pendências).
- Até 23/11/2026 nenhum defeito do original tinha sido corrigido. A revisão da integração de 24/11/2026
  ([integracao-indices.md](revisoes/integracao-indices.md)) corrigiu três:
  - **carga inicial vazia** (fonte com `[]` ou 404 em todas as janelas) agora é falha ("A fonte não devolveu valores
    da série."): a alternativa é tentada e o backfill espera 10 min, em vez de "sem alterações" repetido a cada minuto
    na frente da agenda;
  - **IPC-FIPE manual** exige a série já carregada ("Aguarde a carga inicial do IPC-FIPE antes de cadastrar uma
    competência manual."): antes, a competência manual numa série vazia dava cobertura e a carga histórica desde
    02/1939 nunca rodava;
  - **meta SELIC** (série EVENT): a cobertura não recua quando a SGS 432 volta sem os dias que o histórico do Copom já
    cobriu.

## Pendências

- **Fontes de índices sem verificação real.** *Comportamento atual:* BCB, IBGE, IPEA e B3 só foram exercitados com respostas simuladas; o demo não tem séries e responde `SERIES_LOADING` nos cálculos com índice. *Risco:* médio (formato real das fontes). *Próximo passo:* sincronizar as séries num ambiente com acesso a essas fontes e conferir um cálculo com IPCA contra o original.
- **IPC-IBGE sem valores** (lacuna da origem). *O que é:* o IPC do IBGE, índice de preços ao consumidor extinto, que o catálogo declara como série mensal de correção a partir de 03/1986 com `sourceCode`/`sourceRef` `SEED` e `autoSync` desligado, ou seja, uma carga histórica fixa que o original nunca incluiu (não há conector, nem seed, nem rota de carga manual como a do IPC-FIPE). Nenhuma fonte cujo formato o projeto já trata pôde ser confirmada sem acesso externo: as tabelas SIDRA usadas (1736, 1737, 3065, 7062) são do INPC, do IPCA e do IPCA-15, e as séries SGS e Ipeadata do catálogo são de outros índices; um código novo seria inventado. *Comportamento atual:* `GET /calculations/indices` devolve `available: false` e `unavailableReason` para índice sem fonte e sem valores (`Sync::UNAVAILABLE_MESSAGE`); a tela de cálculo mostra "IPC-IBGE (extinto) — indisponível", desabilitado, com o motivo; o cálculo (simulação, salvar, rodar) responde 422 `SERIES_UNAVAILABLE` ("O índice IPC-IBGE (extinto) está indisponível: não há fonte com a série histórica. Escolha outro índice.") em vez de `SERIES_LOADING` ("ainda está sendo carregada", que não era verdade). Se a série ganhar valores, volta a disponível sem mudança de código. Testes: `CalculationsTest::test_ipc_ibge_sem_fonte_aparece_indisponivel_e_nao_fica_carregando` e `calculations/CalculationPage.test.tsx`. *Proposta para o responsável validar:* carga estática (o `SEED` já previsto) com a série histórica mensal do IPC publicada pelo IBGE, conferida contra uma segunda publicação (Ipeadata ou a tabela de um tribunal), com o intervalo exato (início em 03/1986 pelo catálogo; fim a confirmar na fonte) e o `sourceRef` da publicação. Feito isso, basta gravar os valores em `MonetaryIndexValue` e o `coveredThrough` do índice.
