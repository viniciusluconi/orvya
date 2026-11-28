# Monitoramento processual, gateway de buscas e portal do cliente

## Origem e destino

| Original (`apps/api/src`, `packages/shared`) | Laravel (`backend/app/Modules`) |
| --- | --- |
| `modules/monitors/monitors.controller.ts` | `Monitors/MonitorsController.php`, `Monitors/routes.php` |
| `modules/monitors/monitors.service.ts` (jobs e crons no construtor) | `Monitors/MonitorsService.php`, `Monitors/MonitorsModule.php` |
| `modules/monitors/monitoring-schedule.ts`, `engine/lib/dates.ts` (`nextDayStart`, `dateKeyInTimezone`) | `Monitors/MonitoringSchedule.php` |
| `modules/matters/automatic-movements.ts` na transação administrativa da coleta | `Matters/AutomaticMovements::persistCourtMovements(..., 'admin')` |
| `packages/shared/src/schemas/lawsuit-search.ts` | `Monitors/Schemas.php` |
| `modules/search-api/search-api.controller.ts` | `SearchApi/SearchApiController.php`, `SearchApi/SearchCatalogController.php`, `SearchApi/routes.php` |
| `modules/search-api/search-api.service.ts` | `SearchApi/SearchApiService.php` (gateway de `/v1/court/admin/<método>`) |
| crons de `search-api.service.ts` e `publication-capture.service.ts` | `SearchApi/SearchApiModule.php`, `SearchApi/SearchApiJobs.php` (`/v1/court/jobs/<nome>`) |
| `engine/lib/process-search/catalog.ts` (`validateModalityParameters`, `cnjAccepted`) | `SearchApi/ModalityParameters.php` |
| `packages/shared/src/schemas/search-api.ts`; apelidos `captchaSettingsSchema`, `publicCourtSettingsSchema`, `courtAccountSchema` | `SearchApi/Schemas.php` |
| `modules/portal/portal.controller.ts`, `portal.service.ts` | `Portal/PortalController.php`, `Portal/PortalService.php`, `Portal/routes.php` |
| `packages/shared/src/schemas/portal.ts` | `Portal/Schemas.php` |

## Rotas

- `lawsuit-monitors`: 15 rotas de `MonitorsController` e `GET lawsuit-monitors/catalog`.
- `superadmin/api-buscas`: 24 rotas, com `#[RequirePlatformAreas('OPERATIONS')]` na classe; `availability` usa a área `PLATFORM`, como no original.
- `portal`: 8 rotas `#[PortalRoute]`.

Contagem por `artisan route:list`, resultado na seção Testes.

Jobs e crons (opções iguais às do original): `monitors.search` (`monitor-search-<id>-<tentativa>`, 5 tentativas, exponencial 10 s), `monitors.import` (1 tentativa), `monitors.auto-import` (`monitor-auto-<id>-<tentativa>-<índice>`, 5 tentativas, exponencial 10 s), `monitors.collect` (`monitor-collect-<id>`, 1 tentativa, removido ao terminar), `monitors.auto-import.recover`, `monitors.search.recover`, `monitors.sync` (`* * * * *`), `monitors.oab.weekly` (`0 5 * * 0`), e os oito `searchApi.*` com os padrões do README do engine.

`searchApi.datajud.enrich` aplica no Laravel as mesmas guardas de `enrichDatajud` (integração ligada e com chave, escritórios ativos com monitoramento) e chama `PlanLimitsService::monitoringQuota` para cada escritório antes de chamar o engine.

`searchApi.publications` (`SearchApiJobs::capturePublications`, desde 11/11/2026) grava a situação de cada pesquisa em diários: o engine devolve `synced` e `failed`; as que falharam ficam com `PublicationSearch.lastError`/`lastErrorAt` (aviso e selo "Falha na captura" em Configurar publicações) e as lidas voltam ao normal. Sem resposta do engine, todas as pesquisas que a rodada leria ficam marcadas e o erro segue para a fila; desde 28/11/2026 isso segue os mesmos filtros do engine (ativas, fora da carência de 48 h, de escritório `ACTIVE` ou `TRIAL`, não excluído e com `publications` no plano), e as demais não recebem o aviso. A falha não avança `lastSyncAt`: o período é lido de novo na rodada seguinte (com a releitura de 7 dias), sem perder publicações. Também desde 28/11/2026, depois de gravar as publicações e o `lastSyncAt`, uma falha no vínculo automático, no aviso ou na auditoria só vai ao log do engine: a pesquisa conta como lida, sem o selo de falha do DJEN.

