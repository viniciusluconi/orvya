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
  seguinte); captura de publicações grava `lastError`/`lastErrorAt` na pesquisa. Nenhum desses caminhos avança a marca de
  leitura, então nada se perde.

## Integridade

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
