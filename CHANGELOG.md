# Histórico de versões

## [2.3.33] — 03/12/2026

- Super Admin › Atendimento: caixas de entrada de website, com o widget do Chatwoot para vários sites e apps, identidade por HMAC e conversas na mesma lista do WhatsApp; chat do suporte dentro do app
- Super Admin › Captain: assistentes de IA que respondem nas caixas pelos Managed Agents da Anthropic, com documentos, FAQs, ferramentas, MCP, playground e tetos de gasto
- Super Admin › Atendimento: Copilot do Captain na conversa (resumo, sugerir resposta, perguntas e FAQs) e reescritas na caixa de mensagem
- Configurações › Captain: conta de IA do escritório (Captain incluído no plano, ChatGPT pela assinatura ou Claude por chave de API), funcionalidades, quem usa, teto e uso do mês
- Captain no app: botão nos textos, resumo e prazo sugerido nas publicações e resumo do processo
- Chat do Captain ("Perguntar ao Captain"): página com as conversas guardadas, @ para citar processos, contatos, atividades, documentos e publicações, / para habilidades (resumir processo, minha semana, triagem de publicações, redigir minuta, calcular prazo e outras), resposta em tempo real e propostas de prazo, tarefa, audiência, evento e minuta para conferir e salvar
- Super Admin › Captain › App dos escritórios: franquia por plano, escritórios do mês e cobrança das ações extras

## [2.3.32] — 03/12/2026

- Super Admin › ficha do usuário › Aparelhos: colunas mais largas, data de registro na dica do token e remoção no menu de ações

## [2.3.31] — 03/12/2026

- Super Admin › ficha do usuário: aba Aparelhos com os iPhones e Androids que recebem push, notificação de teste e remoção do aparelho, registradas em Atividades

## [2.3.30] — 03/12/2026

- Super Admin: logos oficiais nos cartões de Integrações (Asaas, Efí, Hostinger, Amazon S3, Google, ODSign, JUS.BR, Banco Central)
- Super Admin › E-mail: responder a uma mensagem enviada vai para quem a recebeu

## [2.3.29] — 03/12/2026

- Super Admin: E-mail no formato da caixa de conversas do Chatwoot, com balões e caixa de resposta embaixo
- Super Admin: cartões de integrações e planos compactos; cabeçalho das listas mais baixo
- Super Admin: formulários em linhas, dados em duas colunas nos cartões largos e cabeçalho das integrações sem faixa

## [2.3.28] — 03/12/2026

- Super Admin: espaço entre os nomes das abas

## [2.3.27] — 03/12/2026

- Super Admin: detalhe do escritório e do usuário com cabeçalho em faixa, dados com ícones e grade de números
- Super Admin: filtros de situação em fichas acima das listas; abas de detalhe com ícones
- Super Admin: correções do menu (seção ativa nas Configurações, espaços), abas, tabelas largas e cartões
- Super Admin: botões, busca, menus, avisos e diálogos no padrão do novo visual

## [2.3.26] — 03/12/2026

- Super Admin: novo layout no método do console do Chatwoot (menu lateral claro com grupos, conta no rodapé, sem barra superior no computador)
- Super Admin: barra de comandos (⌘K / Ctrl K) para ir a páginas, ações e buscar escritórios, usuários e cobranças
- Super Admin: Configurações com as seções no menu lateral; Painel com cabeçalho, instalação, atalhos e uso do servidor em faixa
- Super Admin: cartões, tabelas, selos e abas no novo visual; barra de abas e "Mais" no celular

## [2.3.25] — 03/12/2026

- JUS.BR: segunda conexão (conta) com as mesmas opções de login e revezamento das consultas entre as duas
- Painel: página do JUS.BR em blocos e colunas, com as duas conexões lado a lado
- Consultas judiciais: DataJud removido (sem uso)

## [2.3.24] — 03/12/2026

- Consultas judiciais: tribunal que recusa o IP de uma VM da AWS passa automaticamente para a outra
- Painel: recusas por VM na aba Saídas (AWS)

## [2.3.23] — 03/12/2026