`monitors.oab.weekly` (releitura semanal por OAB, ligada em API Buscas) desde 28/11/2026: só roda para escritórios com `lawsuitSearch` no plano, lê primeiro as buscas lidas há mais tempo (`lastSyncAt` nulo primeiro, teto de 5000) e deixa a falha da fonte visível na própria busca: `errorCode = OAB_RERUN_FAILED` e `errorMessage` ("A última releitura semanal da OAB não foi concluída…"), sem mudar a situação (`FOUND`, `NOT_FOUND` ou `LINKED`), os resultados nem `lastSyncAt`, então a próxima releitura consulta o mesmo período. O detalhe da busca (`SearchResultModal`) mostra o aviso até uma releitura concluir, que o apaga. A falha do aviso de "novo(s) processo(s) encontrado(s) pela OAB" depois de gravar os resultados não conta como falha da releitura. A recuperação das importações automáticas (`monitors.auto-import.recover`) também passou a ignorar escritórios sem `lawsuitSearch`, deixando a pendência guardada até a função voltar (antes o job era recriado e pulado a cada minuto). Coberto por `MonitorsTest` (`test_releitura_oab_com_falha_da_fonte_fica_visivel_e_nao_perde_o_periodo`, `test_releitura_oab_nao_consulta_a_fonte_sem_a_busca_no_plano`, `test_recuperacao_da_importacao_automatica_espera_a_funcao_voltar_ao_plano`) e por `ResultsPage.test.tsx`.

## Busca de boas-vindas por OAB

Desde 26/11/2026 as boas-vindas não abrem sozinhas. Enquanto `User.welcomeOabPending` estiver ligado, o fim do menu mostra um lembrete (`WelcomeOabReminder`: cartão branco com sombra; com o card do teste grátis, este fica sempre na frente e o lembrete atrás, como gaveta fechada que mostra só o título e se abre ao passar o mouse ou com o foco na pilha, e fica aberta em tela de toque; no menu recuado, um ícone). "Cadastrar OAB" abre o modal do `WelcomeOabHost` ("Que bom ter você no Orvya!"), o × ("Lembrar depois") esconde o lembrete por 7 dias neste navegador (`orvya.welcome-oab.later.<usuário>` no localStorage) e "Não tenho OAB", no lembrete ou no modal, chama `DELETE lawsuit-monitors/welcome-oab`, que desliga `welcomeOabPending` sem criar busca (auditoria `user.welcomeOab.decline`, só na primeira vez; a rota vem antes de `DELETE lawsuit-monitors/{id}`). O lembrete só aparece fora de impersonação, em escritório que edita, para quem cadastra registros e com a busca automática ligada. A OAB que vem do site no cadastro (`?oab=&uf=`) continua importando direto, sem modal.

`POST lawsuit-monitors/welcome-oab` cria uma busca `OAB_BATCH` com `autoImport` (o único caminho que grava esse campo). Cada resultado elegível vira um `monitors.auto-import`, que chama `importResult(..., automatic: true)`.

Desde 17/11/2026 essa importação liga o monitoramento dos processos que ela mesma cadastra, por `PlanLimitsService::activateMonitoring(..., automatic: true)`. Sem vaga no plano (limite efetivo, com o ajuste do Super Admin), o processo entra sem monitoramento e sem erro; as vagas ficam com as primeiras importações. O processo que já estava cadastrado no escritório é só vinculado à busca e mantém o monitoramento como estava, e um CNJ com dígito verificador inválido entra sem monitoramento (o `activateMonitoring` recusaria o número e derrubaria a importação). Os andamentos completos da importação contam como carga histórica (`MonitoringTarget.initialized`), como na importação manual com monitoramento, então a primeira coleta só avisa o que for novo. A transação reconcilia a cota antes do bloqueio da importação, na mesma ordem das demais ativações.

`GET lawsuit-monitors/welcome-oab` devolve também `monitored` (processos importados pela busca que estão monitorados, sem os suspensos pela cota) e `monitoringFull` (há importados sem monitoramento e a cota não tem vaga). O quadro de acompanhamento do `WelcomeOabHost` mostra "N monitorado(s)" e, com `monitoringFull`, o aviso de que as vagas acabaram. Coberto por `MonitorsTest` (`test_boas_vindas_adiciona_e_monitora_os_processos_encontrados`, `test_boas_vindas_monitora_ate_o_limite_do_plano` e `test_boas_vindas_nao_tenho_oab_encerra_o_lembrete_sem_criar_busca`), por `WelcomeOabHost.test.tsx` e por `WelcomeOabReminder.test.tsx`.

