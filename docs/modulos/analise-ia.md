# Análise com IA dos escritórios

Desde 25/11/2026. É uma ajuda para a equipe do escritório ler, organizar, redigir e pesquisar, e o advogado confere
antes de agir. Não é o assistente Otto removido: não há chat no site nem suporte por IA no app.

- **Fase 1, análise:** publicação, resumo do processo, explicação de andamento ao cliente e leitura de documento.
- **Fase 2, redação:** minuta a partir do processo e revisão de peça.
- **Fase 3, jurisprudência só com fonte:** citações marcadas para conferência e pesquisa em sites oficiais.
- **Fase 4, proteções:** segredo de justiça no processo e cliente que pediu para não usar IA.

## O que faz

| Tarefa (`kind`) | Onde aparece | O que devolve |
| --- | --- | --- |
| `PUBLICATION` | Publicações: chip **Analisar com IA**, sempre visível logo depois da situação, no degradê de roxo para azul da IA | Resumo, tipo de ato, providência, prazo e audiência sugeridos, urgência, confiança e pontos de atenção. **Adicionar atividades sugeridas** abre o formulário de sempre (`AssignModal`) com as sugestões da IA antes das sugestões por regra; nada é criado sem salvar. |
| `MATTER_SUMMARY` | Processo › Visão geral: cartão **Resumo com IA** | Do que trata o processo, a situação atual, a linha do tempo dos marcos (até 15), os próximos passos e os pontos de atenção, a partir do cadastro, dos andamentos (até 200 dos mais recentes) e das publicações vinculadas. |
| `MOVEMENT_CLIENT` | Andamentos: menu **Mais ações › Explicar ao cliente com IA** | Texto simples para o cliente, que o advogado revisa e edita. Só quem pode editar o processo publica no Portal do Cliente. |
| `DOCUMENT` | Documentos (processo e página geral): botão **Ler com IA** | Resumo, partes e pessoas, valores, datas e prazos e pontos de atenção, em seções. Cada afirmação traz o trecho e a página citados (citações da API da Anthropic). |
| `DRAFT` | Processo › Visão geral: cartão **Redação e pesquisa com IA** › **Minuta com IA** | Minuta do tipo escolhido (petição inicial, contestação, réplica, manifestação, recurso, contrarrazões, embargos de declaração, acordo, notificação, contrato de honorários, procuração ou outro), a partir do cadastro, dos andamentos e publicações recentes, das orientações do advogado, de até 5 documentos do processo e, se escolhido, de um modelo do escritório. Sai com os marcadores [preencher], [inserir precedente] e [conferir dispositivo], a lista do que completar e as citações a conferir. **Salvar como documento do processo** cria um documento padrão (editável, exportável em Word e PDF, sem compartilhar com o cliente). |
| `DOCUMENT_REVIEW` | Documentos: botão **Revisar peça com IA** | Resumo da peça, pontos a corrigir, pedidos e fundamentos, datas, valores e partes (conferidos com o processo, quando a pessoa o vê), citações a conferir e linguagem, com o trecho citado. |
| `CASE_LAW` | Processo › Visão geral: **Pesquisar jurisprudência** | Resposta, julgados encontrados e observações, pesquisados pela busca na web da Anthropic **só** em `jus.br` (tribunais e conselhos) e `planalto.gov.br` (legislação), com o link de cada fonte. A mensagem leva a pergunta e o tema do processo (ação, assunto, juízo), nunca o título com as partes, o número ou os nomes. |

Regras comuns:

- A análise só roda quando alguém pede. Enquanto ela roda, a tela mostra o carregamento próprio da IA (`AiPending` em
  `modules/aiAnalysis/AiParts.tsx`, estilos `.ai-thinking` em `styles/shadcn.css`): contorno em degradê, ícone `sparkles`
  pulsando num halo que gira, o que está sendo feito ("Lendo o documento com IA…", "Resumindo o processo com IA…") em
  degradê com brilho e três linhas que se preenchem, parado com `prefers-reduced-motion`. O resultado é consultado a cada 2 s.