- Consultas judiciais: duas saídas alternativas na AWS, com reserva automática para tribunais que recusam a saída direta
- Concorrência de cada tribunal se ajusta sozinha depois de 429 ou de respostas lentas
- "Só JUS.BR" disponível para qualquer tribunal (TJES e TJPI marcados)
- Painel: aba Saídas (AWS) em Integrações gerais e as VMs na visão geral
- eproc da 4ª Região (JFSC, JFRS, TRF4): login volta a funcionar pela nova entrada do SSO

## [2.3.22] — 03/12/2026

- Status público dos tribunais: correção do histórico de 90 dias da página status.orvya.net

## [2.3.21] — 03/12/2026

- Status público dos tribunais: dados com histórico de 90 dias para a página status.orvya.net (só os tribunais, pela sigla); /status do app passa a levar para lá
- Cobertura pública dos tribunais para a página do site
- Consultas judiciais: grupos renomeados (Justiça Estadual, Justiça Federal, Tribunais Superiores e Conselhos)

## [2.3.20] — 03/12/2026

- Consultas judiciais: abas reorganizadas (Visão geral, Estaduais, Federais, Trabalho, Superiores, JUS.BR, Fontes do CNJ e Integrações gerais), listas compactas com situação em verde, amarelo ou vermelho
- Página pública de status das integrações em /status, sem login, só com o estado de cada integração

## [2.3.19] — 03/12/2026

- TRTs: opção "Só JUS.BR" por regional na aba TRTs (PJe-JT); o TRT fica ligado no painel, mas a busca e o monitoramento vão direto ao JUS.BR/DJEN, sem login no PJe e sem CAPTCHA

## [2.3.18] — 03/12/2026

- TRTs: o login pelo PDPJ segue o redirecionamento do PJe para o painel

## [2.3.17] — 03/12/2026

- Monitoramento: processo em segredo de justiça desliga a busca automática e avisa o responsável; cada processo vai ao JUS.BR no máximo uma vez por dia; processos com falha vão para o fim da fila
- TRTs: aba "TRTs (PJe-JT)" em Consultas judiciais, com login único pelo PDPJ usando a conta do JUS.BR (sem CAPTCHA), CAPTCHA como reserva opcional e liga/desliga e teste de cada regional; os TRTs saem da lista de Tribunais
- TRTs que recusam o IP do servidor (TRT2, 5, 9, 14, 17 e 21) passam por uma saída alternativa

## [2.3.16] — 03/12/2026

- Monitoramento: falhas seguidas espaçam a nova tentativa de 30 min até 24 h, em vez de repetir a cada 30 min para sempre

## [2.3.15] — 03/12/2026

- Tribunais com conta: a busca logada vem sempre primeiro e não gasta CAPTCHA; o CAPTCHA só entra na consulta pública quando a conta falha

## [2.3.14] — 03/12/2026

- E-mail: códigos e redefinição de senha não são mais reenviados para caixa que o provedor já informou não existir (devolução 5.1.1), evitando novas devoluções

## [2.3.13] — 03/12/2026

- Ação principal dos modais, filtros e popovers como botão primário de altura reduzida
- Link "Cadastrar modelos" em azul, sublinhado no hover

## [2.3.12] — 03/12/2026

- Atendimento: mensagem recebida que fica para a equipe vira notificação push no app do iPhone de quem atende (conversa assumida avisa só quem atende; sem ninguém, toda a equipe com a área Clientes); o toque abre a conversa

## [2.3.11] — 02/12/2026

- App: a versão sai do menu lateral e fica centralizada no fim de todas as páginas
- Menu: a seta que alterna os cards virou só o ícone, um pouco transparente, sobre a borda do card da frente

## [2.3.10] — 02/12/2026

- Menu: cards do fim do menu mais compactos, com imagens mais baixas (5:2) e menos espaço entre o título, o texto, a imagem e o rodapé

## [2.3.9] — 02/12/2026

- Menu: seta embaixo da pilha de cards, que alterna os cards em sequência
- Menu: imagens nos cards do teste grátis, que leva aos planos, e do cadastro da OAB, que abre o modal
- Menu: imagens dos cards um pouco mais baixas (2:1)

## [2.3.8] — 02/12/2026

- Menu: os cards do fim do menu no desenho dos cards de novidades do Chatwoot, com os de trás menores e mais claros, "Dispensar" com saída animada e "Dispensar tudo"
- Menu: as Novidades vêm na frente, depois o lembrete da OAB e o teste grátis; a assinatura que pede ação fica na frente de todos
- Super Admin: Novidades com artigo do blog, que preenche o título, o resumo, a imagem e o "Ler mais"
- Favicon com o ícone do aplicativo da App Store

