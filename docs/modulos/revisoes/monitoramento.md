# Revisão: Publicações, monitoramento e buscas judiciais

## O que o módulo faz

- **Publicações** (`backend/app/Modules/Publications`): pesquisas em diários oficiais (nome, OAB, abrangência e
  destinatários), captura automática no DJEN a cada 2 h (engine, cron `searchApi.publications`), importação manual
  (CSV/JSON, até 500 por vez) e tratamento: Recebidas → Concluídas (com ou sem processo, atividades e workflow) |
  Dispensadas, além de "Não é do escritório" (registro mínimo `EXCLUDED` que impede a volta pela captura).
- **Monitoramento e busca de processos** (`backend/app/Modules/Monitors`): buscas por CNJ, OAB, tribunal ou fonte,
  importação (individual e em lote), boas-vindas por OAB com importação automática, pausa, nova tentativa e a coleta
  periódica de andamentos dos processos monitorados, limitada pela cota do plano (`monitoredLawsuits`).
- **API de buscas judiciais** (`backend/app/Modules/SearchApi`): gateway do painel API Buscas do Super Admin para o
  engine (`/v1/court/admin/<método>`), catálogo de modalidades e os crons `searchApi.*` (`/v1/court/jobs/<nome>`).

## Pontos de entrada

- Rotas: `publication-searches` (4) e `publications` (10), com `#[RequireOffice('publications.access')]`;
  `lawsuit-monitors` (14 + `catalog`), escrita com `records.create`; `superadmin/api-buscas` (24), área OPERATIONS
  (`availability` em PLATFORM), leitura `platform.read`, mutações `platform.write`.
- Telas: `frontend/apps/web/src/modules/publications` (Publicações, Configurar publicações, atribuição, importação),
  `frontend/apps/web/src/modules/lawsuitSearch` (busca e resultados), `frontend/apps/web/src/modules/integrations`.
- Serviços e jobs: `PublicationsService`, `PublicationLink`, `MonitorsService` (`monitors.search`, `monitors.import`,
  `monitors.auto-import`, `monitors.collect`, crons `monitors.sync`, `monitors.search.recover`,
  `monitors.auto-import.recover`, `monitors.oab.weekly`), `MonitoringSchedule`, `PlanLimitsService` (cota),
  `SearchApiService`, `SearchApiJobs`; no engine, `PublicationCaptureService` e `DjenPublicationProvider`.

## Regras importantes

- Isolamento: todas as tabelas do módulo (`PublicationSearch`, `Publication`, `LawsuitMonitor`, `ProcessMonitoring`,
  `MonitoringTarget`) têm `tenant_isolation` no `rls.sql`; `recipientIds` só aceita membros do próprio escritório
  (gatilho de referência). Processo oculto ao usuário não aparece na publicação nem como id.
- Limite de nomes de publicação: conferido e gravado sob a trava `<tenantId>:publication-names`; pesquisa inativa não
  ocupa vaga. Cota de monitoramento: `reconcileMonitoring` sob `<tenantId>:monitoring-quota`, inclusive na importação
  e na coleta.
- Crons idempotentes: jobs com id fixo (`monitor-search-<id>-<tentativa>`, `monitor-auto-…`, `monitor-collect-<id>`),
  geração (`generation`) como cerca da coleta, `lastSyncAt` só avança na captura concluída.
- Falha de fonte externa: busca vira `FAILED` com a mensagem; coleta grava `lastError` e adia (cota diária para o dia
  seguinte); captura de publicações grava `lastError`/`lastErrorAt` na pesquisa; releitura semanal por OAB grava
  `errorCode = OAB_RERUN_FAILED` na busca, sem mudar a situação. Nenhum desses caminhos avança a marca de leitura, então
  nada se perde.
- Funções do plano: as rotinas da busca de processos (busca, importação automática e sua recuperação, coleta, rodada,
  releitura semanal) só rodam com `lawsuitSearch`; a captura do DJEN, com `publications`.

## Integridade

### Revisão de 28/11/2026 01:14 (horário de Brasília)

**Status: íntegro.** Todas as verificações obrigatórias passaram (ver "Verificações executadas").