## Publicações: regras do servidor

- **Limite de nomes** (`publicationNames`): cadastro e ativação de pesquisa conferem o limite e gravam na mesma transação, sob `pg_advisory_xact_lock("<tenantId>:publication-names")` (`PublicationsService::withNamesLock`). Pedidos simultâneos no limite: um passa, o outro recebe 402 `PLAN_LIMIT_REACHED` (`PublicationsConcorrenciaTest`). Pesquisa inativa não ocupa vaga. O downgrade acima do limite é recusado em `SubscriptionService::limitExcess`.
- **Abrangência por estado** (`ONE_STATE`, `MANY_STATES`): o DJEN é consultado nos tribunais dos estados escolhidos e nos superiores (STJ, TST, TSE, STM; o STF não é consultado no DJEN), como a tela informa.
- **Destinatários**: só membros ativos e que não são do portal. Ao salvar a pesquisa, a tela tira quem não está mais ativo (não aparece entre as opções e o servidor o recusaria).
- **Importação manual**: o CSV importa as linhas válidas e devolve as recusadas (`errors`, `rejectedItems`); a lista JSON (`items`) é validada inteira e, com um item inválido, nada entra (422 com `fieldErrors` em `items.<índice>.<campo>`, como o original). Desde 28/11/2026 o `ImportModal` mostra esses erros por linha (item 1 = linha 1), troca a lista da tentativa anterior e só diz "As demais já foram salvas" e "Reimportar somente rejeitadas" depois de uma importação parcial (`ImportModal.test.tsx`).

## Página da publicação

Desde 27/11/2026, clicar numa publicação da lista abre `/app/publications/:id` (`PublicationDetailPage`), com a aba, a busca e o período da lista na querystring (`status`, `q`, `period`). A linha inteira abre a página, menos os controles, os links e o clique que só terminou de selecionar texto; pelo teclado, o botão **Abrir publicação**. Os botões da IA na linha também levam à página: **Ver análise da IA** (já analisada) só abre; **Analisar com IA** abre pedindo a análise ao chegar (`state.runAi` com o id da publicação, para a próxima, que herda o estado da navegação, não pedir outra). Tratar fica na página ou nas ações em lote.

- **Texto completo** sem cortes, com cópia e os destaques de leitura: os prazos ("prazo de 15 (quinze) dias úteis") e as datas que `PublicationRules::suggestFromText` lê, e o termo pesquisado na lista (`publicationText.ts`). Os destaques só marcam o texto e podem ser desligados; os detalhes (data, diário, número, origem, pesquisa que capturou, recebimento e quem tratou) ficam no mesmo cartão, acima do texto.
- **Processo**: vincular sem concluir (`POST publications/{id}/link`, `{ matterId }`), em um clique para o processo com o mesmo número (`matterSuggestion`) ou pela busca. A publicação continua na mesma aba; a conclusão a registra nos andamentos do processo vinculado. Trocar é vincular de novo; a concluída responde 409 `PUBLICATION_ALREADY_ASSIGNED`, e processo oculto ou de outro escritório, 422 em `matterId`. Sem processo com o número, **Cadastrar processo** abre o cadastro com o número preenchido (`?cnj=`) e volta para a publicação ao salvar (`?returnTo=`, só endereços `/app/`); o salvamento faz o vínculo automático pelo número.
- **Atividades**: as sugestões do texto (regras e, com análise pronta, a IA, sem repetir tipo e dia) e **Revisar e criar atividades**, o `AssignModal` de sempre, que conclui ao salvar; as já criadas a partir dela (só as que o usuário vê, abertas por `?activity=`); e o + para uma atividade avulsa ligada à publicação (`sourcePublicationId`), sem concluí-la.
- **Tratamento**: concluir, dispensar, restaurar e **Não é do escritório** (com a confirmação de sempre), no cabeçalho. Concluir uma publicação cujo texto indica prazo ou audiência, sem nenhuma atividade criada, pede confirmação. Depois do tratamento, o aviso leva à próxima da lista (**Ir para a próxima**) ou de volta a ela; a excluída abre a próxima (ou volta à lista).
- **IA**: a análise da publicação, pedida pelo **Analisar com IA** do cabeçalho ou da lista (abrir a página não gasta créditos); o bloco **Análise com IA** aparece no alto quando há análise ou ela foi pedida. Com processo vinculado, a minuta de resposta (o `DraftModal` abre no formulário, com Manifestação e as orientações preenchidas) e a pesquisa de jurisprudência.
- **Próxima da lista**: `GET publications/{id}/neighbors?status=&q=&period=` devolve `previousId`, `nextId`, `position` e `total` na ordem da lista (`publishedAt` decrescente, `id` no empate, comparando o valor gravado com milissegundos). A tratada sai da aba, mas continua como referência: a próxima segue a partir dela e a posição fica nula. A página usa `nextId` no aviso depois do tratamento e na exclusão.
- `GET publications/{id}` passou a trazer também `search` (nome e OAB da pesquisa que capturou) e `activities` (as criadas a partir dela que o usuário vê; `activitiesCount` continua contando todas).

