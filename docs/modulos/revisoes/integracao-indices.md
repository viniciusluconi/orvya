# Revisão: integração Índices de cálculo

## O que a integração faz

Mantém as séries de índices econômicos usadas pelos cálculos jurídicos (`MonetaryIndex`, `MonetaryIndexValue`) a
partir de fontes públicas, sem chaves nem credenciais: Banco Central (SGS em `api.bcb.gov.br`; SELIC apurada em
`www3.bcb.gov.br`; histórico do Copom em `www.bcb.gov.br`), IBGE (SIDRA em `apisidra.ibge.gov.br`), IPEA (IPEADATA,
como fonte complementar) e B3 (CDI do último dia útil, como fonte complementar). Cada sincronização busca a série,
valida, compara com o que está gravado e, numa transação, grava inserções e revisões com histórico, incrementa
`seriesVersion`, atualiza `coveredThrough`, marca STALE os cálculos afetados de todos os escritórios e recalcula as
derivadas (IPCA-15 → IPCA-E → Taxa Legal; CDI diário → CDI mensal; SELIC diária → Taxa Legal). Os cálculos leem as
séries pela `seriesVersion` (`LoadProvider`), e cada resultado guarda as versões usadas (`indexVersions`).

## Pontos de entrada

- **Conectores** (`backend/app/Modules/Calculations/Connectors`): `SourceHttp` (timeout de 30 s, novas tentativas
  depois de 2, 8 e 30 s em rede, 5xx, 429 ou HTML; host "fora do ar" por 10 min), `BcbSgs`, `BcbSite`, `IbgeSidra`,
  `Ipeadata`, `B3`; `Outbound` restringe os hosts a uma lista fixa, só HTTPS na 443, sem usuário e sem seguir
  redirecionamento, com limite de 32 MB.
- **Sincronização**: `Sync::syncSeries` (por série), `Sync::loadSeedSeries` + `Seed::seedIpcaE` (carga única do IPCA-E
  de 01/1992 a 04/2000), `Sync::addManualIpcFipe` (cadastro manual), `Derive` e `Stale`.
- **Rodadas e agenda**: `CalculationIndicesService` (`round`, `tick`, `exclusive` com trava consultiva
  `pg_try_advisory_xact_lock` numa conexão própria), job `calculations.indices.sync` e cron
  `calculations.indices.tick` (`CalculationsModule`): backfill das séries sem cobertura, 06:00 todas, 09:30 e 18:00 CDI
  e SELIC diária, até 3 novas tentativas das que falharam.
- **Rotas** (`routes.php`, `CalculationIndicesController`, área OPERATIONS do Super Admin):
  `GET superadmin/calculation-indices/availability` (`platform.read`, área PLATFORM), `GET superadmin/calculation-indices`
  e `GET …/jobs` (`platform.read`), `POST …/sync`, `POST …/{code}/sync` e `POST …/IPC_FIPE/values` (`platform.write`).
  Do lado do escritório, `GET calculations/indices` e o cálculo (`compute`, `run`) consomem as séries.
- **Telas**: Super Admin › Integrações › Índices (`frontend/apps/web/src/modules/calculations/IndicesPage.tsx`, por
  `superadmin/pages/integrations/IndicesIntegrationPage.tsx`) e a seleção de índice na tela de cálculo
  (`CalculationPage.tsx`).

## Regras importantes

- **Idempotente**: valor igual (como número) não é regravado; sem diferença e sem mudança de cobertura, o job fica
  `NO_CHANGE` e a `seriesVersion` não muda.
- **Publicado x provisório**: as fontes complementares (IPEADATA, B3, SELIC apurada, Copom, fórmula da Taxa Legal) só
  entram numa série já carregada e só acrescentam datas depois da cobertura anterior, nunca revisam; a nota do job
  diz de onde vieram ("revisões aguardam a fonte oficial"). Quando a fonte oficial volta, ela revisa o valor
  complementar, os cálculos afetados ficam STALE e o histórico guarda a inserção e a revisão. O cadastro manual do
  IPC-FIPE só aceita o mês seguinte ao último gravado (`sourceRef = MANUAL`) e, desde 24/11/2026, só com a série já
  carregada.
- **Histórico**: toda inserção e revisão grava `MonetaryIndexValueHistory` (valor antigo, novo, versão e job); nada é
  apagado. As tabelas são globais: `orvya_app` só lê o catálogo e os valores e não acessa histórico, jobs e estado da
  agenda (`rls.sql`). Toda escrita passa pela conexão administrativa, dentro da trava.
- **Fonte fora do ar**: o job fica `FAILED` com uma frase curta em português; a série continua com a última versão
  válida, os resultados salvos não mudam e um cálculo com data depois da cobertura responde `INDEX_NOT_AVAILABLE`
  ("O índice … está publicado até …"). A cobertura nunca recua.
- **Validação**: plausibilidade por série (variação de preço até 30%, CDI e SELIC diários entre 0 e 1, Taxa Legal até 6
  casas, meta SELIC entre 0 e 100), continuidade das mensais e datas futuras descartadas; violação = `FAILED`, nada
  gravado.
- **Sem credenciais**: as fontes são públicas; nenhuma chave aparece em log, resposta ou teste. Os logs de falha
  inesperada levam só a mensagem do erro.

## Integridade

### Revisão de 24/11/2026 12:44 (horário de Brasília)

**Status: íntegro.** Os três achados abaixo foram corrigidos e cobertos por testes com `Http::fake` e
`Http::preventStrayRequests`. Todas as verificações obrigatórias passam.