Conferido de novo, sem achados: limite de nomes de publicação (trava `<tenantId>:publication-names`,
`PublicationsConcorrenciaTest`); cota de processos monitorados em importação, boas-vindas, coleta e ativação
(`reconcileMonitoring`/`activateMonitoring` sob `<tenantId>:monitoring-quota`, `MonitorsConcorrenciaTest`); jobs com id
fixo e cerca por `generation` na coleta; isolamento por RLS em todas as consultas `query()` e filtro explícito de
`tenantId` nas `admin()`; visibilidade do processo nas publicações e nos resultados; rotas do painel API Buscas
(`OPERATIONS`, `platform.read`/`platform.write`); lista diária do CNJ no engine (reserva idempotente em `DailyListRun`,
falha com `FAILED` e sinal da fonte rebaixado).

#### Achados

1. **(média) Releitura semanal por OAB ignorava a função do plano.** `MonitorsService::rerunOab` (cron
   `monitors.oab.weekly`) não conferia `lawsuitSearch`, ao contrário das demais rotinas da busca. Escritórios sem a
   função continuavam consultando a fonte externa toda semana e recebiam o aviso "novo(s) processo(s) encontrado(s) pela
   OAB".
2. **(média) Falha da releitura semanal por OAB invisível ao escritório.** A falha da fonte só ia ao log, pendência da
   revisão anterior. Uma falha no aviso, depois de gravados os resultados, também era tratada como falha da releitura.
   Além disso, o teto de 5000 buscas não tinha ordem, e acima dele as mesmas buscas podiam ficar sempre de fora.
3. **(média) Captura do DJEN marcada como falha depois de gravar.** No engine, uma exceção no vínculo automático, no aviso
   ou na auditoria, já depois do commit das publicações e do `lastSyncAt`, punha a pesquisa em `failed`. Configurar
   publicações mostrava então "Falha na captura — o diário oficial não respondeu", com as publicações já recebidas.
4. **(baixa) Falha do engine marcava pesquisas que a rodada não leria.** Sem resposta do engine,
   `SearchApiJobs::capturePublications` marcava "Falha na captura" em todas as pesquisas ativas, inclusive as de
   escritórios suspensos, excluídos ou sem `publications` no plano, que o engine não consulta.
5. **(baixa) Recuperação da importação automática em laço sem a função no plano.** `recoverAutoImports` recriava a cada
   minuto os jobs `monitors.auto-import` de escritórios sem `lawsuitSearch`, e o job só os pulava.
6. **(baixa) Importação de publicações em JSON com erros mal apresentados.** Com um item inválido, o servidor recusa a
   lista inteira com `fieldErrors` (`items.N.campo`), mas o `ImportModal` só lia `details.errors` (formato do CSV).
   A tela mostrava só a mensagem genérica, mantinha a lista de linhas da tentativa anterior e dizia "As demais já foram
   salvas" e "Reimportar somente rejeitadas" sem que nada tivesse sido importado.

#### Correções

1. `rerunOab` pula escritórios sem `FeatureAccess::enabled('lawsuitSearch')`. Teste
   `MonitorsTest::test_releitura_oab_nao_consulta_a_fonte_sem_a_busca_no_plano`.
2. `rerunOab` grava a falha na busca (`errorCode = MonitorsService::OAB_RERUN_FAILED`, `errorMessage`), na mesma tentativa
   e sem pausa, sem mudar situação, resultados nem `lastSyncAt`. A releitura concluída apaga o aviso. O aviso de
   descobertas fica fora do bloco que registra a falha, e a ordem passou a ser `lastSyncAt` (nulos primeiro) e `id`. No
   frontend, `SearchResultModal` mostra o aviso (`LawsuitSearch.errorCode`). Testes
   `MonitorsTest::test_releitura_oab_com_falha_da_fonte_fica_visivel_e_nao_perde_o_periodo` (mesmo período relido, novo
   processo gravado, aviso apagado, um alerta) e dois casos em `lawsuitSearch/ResultsPage.test.tsx`.
3. `publication-capture.service.ts`: vínculo, aviso e auditoria depois do commit passam por `settle`, que só registra no
   log. Teste em `publication-capture.test.ts` (aviso falhando → todas em `synced`, `failed` vazio).