- Leitura e revisão de documento: os botões da lista abrem o painel lateral, que pergunta antes de começar (`AiConfirm`,
  com o custo em créditos quando a cobrança está ligada); nada vai à IA sem o clique em "Começar leitura" ou "Começar
  revisão". A análise pronta abre direto.
- O mesmo item, sem mudança, devolve a análise pronta, sem nova chamada ao modelo. **Refazer** pede outra. Quando o
  item muda depois da análise (andamento novo, texto editado), a tela avisa e oferece **Atualizar análise**.
- Toda análise mostra o aviso "Gerado por IA (modelo), pode conter erros: confira no texto original" e tem a avaliação
  útil/não útil (`feedback`), usada para medir a qualidade antes de mudar modelo ou instruções.
- O modelo nunca calcula datas. Ele diz quantos dias o prazo tem e como contar (úteis ou corridos). O vencimento é
  calculado no código, com `Dates::deadline`, os feriados nacionais e do escritório, a suspensão de 20/12 a 20/01
  (`Tenant.deadlineRecessSuspension`) e a regra do DJEN (a data capturada é a da disponibilização). É o mesmo cálculo das
  sugestões por regra.
- As instruções pedem que o modelo use só os dados enviados, sem inventar número de processo, data, nome, valor ou
  jurisprudência, e que ignore ordens escritas dentro do conteúdo analisado. A minuta não cita julgado de memória: deixa
  [inserir precedente] no lugar.
- **Citações a conferir** (`CaseLawCitations`): súmulas, súmulas vinculantes, temas, recursos e ações (REsp, AREsp,
  AgInt, RE, ARE, ADI, RR, AIRR…) e números de processo encontrados na minuta e na revisão aparecem numa lista com a
  busca no site oficial (STF e STJ com a pesquisa pronta; TST e TSE na página de pesquisa). O formato certo não garante
  que o julgado exista nem que diga o que o texto afirma: a conferência é do advogado, no inteiro teor.

## Proteções (fase 4)

- **Segredo de justiça** (`Matter.judicialSecrecy`, no cadastro do processo, junto do acesso): a análise fica desligada
  para o processo e para as publicações, andamentos e documentos dele.
- **Cliente que não quer IA** (`Contact.aiOptOut`, em Contatos › Análise com IA, visível quando o Orvya oferece a análise
  ao escritório): a análise fica desligada nos processos em que ele é cliente e nos documentos ligados a ele.
- A regra (`AiAnalysisGuard`) vale no pedido (`AI_BLOCKED`, e a tela mostra o motivo no lugar do botão) e de novo no job,
  para a marcação feita depois do pedido. Ela olha o processo vinculado mesmo quando quem pede não o vê. Tirar do portal
  uma explicação já publicada continua possível.

## Como liga (três chaves, todas desligadas ao nascer)

1. **Super Admin › Integrações › IA dos escritórios**: interruptor "Ativa no painel". Usa só a chave de API de
   Integrações › Anthropic, cobrada por uso. A assinatura Claude (Claude Code) é do operador e não atende escritórios.
2. **Super Admin › Funcionalidades › Análise com IA** (chave `aiAnalysis`, desligada pela migração): global ou por
   escritório, para um beta controlado. O plano pode tirar a função (Planos › Funções › Inteligência artificial).
3. **Configurações › Escritório › Análise com IA**: um administrador do escritório liga
   (`Tenant.aiAnalysisEnabled`). Ao ligar, a tela lembra que, pela recomendação da OAB, os clientes devem ser
   informados do uso de IA. A mudança fica na auditoria (`office.aiAnalysis.update`).

O `/auth/me` publica `features.aiAnalysisSetup` (o Orvya oferece a análise ao escritório, com 1 e 2 ligadas) e
`features.aiAnalysis` (com 3 também). A SPA só mostra as telas com `true`.

## Modelos da OpenAI (opcional, desligado ao nascer)

