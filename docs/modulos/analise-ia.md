# Análise com IA dos escritórios (fase 1)

Desde 25/11/2026. É uma ajuda de leitura e organização para a equipe do escritório: resume e organiza o conteúdo, e o
advogado confere antes de agir. Não redige peças: a redação de minutas fica para a fase 2. Não é o assistente Otto
removido: não há chat no site nem suporte por IA no app.

## O que faz

| Tarefa (`kind`) | Onde aparece | O que devolve |
| --- | --- | --- |
| `PUBLICATION` | Publicações: botão **Analisar com IA** na linha | Resumo, tipo de ato, providência, prazo e audiência sugeridos, urgência, confiança e pontos de atenção. **Adicionar atividades sugeridas** abre o formulário de sempre (`AssignModal`) com as sugestões da IA antes das sugestões por regra; nada é criado sem salvar. |
| `MATTER_SUMMARY` | Processo › Visão geral: cartão **Resumo com IA** | Do que trata o processo, a situação atual, a linha do tempo dos marcos (até 15), os próximos passos e os pontos de atenção, a partir do cadastro, dos andamentos (até 200 dos mais recentes) e das publicações vinculadas. |
| `MOVEMENT_CLIENT` | Andamentos: menu **Mais ações › Explicar ao cliente com IA** | Texto simples para o cliente, que o advogado revisa e edita. Só quem pode editar o processo publica no Portal do Cliente. |
| `DOCUMENT` | Documentos (processo e página geral): botão **Ler com IA** | Resumo, partes e pessoas, valores, datas e prazos e pontos de atenção, em seções. Cada afirmação traz o trecho e a página citados (citações da API da Anthropic). |

Regras comuns:

- A análise só roda quando alguém pede. A tela mostra "Analisando com IA…" e consulta o resultado a cada 2 s.
- O mesmo item, sem mudança, devolve a análise pronta, sem nova chamada ao modelo. **Refazer** pede outra. Quando o
  item muda depois da análise (andamento novo, texto editado), a tela avisa e oferece **Atualizar análise**.
- Toda análise mostra o aviso "Gerado por IA (modelo), pode conter erros: confira no texto original" e tem a avaliação
  útil/não útil (`feedback`), usada para medir a qualidade antes de mudar modelo ou instruções.
- O modelo nunca calcula datas. Ele diz quantos dias o prazo tem e como contar (úteis ou corridos). O vencimento é
  calculado no código, com `Dates::deadline`, os feriados nacionais e do escritório, a suspensão de 20/12 a 20/01
  (`Tenant.deadlineRecessSuspension`) e a regra do DJEN (a data capturada é a da disponibilização). É o mesmo cálculo das
  sugestões por regra.
- As instruções pedem que o modelo use só os dados enviados, sem inventar número de processo, data, nome, valor ou
  jurisprudência, e que ignore ordens escritas dentro do conteúdo analisado.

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

## Gasto e limites

- **Modelo e esforço por tarefa** (Super Admin): sem escolha, Claude Opus 5.5, com esforço baixo em publicações e
  explicações e médio no resumo e nos documentos. Haiku 5.5 e Sonnet 5.5 custam bem menos. A troca deve passar antes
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
  `AssistantUsage::PRICES`). O painel mostra os últimos 30 dias por tarefa, por modelo e os escritórios que mais usaram.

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
- Tabela `AiAnalysis` (migration `2026_11_25_100000_create_ai_analyses`), com RLS forçado por escritório e as
  referências conferidas por escritório em `database/sql/rls.sql`. Apagar o item apaga as análises dele.
- Fila própria `orvya-ai`, supervisor `ai` do Horizon (`HORIZON_AI_PROCESSES`, padrão 2, prazo de 330 s). O job tem
  prazo de 300 s e cada chamada ao modelo tem 240 s. Uma falha da API ganha uma nova tentativa; na segunda, a análise
  termina FAILED com o motivo. A falha nunca trava publicação, prazo, documento ou portal.
- Rotas: `POST /ai-analyses`, `GET /ai-analyses/latest?kind=&id=`, `GET /ai-analyses/{id}`,
  `PUT /ai-analyses/{id}/feedback`, `PUT /ai-analyses/{id}/client-text`, `DELETE /ai-analyses/{id}/publication`,
  `GET|PUT /office/ai-analysis`; no Super Admin (área Operação), `GET|PUT /superadmin/ai-analysis` e
  `PUT /superadmin/integrations/ai-offices/enabled`.
- Frontend `apps/web/src/modules/aiAnalysis` (painel da publicação, cartão do resumo, explicação do andamento, leitura
  do documento, cartão do escritório) e `superadmin/pages/integrations/AiOfficesPanel.tsx`.
- Testes: `backend/tests/Feature/AiAnalysisTest.php` (modelo roteirizado, sem rede) e
  `frontend/apps/web/src/modules/aiAnalysis/aiAnalysis.test.tsx`.

## Antes de liberar para escritórios

1. Cadastrar a chave de API em Integrações › Anthropic e conferir as cláusulas da ANPD no contrato com o fornecedor.
2. Ligar a integração, liberar a chave `aiAnalysis` só para os escritórios do beta e acompanhar o custo e as avaliações
   no painel.
3. Conferir um lote de publicações reais (prazo e ato) e de documentos antes de trocar o modelo de alguma tarefa.
4. Decidir preço e créditos por plano (decisão do dono): a fase 1 só tem tetos técnicos de gasto.

## Próximos passos

- **Fase 2**: minutas a partir do processo nos modelos DOCX do escritório e revisão de peças.
- Opção "não usar IA para este cliente" no contato, e marcação de segredo de justiça no processo. Hoje não existe
  nenhuma das duas no cadastro.
- Jurisprudência só com fonte verificável: validador de súmulas e temas e uma base parceira.