4. `SearchApiJobs::captureEligible`: na falha do engine, marca só as pesquisas ativas, fora da carência, de escritório
   `ACTIVE`/`TRIAL` não excluído e com `publications` no plano. Teste estendido em
   `SearchApiGatewayTest::test_captura_de_publicacoes_deixa_a_falha_visivel_por_pesquisa`.
5. `recoverAutoImports` filtra os escritórios por `lawsuitSearch`, e a pendência fica guardada. Teste
   `MonitorsTest::test_recuperacao_da_importacao_automatica_espera_a_funcao_voltar_ao_plano`.
6. `ImportModal`: `importLineErrors` agrupa os `fieldErrors` de `items.N` por linha. Na recusa, a lista é trocada pela
   da tentativa atual. Texto e botão dependem de ter havido importação parcial (`saved`). Teste novo
   `publications/ImportModal.test.tsx` (3 casos). O contrato da API não mudou: a lista JSON segue validada inteira, como
   no original e no esquema compartilhado.

Documentação atualizada: `docs/modulos/monitoramento.md` (releitura semanal, captura e importação manual; pendência da
releitura retirada) e `services/engine/README.md` (captura depois do commit).

#### Verificações executadas (28/11/2026)

| Verificação | Resultado |
| --- | --- |
| `backend-style` | Passou |
| `backend-static` | Passou |
| `backend-tests` (completo) | Passou: 1614 testes, 19917 asserções |
| `backend-tests` filtrado (`MonitorsTest`) | Passou: 34 testes (3 novos) |
| `backend-tests` filtrado (`SearchApiGatewayTest`, `PublicationsTest`, `PublicationsConcorrenciaTest`, `MonitorsConcorrenciaTest`, `MonitorsCliTest`) | Passou: 39 testes |
| `services-tests` | Passou: 102 testes do engine (1 novo) e os de realtime |
| `frontend-types` | Passou |
| `frontend-lint` | Passou |
| `frontend-tests` | Passou: 995 testes (5 novos) |
| `frontend-build` | Passou |
| `e2e-types` | Passou |

#### Riscos que continuam

- Caminho real pelo engine (DJEN e tribunais) sem teste de ponta a ponta: depende de credenciais.
- Ajuste de limite de nomes que vence pode deixar mais pesquisas ativas que o plano; a captura não as corta (regra de
  produto a definir).
- Escritório `PAST_DUE` não recebe andamentos nem publicações (decisão pendente em `docs/modulos/monitoramento.md`).
- Na busca de boas-vindas (`autoImport`), os processos novos achados pela releitura semanal ficam para importação manual
  (não entram na importação automática); comportamento mantido, a registrar como regra de produto se for o caso.
- `GitHubPanel.tsx` (somente leitura) já não reprova `font-weights.test.ts`: a suíte do frontend passou inteira.

### Revisão de 11/11/2026 10:09 (horário de Brasília)

**Status: íntegro no módulo.** Uma única verificação falha, fora do módulo e num arquivo somente leitura (ver
"Verificações executadas").

#### Achados

1. **(alta) Limite de nomes de publicação furado em concorrência.** `createSearch`/`updateSearch` liam o uso
   (`PlanLimitsService::assert`) e gravavam depois, sem trava. Dois cadastros ou ativações simultâneos no limite
   passavam juntos.
2. **(média) Falha da captura do DJEN invisível ao escritório.** A falha por pesquisa só ia ao log do engine. A tela
   mostrava "Ativa" mesmo sem nenhuma captura concluída. Itens não se perdiam (`lastSyncAt` não avançava), mas a falha não
   aparecia em lugar nenhum para o escritório.
3. **(média) Abrangência por estado sem os tribunais superiores.** A tela diz "Todas as opções incluem os tribunais
   superiores", mas o provedor do DJEN só consultava os tribunais com UF dos estados escolhidos; STJ, TST, TSE e STM
   (sem UF no cadastro) ficavam de fora.
