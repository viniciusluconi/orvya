# Créditos da análise com IA

A cobrança da [análise com IA](analise-ia.md) passa a ser por
créditos: cada escritório tem um saldo, cada tarefa usa um número de créditos e o escritório compra pacotes quando a
franquia do plano acaba. Se o plano excluir a função `aiCredits`, a análise segue só com os tetos diários em dólar.

Preços, franquias, pacotes e o texto legal são decisões do dono. Os valores abaixo são sugestões, editáveis no Super
Admin, e precisam de calibração com o custo real do beta.

## Como funciona

- **Saldo** é a soma dos lotes válidos do escritório. Um lote é a avaliação grátis, a franquia do mês, um pacote pago ou
  uma concessão do Orvya. O consumo usa primeiro o lote que vence antes.
- **Franquia do mês** (`PLAN`): os créditos do plano do escritório, de 1º ao último dia do mês (fuso de Brasília), sem
  acumular. Vale para o escritório ACTIVE ou PAST_DUE com a assinatura ACTIVE ou PAST_DUE, cortesia incluída. O Super
  Admin pode negociar uma franquia própria para o escritório.
- **Avaliação grátis** (`TRIAL`): uma vez por escritório, até o fim da avaliação.
- **Pacote** (`PURCHASE`): comprado em Configurações › Créditos de IA por quem gere o plano
  (`plan.manage`). Vale pelo prazo da validade dos pacotes (padrão de 12 meses).
- **Concessão** (`GRANT`): o Super Admin dá créditos a um escritório (cortesia, negociação, correção), com validade e
  motivo, registrados na auditoria (`aiCredits.grant`).
- Os lotes nascem sob demanda, na primeira leitura do saldo ou no primeiro pedido do mês. Não há cron.

### Débito por tarefa

| Tarefa | Créditos (padrão) |
| --- | ---: |
| Publicação | 1 |
| Andamento explicado ao cliente | 1 |
| Resumo do processo | 2 |
| Leitura de documento | 2 até 10 páginas, +2 a cada 10 páginas |
| Revisão de peça | 3 até 10 páginas, +2 a cada 10 páginas |
| Pesquisa de jurisprudência | 5 |
| Minuta de peça | 15 |

- O pedido novo debita o custo fixo da tarefa na mesma transação em que a análise é gravada. Sem saldo, a resposta é
  422 `AI_CREDITS` (com `needed` e `balance`) e nada fica gravado nem enfileirado.
- Na leitura e na revisão de documento, o adicional por página é cobrado depois de montar a entrada e antes de chamar o
  modelo. As páginas vêm do PDF (ou, sem contagem, de cerca de 100 KB por página) e, nos textos, de 3.000 caracteres por
  página. Sem saldo para o adicional, a análise termina FAILED com o motivo, o modelo não é chamado e o que foi
  debitado volta.
- A análise reaproveitada (o mesmo item, sem mudança) não cobra. **Refazer** e **Atualizar análise** cobram.
- A análise que termina FAILED (falha da API, documento ilegível, fila indisponível) devolve tudo o que debitou.
  Repetir a devolução não devolve duas vezes.
- Os tetos diários em dólar e o limite por pessoa continuam valendo como proteção.

### Sugestões iniciais (decisão do dono)

- Franquia mensal: Essencial 30, Profissional 100, Business 300, Enterprise 800, Interno 800. Avaliação: 30.
- Pacotes: 100 créditos por R$ 59,00, 300 por R$ 149,00 e 1.000 por R$ 449,00.
- Regra para calibrar: créditos da tarefa ≥ custo p90 da tarefa ÷ custo desejado por crédito. Com 1 crédito = até
  US$ 0,03 de custo, o pacote mais barato por crédito (R$ 0,45) fica a mais de 2,6 vezes o custo no pior caso. O painel
  do Super Admin mostra, por tarefa, o custo real por crédito, o custo p90 e o máximo dos últimos 30 dias.

## Compra e pagamento

- O pedido gera uma fatura da plataforma de tipo `AI_CREDITS` (`PlatformInvoice.kind`, id `aic_…`), com a quantidade
  de créditos em `origin.aiCredits`, cobrança `UNDEFINED` no Asaas e vencimento em 3 dias (ajustável). É paga nas mesmas
  telas da fatura do plano: Pix, boleto ou cartão digitado no Orvya (`POST /subscription/invoices/:id/card`), sem
  tokenização.
- Paga (webhook ou conciliação), o pacote vira um lote logo depois do commit e na próxima leitura do saldo. Os
  administradores recebem o e-mail "Créditos de IA liberados".
- **Vencida sem pagamento**, a fatura é cancelada aqui no próprio evento (nunca fica OVERDUE: não entra na régua de
  cobrança, não deixa a assinatura PAST_DUE e não bloqueia a reativação) e o job `aiCredits.cancelInvoice` apaga a
  cobrança no Asaas, com novas tentativas. Se o pagamento chegar mesmo assim, os créditos entram.