A Anthropic é a base: a chave dela é obrigatória e é ela que atende quando a OpenAI não pode. Uma tarefa escolhida com
um modelo da OpenAI (Super Admin › Integrações › IA dos escritórios, coluna Provedor) só atende o escritório quando:

1. **Super Admin › Funcionalidades › Modelos da OpenAI na análise com IA** (chave `aiAnalysisOpenAi`, desligada pela
   migração `2026_11_26_160000_ai_analysis_openai_flag`) vale para o escritório, global ou por exceção;
2. **Integrações › OpenAI** está ligada e com a chave de API (aba Chave de API, cifrada no painel, ou
   `OPENAI_API_KEY` no servidor). A assinatura do ChatGPT (Codex CLI) é do operador e não atende escritórios.

Fora disso, a tarefa usa o Claude Opus 5.5 com o esforço padrão dela, sem erro para o escritório, e o painel avisa
quais tarefas estão nessa situação (`status.warnings`).

- Chamada em `AiAnalysisOpenAi` (Responses API pelo `OpenAiService`), no mesmo contrato do executor: texto em blocos com
  citações, motivo da parada (`max_tokens`, `refusal`) e uso (tokens, cache lido e buscas na web) para o custo,
  calculado pela mesma tabela `AssistantUsage::PRICES`. Os créditos não mudam com o provedor.
- As mesmas instruções e os mesmos esquemas (saída estruturada no modo estrito), `store` = false e uma
  `prompt_cache_key` por tarefa. Minuta e revisão de peça por streaming.
- PDF vai como arquivo (`input_file`), texto como texto. A OpenAI não tem citação de documento com página: na leitura e
  na revisão, as instruções pedem o trecho entre aspas e a página no próprio texto (sem o selo de página da tela).
- Jurisprudência: a busca na web da OpenAI só em `jus.br` e `planalto.gov.br`, até 5 chamadas (`max_tool_calls`); as
  citações de URL viram as fontes da pesquisa.
- Falhas: a primeira tentativa que falha na OpenAI volta para a fila, e a nova tentativa vai pelo Claude Opus 5.5. A
  análise que já estava na fila quando a OpenAI deixou de poder atender também roda pelo Claude. O modelo gravado na
  análise é o que atendeu.
- O cartão do escritório (Configurações › Escritório) diz a quais provedores os dados vão (`providers`), para o aviso
  ao ligar.

## Gasto e limites

Com a chave `aiCredits`, cada pedido também debita créditos do escritório, e a análise que falha devolve os créditos
([créditos da análise com IA](creditos-ia.md)). Os tetos abaixo continuam valendo.

- **Modelo e esforço por tarefa** (Super Admin): sem escolha, Claude Opus 5.5, com esforço baixo em publicações e
  explicações, médio no resumo, nos documentos, na revisão e na jurisprudência, e alto na minuta. Haiku 5.5 e Sonnet 5.5 custam bem menos. A troca deve passar antes
  pela avaliação de qualidade (avaliações útil/não útil e conferência de um lote real).
- **Tetos diários em dólar** (fuso de Brasília): o do Orvya (padrão US$ 20, soma de todos os escritórios) e o de cada
  escritório (padrão US$ 2). Passou do teto, os pedidos novos são recusados até o dia seguinte (`AI_BUDGET` /
  `AI_OFFICE_BUDGET`), e a análise já na fila termina com o motivo.
- **Por pessoa**: até 40 pedidos novos a cada 10 min. As análises reaproveitadas não contam.
- **Documentos**: até 100 páginas e 20 MB (ajustáveis até 600 páginas e 30 MB). Lê PDF, Word (DOCX, convertido em PDF
  pelo engine), texto e os documentos criados no Orvya. Link e imagem não são lidos (`AI_DOCUMENT_FORMAT`).
- **Cortes avisados**: publicação acima de 60 mil caracteres, andamento acima de 20 mil, processo com mais de 200
  andamentos e documento de texto acima de 300 mil caracteres. A análise considera só o começo, e o resultado diz isso.