4. **(média) Edição de pesquisa travada por destinatário inativo.** Quem deixou de estar ativo continuava em
   `recipientIds`, mas não aparecia entre as opções do formulário. O servidor recusava ("Usuário não encontrado no
   escritório.") e não havia como desmarcá-lo.
5. **(baixa) Texto incorreto na lista de publicações.** Com processo do mesmo número sem vínculo automático (por
   exemplo, dois com o mesmo CNJ), a lista dizia "Nenhum processo cadastrado com este número.", embora a atribuição já o
   sugerisse.
6. **(baixa, fora do módulo) `font-weights.test.ts` reprovado** por `font-medium` em
   `superadmin/pages/system/ResourceCards.tsx` e `superadmin/pages/integrations/GitHubPanel.tsx`.

#### Correções

1. `PublicationsService::withNamesLock`: conferência e gravação na mesma transação, sob
   `pg_advisory_xact_lock("<tenantId>:publication-names")`. Teste com dois processos reais e conferência em `pg_locks`
   (`PublicationsConcorrenciaTest`: cadastro e ativação simultâneos → 201/200 e 402).
2. Migration nova `2026_11_12_200000_publication_search_capture_state` (`PublicationSearch.lastError`, `lastErrorAt`;
   `schema.prisma` do backend e do engine e modelo atualizados). O engine passou a devolver `synced` e `failed` em
   `capture()`, e `BUSY` não conta como falha. `SearchApiJobs::capturePublications` (cron `searchApi.publications`)
   grava a falha e limpa nas lidas. Sem resposta do engine, marca as pesquisas elegíveis e repassa o erro à fila.
   Configurar publicações ganhou um aviso com o número de nomes afetados e o selo "Falha na captura". Testes:
   `SearchApiGatewayTest::test_captura_de_publicacoes_deixa_a_falha_visivel_por_pesquisa`,
   `services/engine/src/modules/search-api/publication-capture.test.ts` e `PublicationSettingsPage.test.tsx`.
3. `DjenPublicationProvider`: na abrangência por estado, inclui `Court.kind = 'SUPERIOR'`, sem o STF, que já era
   excluído da consulta ao DJEN. Teste em `publication-capture.test.ts`.
4. `SearchFormModal`: ao salvar, tira dos destinatários quem não está mais ativo. Sem a lista de membros carregada,
   envia como está e o servidor confere. Teste em `PublicationSettingsPage.test.tsx`.
5. `PublicationsPage`: mostra "Processo com este número: Ficha … – título" quando há sugestão.
6. `ResourceCards.tsx`: `font-medium` → `font-normal` na unidade. Em `GitHubPanel.tsx` (linhas 169 e 171), a troca
   necessária é `font-medium` → `font-semibold`, mas o arquivo é somente leitura para as revisões (tela do GitHub, ver
   `docs/modulos/revisoes/README.md`) e precisa ser feita fora da revisão.

Documentação atualizada: `docs/modulos/monitoramento.md` (captura com situação visível e regras do servidor para
publicações) e `services/engine/README.md` (`capture` e `searchApi.publications`).

#### Verificações executadas (11/11/2026)

| Verificação | Resultado |
| --- | --- |
| `backend-style` | Passou |
| `backend-static` | Passou |
| `backend-tests` (completo) | Passou: 1240 testes, 13829 asserções |
| `backend-tests` filtrado (`PublicationsConcorrenciaTest`, `PublicationsTest`, `SearchApiGatewayTest`) | Passou: 19 + 12 testes |
| `services-tests` | Passou: 91 testes do engine (2 novos) e os de realtime |
| `frontend-types` | Passou |
| `frontend-lint` | Passou |
| `frontend-build` | Passou |
| `e2e-types` | Passou |
| `frontend-tests` | 587 de 588: os 3 novos passam; reprova só `font-weights.test.ts` pelas duas ocorrências em `GitHubPanel.tsx` (somente leitura) |

#### Riscos que continuam

- Caminho real pelo engine (DJEN e tribunais) sem teste de ponta a ponta: depende de credenciais.
- A falha da releitura semanal por OAB (`monitors.oab.weekly`) continua só no log, sem perder itens.
- Ajuste de limite de nomes que vence pode deixar mais pesquisas ativas que o plano; a captura não as corta (regra de
  produto a definir).