## [2.3.7] — 02/12/2026

- Menu: os cards do fim do menu (teste grátis, lembrete da OAB e Novidades) com o mesmo desenho: a frase inteira na frente e só o título, em cinza, atrás
- Menu: os cards de trás sobem 8 px ao passar o mouse, e a troca entre eles ficou mais suave
- Super Admin: Novidades em Configurações › Comunicação, com cards que aparecem no fim do menu do app, junto do teste grátis
- Super Admin: a situação das listas fica num menu lateral, fora dos filtros (Assinaturas, Faturas, Inadimplência, Conferência, Notificações de pagamento, Escritórios, Usuários, Planos, Atividades, Fila de e-mails e Modelos do WhatsApp)
- Super Admin: Configurações com menu lateral por bloco em Cadastro, Comunicação e Segurança

## [2.3.6] — 02/12/2026

- Menu: o lembrete da OAB e o card do teste grátis ficam um atrás do outro; o clique no título do card de trás o traz para a frente, com transição suave
- Menu: títulos dos cards numa linha só, com reticências quando falta espaço
- Processos: "Buscar dados" com o ícone de brilhos
- Processos: terceiros interessados com o mesmo visual das partes, com o nome em azul e sem moldura

## [2.3.5] — 02/12/2026

- Atividades: avatares das listas num cinza um pouco mais escuro, também na Lixeira
- Menu: o lembrete da OAB atrás do teste grátis sobe só um pouco ao passar o mouse e vem para a frente no clique do título

## [2.3.4] — 02/12/2026

- Busca por OAB: a marca de processo parado usa o último andamento informado pelo JUS.BR ou pelo tribunal; a última publicação do DJEN aparece à parte

## [2.3.3] — 02/12/2026

- Busca por OAB: JUS.BR e DJEN consultados ao mesmo tempo, com os primeiros processos em segundos
- Busca por OAB: partes completadas pelo JUS.BR, pelo DJEN e pelo tribunal, nessa ordem, com a busca sempre terminando no prazo
- Busca por OAB: processos sem andamento há mais de dois anos aparecem marcados e ficam fora da importação automática
- Busca por OAB: o resultado mostra a data do último andamento
- JUS.BR: um processo inacessível não suspende mais a integração
- JUS.BR: certificado recusado volta a ser tentado sozinho a cada 6 horas
- JUS.BR: OAB dos advogados lida corretamente
- JUS.BR: aviso por e-mail aos Super Admins quando a integração ficar suspensa
- Tribunais: a consulta de uma pessoa tem preferência sobre o monitoramento

## [2.3.2] — 01/12/2026

- Busca de processos por OAB: advogados com muitos processos não têm mais a busca interrompida aos 30 minutos

## [2.3.1] — 01/12/2026

- E-mail: botões da janela de escrever no padrão dos demais modais
- E-mail: botões com texto sem ícone, no padrão do app

## [2.3.0] — 01/12/2026

- Super Admin: nova página E-mail, com a caixa da plataforma como um cliente de e-mail
- E-mail: escrever, responder, responder a todos e encaminhar, com anexos
- E-mail: assinaturas e modelos de e-mail da equipe
- E-mail: seleção de várias mensagens e ações rápidas (lida, sinalizar, spam, lixeira e excluir de vez)
- Integrações: e-mail em abas, com o atalho para a caixa

## [2.2.3] — 01/12/2026

- Super Admin: caixa de entrada com as pastas numa faixa, leitura mais larga e rolagem própria da lista e da mensagem

## [2.2.2] — 01/12/2026

- Super Admin: integração de e-mail em seções no menu lateral (visão geral, caixa de entrada, enviados, entregabilidade, bloqueados, API, SMTP e campanhas)
- Super Admin: caixa de entrada como um cliente de e-mail, com pastas, lista, leitura e anexos
- Super Admin: gráfico diário de envios na entregabilidade

## [2.2.1] — 01/12/2026

- E-mail: remetentes automáticos (noreply, notas fiscais) não abrem atendimento
- Reach: a primeira sincronização espera a Hostinger criar os contatos antes das tags