Coberto por `PublicationsTest` (`test_pagina_da_publicacao_traz_a_pesquisa_e_as_atividades_que_o_usuario_ve`, `test_vincula_a_processo_sem_concluir_e_a_conclusao_registra_nele` e `test_navegacao_entre_publicacoes_segue_a_ordem_e_os_filtros_da_lista`), por `PublicationDetailPage.test.tsx`, `PublicationsPage.test.tsx` e `publicationText.test.ts`.

## Critérios de conclusão

- Mesmos caminhos, flags e validações: coberto por `SearchApiGatewayTest` (todas as rotas e métodos do engine) e `MonitorsTest`.
- Busca, importação, lote, pausa, nova tentativa, coleta e cota: `MonitorsTest` com o provedor fictício.
- Portal restrito ao contato da sessão e sessão APP/PORTAL isoladas: `PortalTest`.
- Nenhuma chamada externa: `Http::fake` em todos os testes que tocam o engine.

## Testes executados

Resultado real, um arquivo por vez (`php artisan test tests/Feature/<Arquivo>.php`), em 09/11/2026:

| Arquivo | Resultado |
| --- | --- |
| `tests/Feature/MonitorsTest.php` | 27 aprovados, 150 asserções |
| `tests/Feature/SearchApiGatewayTest.php` | 11 aprovados, 149 asserções |
| `tests/Feature/PortalTest.php` | 4 aprovados, 27 asserções |

`artisan route:list`: `lawsuit-monitors` 16 (com `DELETE lawsuit-monitors/welcome-oab`, de 26/11/2026, ainda sem nova contagem), `superadmin/api-buscas` 24, `portal` 8.

Em 11/11/2026 (revisão de integridade, `docs/modulos/revisoes/monitoramento.md`): `SearchApiGatewayTest` 12 aprovados, 154 asserções; `PublicationsTest` 17 e `PublicationsConcorrenciaTest` 2 (19 aprovados, 290 asserções); suíte completa do backend com 1240 aprovados.

Em 17/11/2026 (monitoramento na busca de boas-vindas), no contêiner de verificações: `MonitorsTest` 30 aprovados, 165 asserções; `MonitorsCliTest`, `MonitorsConcorrenciaTest` e `SignupTest` 13 aprovados, 198 asserções; Pint e PHPStan sem apontamentos. No frontend, o Vitest de `modules/onboarding`, `modules/lawsuitSearch` e `site/help` teve 26 aprovados, com `tsc` e o lint de cores sem erros.

## Divergências e limites