- **Estornada ou contestada** (REFUNDED, REFUND_REQUESTED, REFUND_IN_PROGRESS e os estados de chargeback), o lote do
  pacote perde o que restava (`REVOKE`). Uma contestação revertida a favor do Orvya não devolve os créditos sozinha: o
  Super Admin concede de novo.
- Os pacotes ficam fora da fatura em aberto do plano (`GET /subscription` → `openInvoice`), da conversão de anúncios
  (o primeiro pagamento continua sendo o da assinatura) e da renovação. Até 3 pedidos em aberto por escritório.
- Escritório sem cliente no Asaas precisa do CPF ou CNPJ (do cadastro do escritório ou dos dados de cobrança) para
  comprar.

## Onde aparece

- **Botões da IA**: o custo da tarefa e o saldo ao lado do botão que pede a análise, e "Usou N créditos" no rodapé de
  cada análise.
- **Configurações › Créditos de IA** (aba própria desde 28/11/2026, visível só com a cobrança por créditos ligada; antes um bloco em Configurações › Escritório). Visual da IA: saldo em destaque num bloco com o contorno em degradê, "Comprar créditos", pacotes lado a lado com o preço por crédito e o selo "Melhor preço", pedidos em aberto com "Pagar", origem dos créditos, custos e extrato. A compra é a página `/app/config/ai-credits/comprar`, no formato do checkout do plano: pacote e forma de pagamento (cartão, Pix ou boleto) à esquerda, resumo à direita, "Gerar cobrança" e o pagamento na própria página (`?pacote=` e `?pedido=`). saldo, franquia e renovação, uso do mês, lotes e vencimentos, quanto
  cada tarefa usa, extrato, pedidos aguardando pagamento e a compra de pacotes (só para quem gere o plano).
- **Super Admin › Integrações › IA dos escritórios**, abaixo dos ajustes da análise: créditos por tarefa, franquia por
  plano, avaliação, pacotes (até 6, com código, créditos, preço e "à venda"), validade e prazo de pagamento, franquia
  negociada e concessão por escritório, e o uso dos últimos 30 dias. O preço do pacote usa o campo em reais: digite os centavos ou cole o valor completo (por exemplo, `R$ 1.234,56`). Se a busca do escritório falhar, **Tentar novamente** repete a consulta sem apagar o termo.
- **Super Admin › Planos › Funções** permite escolher quais planos usam créditos de IA.

## Como liga

1. Revisar e salvar os créditos por tarefa, as franquias e os pacotes no Super Admin (decisão do dono).
2. Atualizar os termos de uso com a validade dos créditos, a franquia que não acumula e o direito de arrependimento de
   7 dias do CDC (art. 49) para pacotes não usados. Hoje o estorno é manual, pela fatura no Super Admin.
3. Escolher os planos que usarão créditos de IA, acompanhar o custo por crédito e ajustar os pesos.
4. Ligar para todos e publicar os pacotes no site (`orvya.net/planos`), se for o caso.

O `/auth/me` publica `features.aiCredits` só quando a análise é oferecida ao escritório e a chave está ligada.

## Peças

- Backend `app/Modules/AiAnalysis/Credits`: `AiCreditsService` (saldo, lotes sob demanda, débito, adicional por página,
  devolução, compra, cancelamento do pedido vencido, concessão e números), `AiCreditsSettings` (GlobalSetting
  `aiCredits.settings`), `AiCreditsController` (`GET /office/ai-credits`, `POST /office/ai-credits/purchase`),
  `AiCreditsAdminController` (`GET|PUT /superadmin/ai-credits`, `GET /superadmin/ai-credits/offices/{tenantId}`,
  `POST /superadmin/ai-credits/offices/{tenantId}/grant`, área Operação) e `Schemas`.
- Integração: `AiAnalysisService::request` (débito), `AiAnalysisRunner` (adicional por página e devolução na falha),
  `AiAnalysisContext` (páginas do documento), `BillingEventsService` (pacote pago, vencido e estornado) e
  `SubscriptionService::current` (pacote fora da fatura do plano).
- Tabelas `AiCreditBucket` e `AiCreditMovement` (migration `2026_11_26_100000_create_ai_credits`, que também cria
  `AiAnalysis.creditsCharged` e a chave `aiCredits` desligada), com RLS forçado por escritório. O runtime só acrescenta
  linhas ao extrato (`REVOKE UPDATE, DELETE` em `database/sql/rls.sql`).
- Frontend: `modules/aiAnalysis/OfficeAiCreditsCard.tsx`, `AiCreditsHint` e o "Usou N créditos" em `AiParts.tsx`, a API
  em `modules/aiAnalysis/api.ts` e `superadmin/pages/integrations/AiCreditsPanel.tsx`.
- Testes: `backend/tests/Feature/AiCreditsTest.php`.

## Próximos passos

- Add-on mensal de créditos na assinatura (receita recorrente para quem usa muito): exige mudar o valor da assinatura no
  Asaas, como o usuário adicional.
- Limite de créditos por pessoa dentro do escritório, definido pelo administrador.
- Aviso por e-mail ao administrador quando o saldo passar de 80% do uso da franquia.