## [2.2.0] — 01/12/2026

- E-mail: envio pela API de e-mail da Hostinger (Agentic Mail), com o SMTP de reserva
- E-mail: devoluções lidas na caixa, endereços inválidos bloqueados e marcados como devolvidos
- E-mail: descadastro em um clique nos avisos ("Parar de receber este aviso")
- Super Admin: painel de e-mail com entregabilidade, endereços bloqueados e mensagens recebidas
- Atendimento: canal E-mail (suporte@orvya.net entra na fila e a resposta sai por e-mail)
- Campanhas: contatos e tags sincronizados com o Hostinger Reach; "Novidades e dicas do Orvya" no perfil
- Perfil: aviso quando os e-mails do Orvya estão voltando

## [2.1.9] — 01/12/2026

- Super Admin: Planos, Funções, Cupons, Adicionais e Convênios em cartões
- Super Admin: cartões com ícone e título maiores, também nas Integrações
- Super Admin: modais de cupom, convênio e plano em blocos, com campos do tamanho do conteúdo
- Super Admin: lista de funções do plano em sequência, sem títulos de grupo
- Super Admin: abas sem ícones

## [2.1.8] — 01/12/2026

- Super Admin: Painel com Visão geral e Servidor juntos; Serviços, Integrações que pedem atenção e Últimos erros em 3 colunas abaixo dos gráficos
- Super Admin: Aquisição em abas (Visão geral e Conversões de anúncios)
- Super Admin: Conversões de anúncios com menu lateral por seção (Visão geral, Google Ads, Meta, Microsoft Ads e Fila de envios)
- Super Admin: Visão geral de Aquisição com período e resumo juntos e Agrupar por e CSV no funil
- Super Admin: bloco Gasto mensal por canal removido de Aquisição

## [2.1.7] — 01/12/2026

- Super Admin: Atividades virou um botão só com ícone no cabeçalho
- Super Admin: Painel organizado em abas (Visão geral, Servidor e Versões)
- Super Admin: Repositório em abas (Alterações e Conexão com o GitHub)
- Super Admin: Integrações em cartões
- Super Admin: Configurações reorganizadas em Cadastro, Comunicação, Segurança, Manutenção e Equipe Superadmin, sem a aba Servidor
- Super Admin: Equipe Superadmin passou a ser uma aba de Configurações
- Super Admin: Convênios passou a ser uma aba de Planos
- Super Admin: espaço uniforme entre os blocos de Aquisição

## [2.1.6] — 01/12/2026

- Índices dos cálculos com fontes de reserva: IPCA, INPC e IPCA-15 passam a ter o IPEADATA quando o IBGE e o Banco Central não respondem
- SELIC diária com reserva no IPEADATA e CDI com calendário de dias úteis próprio quando o site do Banco Central cai
- IPC-FIPE não fica mais travado quando a SGS do Banco Central atrasa: o mês novo vem do IPEADATA

## [2.1.5] — 01/12/2026

## [2.1.3] — 01/12/2026

- Cadastro de escritório pelo app do iPhone com o Google e com a Apple: quem já tem conta ligada entra direto; sem conta, o app pede nome e celular e cria o escritório na hora
- Cadastro pelo app do iPhone também por e-mail, com o código de confirmação enviado ao e-mail
- Cadastros feitos pelo app do iPhone já abrem a sessão longa ("Lembrar de mim"), como o login do app
- E-mail já cadastrado continua sem ligação automática ao Google ou à Apple; é preciso entrar com a senha e conectar em Meu perfil
- As rotas de login do app pelo Google e pela Apple seguem só para entrar, para as versões anteriores do app
- Notificações push do app Android: o backend passa a receber a credencial do FCM; sem ela, o envio fica desligado
- Publicação: nenhuma variável nova obrigatória; a credencial do FCM é instalada com scripts/fcm-credencial.sh

## [2.1.2] — 30/11/2026