- **Custo**: cada análise guarda os tokens e o custo estimado (a tabela de preços do assistente,
  `AssistantUsage::PRICES`), mais US$ 0,01 por busca na web da pesquisa de jurisprudência (até 5 buscas por pesquisa).
  A busca na web precisa estar liberada na organização da Anthropic (Console); sem ela, a pesquisa termina com o motivo. O painel mostra os últimos 30 dias por tarefa, por modelo e os escritórios que mais usaram.

## Portal do Cliente

A explicação publicada aparece no processo do cliente com a data do andamento. Se o andamento também foi compartilhado,
o texto original fica em "Ver o texto do andamento". Se não foi (os automáticos e os de publicação nunca são), o cliente
vê só a explicação. **Tirar do portal** esconde de novo. Só uma explicação por andamento fica publicada. Publicar e
tirar ficam na auditoria (`aiAnalysis.publish`, `aiAnalysis.clientText`, `aiAnalysis.unpublish`).

## Dados e privacidade

- Vai para o modelo só o item analisado: o texto da publicação (e o tipo de ação e o papel do cliente, quando o
  processo vinculado é visível para quem pediu), o cadastro do processo com as partes, os andamentos e as publicações
  (no resumo), o andamento (sem o nome do cliente) ou o arquivo do documento. As observações internas do processo não vão.
- O documento vai na própria chamada, sem a Files API, e nada fica guardado no provedor pelo Orvya.
- O Claude não roda no Brasil: a API oferece `global` ou `us`, e o Bedrock em São Paulo só tem o endpoint global. Isso
  é transferência internacional de dados, que pede as cláusulas-padrão da ANPD (Resolução CD/ANPD nº 19/2024) no
  contrato com o fornecedor e a menção nos termos com os escritórios. Esse texto legal é decisão do dono.
- Quem vê: a publicação exige o perfil com acesso a publicações; o processo e o andamento seguem a visibilidade do
  processo (`MattersService::getVisible`); o documento segue a lista de documentos (`visibleDocumentWhere`). A análise de
  outro escritório não existe para a API (RLS).

## Peças

- Backend `app/Modules/AiAnalysis`: `AiAnalysisService` (pedido, permissões, tetos, reaproveitamento, publicação no
  portal), `AiAnalysisRunner` (job `aiAnalysis.run`), `AiAnalysisContext` (entrada de cada tarefa), `AiPrompts`
  (instruções e formatos), `AiAnalysisResults` (validação, vencimento calculado e seções do documento),
  `AiAnalysisSettings` (GlobalSetting `aiAnalysis.settings`), `AiAnalysisUsage` (custo e números do painel).
- Tabela `AiAnalysis` (migrations `2026_11_25_100000_create_ai_analyses` e
  `2026_11_25_140000_ai_analysis_drafting_case_law_protections`, que traz `options`, os tipos novos e as marcações da
  fase 4), com RLS forçado por escritório e as referências conferidas por escritório em `database/sql/rls.sql`. Apagar o
  item apaga as análises dele.
- Fila própria `orvya-ai`, supervisor `ai` do Horizon (`HORIZON_AI_PROCESSES`, padrão 2, prazo de 900 s). O job tem
  prazo de 300 s e cada chamada ao modelo tem 240 s; na minuta e na revisão de peça, 840 s e 780 s, com a resposta por
  streaming. Na jurisprudência, a resposta pausada pela API durante as buscas (`pause_turn`) continua até 3 vezes. Uma falha da API ganha uma nova tentativa; na segunda, a análise
  termina FAILED com o motivo. A falha nunca trava publicação, prazo, documento ou portal.
