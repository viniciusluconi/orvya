# Histórico de versões

## [2.0.2] — 28/11/2026

- Filtros do BI reunidos num só botão Filtrar, aplicados juntos e exibidos como etiquetas removíveis
- Ações de criar do Super Admin passam a "Adicionar plano/cupom/escritório/aviso/notícia/modelo", como no aplicativo
- Contador de não lidas do chat de suporte igual ao do sino, com limite de 99+
- Carregamentos deixam de anunciar "Loading" em duplicidade a leitores de tela e param com "reduzir movimento"
- Alça de arrastar padronizada nos planos do Super Admin e nas atividades do workflow, com o nome "Reordenar …"
- Análise de atividades ganha volta ao Business Intelligence e valores do processo usam o link de volta padrão
- Endereços do contato, matriz do fluxo de caixa e tabela de planos passam a usar o cartão padrão do Orvya

## [2.0.1] — 27/11/2026

## [2.0.0] — 27/11/2026

- Notificações push no app do iPhone (APNs): aparelhos em /me/devices, envio por job com acesso e preferências reconferidos e coluna Celular em Meu perfil › Notificações; desligado até APNS_KEY_ID e APNS_KEY_P8 serem configurados

## [1.8.17] — 27/11/2026

- Publicações ganham página própria com texto, processo, atividades, IA e vínculo a processo sem concluir
- Acesso aos módulos passa a depender só do plano; saem funcionalidades, exceções e o interruptor da IA no escritório
- Análise de publicação com IA passa a sugerir uma tarefa a conferir, além do prazo e da audiência
- Siglas de tribunais padronizadas (ex.: TRF-4) e mostradas só pela sigla em processos, documentos e análise com IA
- Fonte Ubuntu substitui Amazon Ember e Inter Tight no app, nos e-mails, nas planilhas e nos PDFs
- Observações da atividade sempre editáveis, conclusão simplificada e edições e modais de IA em modal centralizado
- Financeiro em seções, andamentos enxutos, aba Segurança removida e ícones, menus e calendário revisados
- Integrações do Super Admin reorganizadas; ODSign e Fábrica ativos quando configurados; chat do site aceita telefone
- Workers, filas Redis, despacho de crons e expurgo do arquivo descontinuado mais resistentes a falhas
- Publicação com migrations (reinício do histórico na 2.0.0 e siglas de tribunais); reconstruir o serviço engine