- Cadastro com a Apple na tela de cadastro: o escritório é criado na hora, sem senha nem código de confirmação
- Quem já tem conta ligada ao ID Apple entra direto ao clicar em "Cadastrar com a Apple"
- Cadastro pela Apple pede nome, carteira de processos e celular, com o e-mail e o nome trazidos do ID Apple
- E-mail já cadastrado não é ligado à Apple automaticamente; é preciso entrar com senha e conectar em Meu perfil
- Confirmação da Apple vale 30 minutos; depois disso, é preciso clicar de novo em "Cadastrar com a Apple"
- Mensagens claras quando o cadastro de escritórios está desativado ou a Apple não informa o e-mail
- Botões "Cadastrar com o Google" e "Cadastrar com a Apple" agrupados na primeira etapa do cadastro
- Auditoria de novos cadastros passa a registrar a Apple como provedor de origem

## [2.1.1] — 30/11/2026

- Entrar com a Apple na tela de login do web, só para contas já ligadas ao ID Apple, o mesmo usado no iPhone
- Opção "Manter conectado" também vale para a entrada com a Apple no navegador
- Cartão do ID Apple em Meu perfil › Segurança para conectar a conta pelo navegador, com a senha atual
- Desconexão e exclusão da conta revogam o acesso à Apple pelo mesmo cliente (iPhone ou web) que fez o vínculo
- Publicação: definir APPLE_SIGNIN_WEB_CLIENT_ID (Services ID com Return URL <APP_URL>/login); em branco, sem botão
- Publicação: recriar os contêineres PHP para a nova variável e recarregar o nginx com a CSP liberando a Apple

## [2.1.0] — 30/11/2026

- Envio do logotipo do escritório agora funciona pelo teclado, com os botões Enviar, Trocar e Remover logotipo
- Adicionar anexo nas atividades aceita soltar arquivos e segue os mesmos limites e mensagens de recusa das demais telas
- Dicas do aviso do plano e do lembrete da OAB no menu recolhido seguem o padrão do app, com o mesmo foco de teclado
- Documentação atualizada para a fonte Inter, os ícones Lucide e as atividades sem checklists e comentários
- Ajustes internos: testes alinhados ao produto atual, CSS de fontes sem uso removidos e tipos da busca restaurados
- Publicação: reconstruir a imagem do engine para aplicar o schema com os novos campos de usuário e de atribuição

## [2.0.19] — 30/11/2026

- Ícones do app, do Super Admin, da página Suporte e do aviso de segurança dos e-mails trocados para o Lucide Regular
- Cálculos com ícone de calculadora e Monitor de buscas com o ícone do monitoramento do processo
- Botões Filtrar só com ícone; em Processos, Filtrar antes da pesquisa e Situação depois
- Campo Local da atividade abre direto a lista das modalidades e grava a escolhida
- Menu lateral com 6 px laterais e marcador do item ativo com 20 px de altura

## [2.0.18] — 29/11/2026

- Ícones do app, do Super Admin e da página Suporte trocados pelo SF Symbols 27 (peso Regular), no lugar do Material Symbols Sharp
- Cadeado do aviso de segurança dos e-mails no SF Symbols
- Notificações: movimentações com o ícone do Monitor de buscas e ícones menores no painel e na página

## [2.0.17] — 29/11/2026

## [2.0.16] — 29/11/2026

## [2.0.15] — 29/11/2026

- Orvya Sans 1.1 no app, no Portal, no Super Admin, nos e-mails e nos PDFs: algarismos mais estreitos, com menos espaço lateral e colunas de valores mais compactas
- Letras, acentos e pesos sem mudança

## [2.0.14] — 29/11/2026

- Fonte Orvya Sans (derivada da Commissioner, licença OFL) no app, no Portal, no Super Admin, nos e-mails, nos PDFs e nos arquivos DOCX e XLSX, no lugar da Noto Sans
- Pesos mantidos: 400 no texto e 500 no destaque

## [2.0.13] — 28/11/2026

- Ícones do app, do Portal e do Super Admin trocados do Font Awesome 4.7 para o Material Symbols Rounded (peso 400), no mesmo tamanho visual de antes
- Logo do WhatsApp mantido, já que o Material Symbols não tem ícones de marcas
- Ações de linha e botões de editar e adicionar das seções com o desenho do mesmo tamanho

## [2.0.12] — 28/11/2026

## [2.0.11] — 28/11/2026

- Iniciar sessão com a Apple no app do iPhone para contas com o ID Apple conectado em Meu perfil › Segurança, com a senha atual
- Acesso ao ID Apple revogado ao desconectar e ao excluir a conta, com a chave do Sign in with Apple