**Conferido sem achado:** conectores (parse, janelas, novas tentativas, host fora do ar, lista de hosts,
redirecionamento, limite de tamanho); `diffRows`, `staleFromDate`, `applyDiff` (histórico de inserções e revisões);
complementares restritas a datas novas, inclusive no CDI montado com IPEADATA, B3 e o gravado; derivadas e Taxa Legal
retroativa; trava consultiva e cancelamento; agenda; autorização por perfil e área (OPERATIONS, PLATFORM na
disponibilidade, `platform.write` nas ações, 404 para quem não é da plataforma); RLS das tabelas globais; textos da
tela do Super Admin.

**Achados e correções**

1. **Carga inicial vazia tratada como sucesso** (média, `Sync::syncSeries`). Uma fonte que responde `[]` (ou 404 em
   todas as janelas da SGS) na primeira carga terminava `NO_CHANGE`, com a série ainda sem cobertura. Como o
   `backfillRetry` só é gravado em falha, o tick refazia esse backfill a cada minuto, chamando a fonte de novo e
   deixando as séries seguintes e os horários de 06:00, 09:30 e 18:00 para trás. *Correção:* na carga inicial, nenhum
   valor aceito vira `SeriesInvalid("A fonte não devolveu valores da série.")`. A alternativa oficial é tentada (ex.:
   SIDRA vazio → SGS 433) e, se todas vierem vazias, o job falha e o backfill espera 10 min. *Teste:*
   `CalculationsTest::test_carga_inicial_vazia_tenta_a_alternativa_e_falha_sem_dados`.
2. **Cadastro manual do IPC-FIPE numa série vazia** (média, `Sync::addManualIpcFipe` e
   `CalculationIndicesService::manual`). Sem valores gravados, qualquer competência era aceita e passava a ser a
   cobertura da série. Daí em diante a série contava como carregada: o backfill desde 02/1939 não rodava mais, as
   sincronizações liam só os últimos 400 dias e os cálculos anteriores davam meses faltando. O ramo "Cadastre o mês
   seguinte a undefined" era um resto do original. *Correção:* com a série vazia, o cadastro responde 422 no campo
   `competence` ("Aguarde a carga inicial do IPC-FIPE antes de cadastrar uma competência manual."); a tela avisa
   "Depois da carga inicial…". *Teste:* `CalculationsTest::test_valida_codigo_competencia_e_intervalo_do_ipc_fipe`
   (ajustado: série vazia recusada, sem cobertura; com 12/2019 gravado, 01/2020 aceito com `MANUAL`, histórico gravado
   e o valor publicado intacto).
3. **Cobertura da meta SELIC recuava** (baixa, ramo EVENT de `Sync::syncSeries`). A cobertura vinha só da última linha
   devolvida pela fonte. Com a SGS 432 fora do ar, o histórico do Copom cobria até hoje; quando a SGS voltava ainda sem
   os dias mais recentes, a cobertura recuava e a `seriesVersion` subia sem mudança de valor. *Correção:* a cobertura é
   a maior entre a anterior e a última linha recebida. *Teste:*
   `CalculationsTest::test_meta_selic_nao_recua_a_cobertura_da_complementar`.

**Testes novos dos pontos críticos**

- `test_fonte_fora_do_ar_vira_aviso_de_cobertura_sem_quebrar_calculos_feitos`: com o SGS e o IPEADATA respondendo 503,
  o job fica `FAILED` com a frase curta, e valores, histórico, cobertura e versão não mudam. O cálculo salvo continua
  `COMPUTED` com o mesmo resultado, a simulação dentro da cobertura funciona e, depois da cobertura, responde
  `INDEX_NOT_AVAILABLE` com "publicado até".
- `test_complementar_nao_sobrescreve_valor_publicado_e_preserva_historico`: o IPEADATA, com valor diferente para um mês
  já publicado, não o substitui e só acrescenta o mês novo. A fonte oficial que volta revisa o valor complementar
  (`REVISED`, cálculo STALE, histórico `[null → 0.7, 0.7 → 0.71]`), e uma nova rodada igual fica `NO_CHANGE`, sem
  mudar a versão.

**Fora da integração (para as verificações passarem):** a suíte do backend falhava em `SignupTest` e
`SupportOutreachTest` por mudanças feitas ao mesmo tempo em outra sessão (aceite dos avisos pelo WhatsApp no cadastro
e revisão dos textos dos modelos recomendados de 24/11/2026). As falhas continuaram iguais em várias execuções e foram
corrigidas com a menor mudança:

- migration nova `2026_11_24_130000_support_consent_signup_source.php`: a restrição `SupportConsent_source_check`
  (de 2026_11_18) não aceitava a origem `SIGNUP` que o cadastro grava (`OutreachConsent`), e o insert falhava sem
  aviso (a falha é engolida para não interromper o cadastro);
- `SupportOutreachTest`: `setUp` apaga os aceites deixados por outros testes, dentro da transação desfeita no fim (o
  cadastro grava sem transação, e esses aceites viravam candidatos às boas-vindas da rodada); e as duas expectativas
  passaram aos textos e botões revisados ("Tudo bem? Um lembrete rápido do *Orvya*" na fatura vencendo; "Quero ajuda"
  e "Parar promoções" nas dicas, como em `docs/modulos/atendimento-whatsapp.md`).

**Verificações executadas:** `backend-tests` (Calculations*: 42 testes; suíte completa na validação final),
`backend-style`, `backend-static`, `frontend-types`, `frontend-lint`, `frontend-tests`, `frontend-build`,
`services-tests` e `e2e-types`.

**Pendências (sem mudança nesta revisão):** as fontes continuam exercitadas só com respostas simuladas (sem rede
externa nas verificações), e o IPC-IBGE continua sem valores (ver Pendências em [calculos.md](../calculos.md)).