- Rotas: `POST /ai-analyses`, `GET /ai-analyses/latest?kind=&id=`, `GET /ai-analyses/{id}`,
  `PUT /ai-analyses/{id}/feedback`, `PUT /ai-analyses/{id}/client-text`, `DELETE /ai-analyses/{id}/publication`,
  `POST /ai-analyses/{id}/document` (salva a minuta),
  `GET|PUT /office/ai-analysis`; no Super Admin (área Operação), `GET|PUT /superadmin/ai-analysis` e
  `PUT /superadmin/integrations/ai-offices/enabled`.
- Frontend `apps/web/src/modules/aiAnalysis` (painel da publicação, cartão do resumo, explicação do andamento, leitura
  do documento, cartão do escritório) e `superadmin/pages/integrations/AiOfficesPanel.tsx`.
- Testes: `backend/tests/Feature/AiAnalysisTest.php` (modelo roteirizado, sem rede) e
  `frontend/apps/web/src/modules/aiAnalysis/aiAnalysis.test.tsx`.

## Antes de liberar para escritórios

1. Cadastrar a chave de API em Integrações › Anthropic e conferir as cláusulas da ANPD no contrato com o fornecedor.
   Para usar a OpenAI: o mesmo com a OpenAI (contrato de tratamento de dados, retenção da API e transferência
   internacional), a política de privacidade com a OpenAI entre os provedores (decisão do dono) e um lote real por
   tarefa antes de liberar a chave `aiAnalysisOpenAi`.
2. Ligar a integração, liberar a chave `aiAnalysis` só para os escritórios do beta e acompanhar o custo e as avaliações
   no painel.
3. Conferir um lote de publicações reais (prazo e ato) e de documentos antes de trocar o modelo de alguma tarefa.
4. Decidir preço e créditos por plano (decisão do dono). A cobrança por créditos está pronta e desligada: ver
   [créditos da análise com IA](creditos-ia.md).

## No site e na central de ajuda

O site (fora deste repositório, [site e central de ajuda](site-externo.md)) apresenta a análise com IA desde 26/11/2026 (publicado às 12:02 UTC):

- **Página do recurso** em `orvya.net/recursos/analise-com-ia` e **seção na página inicial**, logo depois do tour do
  produto. Os textos dizem só o que as tarefas acima fazem, sem número de ganho de tempo, preço ou créditos com valor, e
  repetem as garantias desta página: só roda a pedido, nada é criado sem revisão, o vencimento é calculado pelo Orvya,
  a jurisprudência vem só de `jus.br` e `planalto.gov.br` e o segredo de justiça fica de fora.
- **Ilustração em HTML e CSS** (sem captura de tela), com dados fictícios: o chip **Analisar com IA** no degradê do roxo
  (`--identity-ai-violet`, #7C3AED) ao Azul Profundo e o resultado da publicação, do resumo do processo, da leitura de
  documento e da minuta.
- **Central de ajuda:** categoria Análise com IA (`orvya.net/ajuda/analise-com-ia`), com "Usar a análise com IA" (onde
  fica cada botão e o que cada tarefa devolve) e "Ligar a análise com IA no escritório" (a chave do administrador, o que
  vai para a IA, segredo de justiça, cliente sem IA e créditos).
- Mudou um rótulo, um botão ou uma regra desta página? Revise também esses textos (`frontend/src/site/content/features.ts`,
  `components/AiPreview.tsx` e `help/artigos/analise-com-ia/` no código do site).
- Desde 26/11/2026 (12:51 UTC), a **Análise com IA** aparece nos cartões e na tabela dos planos do site e a página diz
  em quais planos ela está, pela marcação `aiAnalysis` de cada plano. A pergunta sobre créditos foi publicada com o OK
  do dono; se a cobrança por créditos deixar de valer para todos, tire-a da página.

## Próximos passos

- Base de jurisprudência parceira (Jusbrasil, Escavador, JUIT, Turivius) para conferir o inteiro teor sem sair do Orvya:
  depende de contrato e credenciais.
- Preço e créditos por plano (decisão do dono): a cobrança por créditos está pronta atrás da chave `aiCredits`
  ([créditos da análise com IA](creditos-ia.md)); sem ela, só os tetos técnicos de gasto.