## [2.0.10] — 28/11/2026

- Entrar com o Google no app do iPhone passa a usar o cliente iOS do Google (PKCE, sem segredo): o servidor confere o ID token e o nonce de uso único

## [2.0.9] — 28/11/2026

- Entrada com Google no app do iPhone para contas já vinculadas, sem cadastro de escritório e com erros exibidos no app
- Exclusão da própria conta pelo usuário, com prévia antes de confirmar e e-mails de pedido e de conclusão
- Exclusão de usuários no Super Admin passa a usar a mesma rotina da exclusão feita pelo próprio usuário
- Correção do erro ao pedir a prévia de datas de um workflow ainda sem etapas
- Atenção: tópico padrão das notificações push do iPhone mudou para net.orvya.ios; revise APNS_TOPIC antes de publicar

## [2.0.8] — 28/11/2026

- Entrar com o Google no app do iPhone, com código de uso único e PKCE do próprio app, só para contas já ligadas ao Google
- Excluir minha conta pelo app do iPhone, com confirmação por senha ou e-mail e aviso aos administradores
- Prévia do fluxo de trabalho sem etapas deixa de dar erro; push do app do iPhone com o identificador net.orvya.ios

## [2.0.7] — 28/11/2026

- Fonte da interface, e-mails, PDFs, planilhas e documentos trocada de Ubuntu para Noto Sans, com texto regular no peso 400
- Créditos de IA ganham aba própria em Configurações, com saldo em destaque, pacotes, preço por crédito e extrato
- Compra de créditos de IA em página de checkout, com escolha do pacote e pagamento por cartão, Pix ou boleto
- Ícones trocados pelo Font Awesome 4.7 no app, Portal e Super Admin, com novos desenhos e tamanhos menores no menu lateral
- Minuta e pesquisa de jurisprudência no processo viram botões próprios, com os créditos que vão usar
- Botões em 14 px sem caixa alta no app e nos e-mails; cabeçalhos de tabela em 11 px negrito e breadcrumb em 13 px
- Modais e confirmações unificados, abertos perto do topo, com títulos em peso regular e fundo mais claro atrás
- Menu lateral marca a página atual com barra azul; menu secundário passa a ter itens de 40 px sem ícones
- Abas do painel da atividade ganham contorno, e os botões dos rodapés dos modais de IA ficam mais espaçados
- Publicação: reconstruir a imagem do engine (novas fontes) e aplicar a nova configuração do Nginx

## [2.0.6] — 28/11/2026

- Aba Créditos de IA no visual da IA: saldo em destaque, pacotes com preço por crédito, pedidos, custos e extrato
- Compra de créditos de IA no formato do checkout do plano, com cartão, Pix ou boleto pagos na própria página
- Interface da produção volta a ser servida pela imagem da versão, sem o Vite em HMR

## [2.0.5] — 28/11/2026

- Texto regular em 400 no app, no Super Admin, nos e-mails e nos PDFs; cabeçalhos das listas em 11 px e 700 em todas as colunas
- Botões e filtros em 14 px, sem caixa alta e sem espaçamento extra, inclusive o botão dos e-mails
- Todos os modais no padrão das atividades, sem bordas no rodapé e sem rolagem no cabeçalho; confirmações no mesmo componente
- Créditos de IA em aba própria nas Configurações; ações de IA em blocos com o custo em créditos
- Menu secundário sem ícones, agenda com etiquetas de cantos arredondados, ilustrações no azul primário e buscas padronizadas

## [2.0.4] — 28/11/2026

- Fonte Noto Sans substitui a Proxima Nova no app, no Super Admin, no Portal, nos e-mails, nas planilhas, nos DOCX e nos PDFs
- Light no texto, Regular no menu lateral e Medium nos destaques; Roboto segue só para símbolos que faltam nos PDFs
- Texto em caixa alta dos botões e filtros na altura normal da fonte, sem o esticamento vertical

## [2.0.3] — 28/11/2026

- Fonte Proxima Nova substitui a Ubuntu no app, no Super Admin, no Portal, nos e-mails, nas planilhas, nos DOCX e nos PDFs
- Regular no texto e no menu lateral e Bold nos destaques; Roboto segue só para símbolos que faltam nos PDFs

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