1. **Andamentos da coleta na conexão admin.** Resolvido: `Matters/AutomaticMovements::persistCourtMovements` recebe `$connection` (padrão `pgsql`), e a coleta chama com `'admin'` (`MonitorsService.php`), no mesmo commit de andamentos, alerta, e-mail e watermark. A cópia `AdminCourtMovements.php` não existe mais.
2. **Catálogo vem do engine.** `modalityById` e `modalityWithAvailability` leem `/v1/court/admin/catalog`, com 60 s de cache (prazo igual ao original). O catálogo depende de `courts.ts` (1512 linhas), que não foi portado. Sem engine, criar busca por OAB, modalidade ou `COURT_SELECTION` por OAB falha com o erro do engine; a busca por CNJ não usa o catálogo. Na listagem, se o engine falhar, o rótulo de uma busca `MODALITY` cai para "Fonte específica" em vez de derrubar a tela.
3. **`assertActive` depende do provedor.** Com o provedor real vai como `{ lawsuitMonitorId, attempt }` (conferido pelo engine a cada etapa); com o fictício, como função, porque ele só aceita função.
4. **Auditoria e limite de taxa do painel** (`searchApi.*`, `sensitive()`) ocorrem no engine, conforme o README; o gateway não os duplica.
5. **Comandos operacionais.** `requestMonitoringRound` e `recoverMovementAlerts` têm os comandos do CLI original em `php artisan orvya:cli monitoring:verify | monitoring:round [tenantId] [--apply] | monitoring:recover-alerts <datas> [--apply]` (`Core/Console/MaintenanceCommands.php`). Conferidos no demo em 10/11/2026: `verify` e as simulações sem `--apply` respondem. Sem teste automatizado (ver pendências).
6. **`Schemas::publicCourtSettingsSchema`**: o `Z::preprocess` entrega `null` para campo ausente, então a conversão de `''` em `null` de `captchaDailyBudgetUsd` foi feita no objeto, para não apagar o orçamento quando o campo não é enviado.
7. **Rota do catálogo.** `SearchApi` carrega depois de `Monitors`, então `GET lawsuit-monitors/{id}` recusa `catalog` por expressão regular.
8. **Job adicional:** `monitors.import` não constava da lista do pedido, mas existe no original e foi registrado, pois `import-batch` depende dele.

## Casos do original não portados

- Concorrência real com barreira de banco: `monitor-import-concurrency` e "serializa ativações concorrentes" (`monitoring-quota`) passaram a ter equivalente em 10/11/2026, `MonitorsConcorrenciaTest` (dois processos, conferência em `pg_locks`; §14 da revisão funcional).
- Casos de `search-api.api.test.ts` que validam o comportamento interno do engine (cifragem, DataJud pelo transporte real, lista diária, fallback do conector): pertencem ao `services/engine` e não foram exercitados aqui.
- `monitor-cancellation` com servidor HTTP intermediário: coberto só em parte, por pausa e descarte de geração.
- Demais casos de `monitoring-quota` (redução de capacidade, instâncias com o mesmo CNJ, reativação), que testam `PlanLimitsService`, de outro módulo.
- Permissão `records.create`: todos os perfis a têm em `Permissions`, então a recusa não é alcançável com os perfis do helper.
- O caminho real pelo engine não foi testado de ponta a ponta: todas as chamadas foram simuladas com `Http::fake`.

## Pendências

Situação conferida em 10/11/2026. Resolvido e retirado: a cópia `AdminCourtMovements` e a falta dos comandos de CLI (divergências 1 e 5). Também retirados (§14 da revisão funcional): os testes dos comandos `monitoring:round` e `monitoring:recover-alerts`, com e sem `--apply` (`MonitorsCliTest`), e a concorrência real de importação e de ativação, com dois processos e conferência em `pg_locks` (`MonitorsConcorrenciaTest`). Em 28/11/2026 saiu também a falta de estado visível da releitura semanal por OAB (ver `monitors.oab.weekly` acima).

- **Caminho real pelo engine sem teste de ponta a ponta.** *Risco:* depende de credenciais de tribunais, fora do escopo deste ambiente. *Próximo passo:* homologação com credenciais.
- **Ajuste de limite que vence** (`customLimits.publicationNames.expiresAt`) pode deixar mais pesquisas ativas que o plano; a captura não as corta. *Próximo passo:* regra de produto (desativar as excedentes ou só bloquear novas ativações, como hoje).
- **Escritório inadimplente para de receber andamentos e publicações (13/11/2026, para decisão).** *Comportamento atual:* com a assinatura `PAST_DUE` (fatura vencida, antes da suspensão no 15º dia), as rodadas, a sincronização e a coleta do monitoramento (`MonitorsService`: `requestMonitoringRound`, `syncAll`, `collectMonitoring`, gravação dos andamentos) e a captura de publicações do engine (`publication-capture.service.ts`) só aceitam `ACTIVE` e `TRIAL`, e o e-mail de andamento (`MailService`) também. O app continua aberto para edição e mostra só "Regularize para manter o acesso". *Risco:* prazo perdido por publicação não recebida enquanto o escritório ainda trabalha normalmente. *Próximo passo:* o responsável decide entre manter (pressão para regularizar; então avisar no banner e no e-mail de atraso que a coleta parou) ou incluir `PAST_DUE` nesses filtros até a suspensão.

