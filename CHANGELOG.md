# Histórico de versões

## [1.8.16] — 26/11/2026

- Corrige as sombras do chat de suporte, que sumiam quando o foco entrava no painel, no botão do canto ou nos cartões
- Mostra o anel de foco do teclado no chat de suporte junto com a sombra, em vez de substituí-la
- Remove a borda e o anel de foco extras do campo de escrever do chat; a caixa em volta é a moldura
- Aumenta o espaço entre o campo de escrever e o botão de enviar do chat de suporte

## [1.8.15] — 26/11/2026

- Nova paleta com Azul Profundo #006ED5 e cinzas neutros no app, logomarca, favicon, ícone do app e e-mails
- Ícones do app, do Portal e do Super Admin trocados pelo Fluent UI System Icons, da Microsoft
- Chat de suporte do app redesenhado no formato Messenger, com abas Início e Mensagens
- Leitura e revisão de documentos com IA pedem confirmação, com o custo em créditos, antes de começar
- Carregamento da análise com IA ganhou animação própria, mostrando o que está sendo feito
- Excluir um atendimento passa a desvincular os documentos, despesas e honorários ligados a ele
- Rodapés de modais com botões só em texto e "Excluir" em vermelho; botões de ajuda ⓘ removidos
- Listas de atividades sem o botão de prioridade, que segue no painel e no lote; abas com texto de 14 px
- Telas de acesso com filtro de notícias só no histórico, link Site do Orvya no cabeçalho e rodapé só com a versão
- Publicação: rodar a migration 2026_11_26_190000_consultation_links_set_null e versionar os arquivos novos

## [1.8.14] — 26/11/2026

- Corrige a calculadora de intervalo e de prescrição, que fechava a área ao digitar uma data
- Botão do chat em azul sólido, com o ícone em duas camadas
- "Aplicar" do painel de filtros e demais botões ao lado de "Cancelar" ficam só em texto, como nos modais
- Logo e botão de recolher do menu lateral centralizados na faixa do cabeçalho
- Rótulos do menu lateral em 15 px e seta de 16 px nos botões de menu com texto
- Categorias dos lançamentos do Financeiro em selos coloridos
- Nova animação da IA enquanto prepara a resposta
- Ajustes nos cartões de planos, na tela de entrada e no botão "Começar agora" do cadastro

## [1.8.13] — 26/11/2026

- Chat do app abre com uma saudação, sem pedir dados, e só depois pede o telefone explicando o motivo
- Pergunta da mensagem no chat do app fica mais cordial: "como podemos ajudar você hoje?"

## [1.8.12] — 26/11/2026

- Troca os ícones do app, do Portal e do Super Admin pelo Font Awesome Pro 7.3.1
- Usa ícones finos no menu lateral e no cabeçalho e um pouco mais grossos nas ações rápidas das listas
- Muda a cor primária para #006ED5 e atualiza logo, favicon e imagens dos e-mails
- Deixa os botões no Medium sem contorno, com o texto levemente mais alto
- Deixa os botões do rodapé dos modais só em texto, com "Excluir" em vermelho
- Refaz a paginação só com setas e números em cinza, sem "Anterior" e "Próxima"
- Fixa a pesquisa do cabeçalho no tamanho expandido
- Tira o ícone do botão da pessoa no cabeçalho, que mostra só o nome
- Mostra o nome das partes do processo em azul, sublinhado só ao passar o mouse
- Usa "$" no Financeiro do menu e reduz ícones das ações dos cartões e da barra em lote
- Publicação exige rodar a migration consultation_links_set_null (chaves de Consultation com ON DELETE SET NULL)

## [1.8.11] — 26/11/2026

- Boas-vindas pela OAB não abrem mais sozinhas e viram um lembrete no fim do menu com o botão "Cadastrar OAB"
- Lembrete da OAB pode ser adiado por 7 dias no navegador ou encerrado de vez com "Não tenho OAB", com registro na auditoria
- Lembrete da OAB fica atrás do card do teste grátis e se abre ao passar o mouse; no menu recuado aparece como ícone
- Modal de boas-vindas ganha novo título e textos, com os botões "Agora não" e "Não tenho OAB" separados
- Onboarding removido: saem coachmarks, checklists e dicas, e a chave "Onboarding" de Funcionalidades e Planos
- Aviso do Super Admin protegido passa a citar o administrador criado na instalação, não mais o "do onboarding"
- Publicação exige rodar a migration remove_onboarding, que tira do banco os dados de dicas e onboarding

## [1.8.10] — 25/11/2026

- Remove o CRM (Kanban) do app, do Super Admin e dos planos; quadros, colunas e posições são apagados sem cópia
- Permite escolher modelos da OpenAI por tarefa na análise com IA, com volta ao Claude Opus 5.5 se a OpenAI falhar
- Libera os modelos da OpenAI por escritório pela funcionalidade aiAnalysisOpenAi, que nasce desligada
- Mostra no cartão de IA do escritório a quais provedores os dados são enviados
- Corrige o erro na primeira mensagem do chat do app e abre uma prévia sem envio para a equipe do Orvya
- Mostra botões, rodapé e mídia dos modelos na conversa do suporte e o tipo das mensagens que o WhatsApp não repassa
- Gera o arquivo de conversões do Google Ads por ação (?evento=) e sobe o limite para 240 leituras por hora
- Adota novo pacote de ícones, redesenha sino, botão + e perfil do cabeçalho e deixa menus e listas mais compactos
- Troca a fonte Satoshi pela Amazon Ember no app, nos PDFs, nos e-mails e nos arquivos DOCX e XLSX
- Exige rodar as migrations (CRM, ícones dos avisos, chat do app e flag da OpenAI) e reconstruir o engine

## [1.8.9] — 25/11/2026

- Chat no app passa a abrir o atendimento: a primeira mensagem dava erro e a conversa não chegava ao Atendimento
- Equipe do Orvya vê o chat no app no próprio escritório, como prévia, sem enviar mensagem
- Esc no chat do app devolve o foco ao botão do canto também logo depois de a pergunta aparecer
- Publicação com migration (vínculo do contato pelo app); nada a fazer depois de publicar

## [1.8.8] — 25/11/2026

- CRM (Kanban) removido do app, do Super Admin, dos planos, dos avisos e da ajuda; quadros, colunas e posições das atividades são apagados sem cópia
- Fonte Amazon Ember no app, nos PDFs, nos e-mails e nos arquivos DOCX e XLSX
- Novo pacote de ícones (Light e Solid), com desenhos da Font Awesome 4.7 nos ícones regulares; ícones dos avisos globais convertidos
- Cabeçalho com sino, botão + e perfil redesenhados; envio de documentos só com o ícone
- Opções de menus, listas e buscas com 28 px de altura e texto de 14 px
- Cancelar só em texto também nos filtros, popovers e editores que ele fecha
- Título das atividades nas listas e número do processo na lista de processos em peso 600
- Telas do escritório com menos texto e blocos lado a lado; Feriados e Listas de tarefas em modal
- Créditos da análise com IA prontos, desligados pela chave aiCredits
- Arquivo de conversões do Google Ads por ação (`google-ads.csv?evento=`), no formato da conexão HTTPS da Central de dados
- Arquivo por ação com cabeçalho na primeira linha, hora com fuso e só as conversões da ação escolhida
- Endereço do arquivo de conversões aceita 240 leituras por hora e conta à parte as falhas de senha, no máximo 30 por hora
- Publicação com migrations (remoção do Kanban, créditos de IA e ícones dos avisos); depois de publicar, crie no Google Ads uma conexão HTTPS por ação, com o endereço `?evento=`

## [1.8.7] — 25/11/2026

...

## [1.8.6] — 25/11/2026

...

## [1.8.5] — 25/11/2026

- Chat de suporte dentro do app, pelo ícone no canto, para quem está logado, com uma conversa por usuário
- Opção Chat no app nos ajustes do Chat do site do Atendimento, desligada por padrão e dependente do chat do site
- Chat do site passa a guardar a conta (cliente, teste grátis ou ainda não) e o telefone informados nas etapas
- Atendimento mostra a origem (site ou app), a conta, o telefone e o escritório, também no aviso por e-mail à equipe
- Assistente de IA recebe as respostas das etapas do chat e não pergunta de novo o que a pessoa já informou
- Botão Cancelar que só fecha modais, diálogos e gavetas passa a aparecer só em texto
- Menus, listas suspensas e popovers mais compactos, com cantos menores, sombra curta e opções em 13 px
- Atividades Concluída e Cancelada em selo cheio na lista; data, responsável e prioridade sem moldura
- Menu lateral com texto em peso médio, X de fechar maior e ícones de entidade sem fundo
- Publicação sem migration; depois de publicar, ligue Chat no app em Atendimento › Ajustes › Chat do site

## [1.8.4] — 25/11/2026

- Texto dos botões com fundo (primário, outline, secundário, filtro e destrutivo) passa a 11 px em negrito (700)
- Chips de ação passam a mostrar o texto em caixa alta
- Documentação da identidade visual e do PDF de cálculos atualizada para a fonte Satoshi em todo o produto

## [1.8.3] — 25/11/2026

- Satoshi passa a ser a fonte do app e do Portal do Cliente, no lugar da Roboto, como já era no Super Admin
- PDFs de relatórios, cálculos, documentos, comprovantes e boletos simulados saem na Satoshi, com º e ª na Roboto
- Exportações em DOCX e planilhas XLSX passam a indicar a Satoshi como fonte padrão
- E-mails usam a Satoshi onde estiver instalada e, nos demais casos, a fonte do sistema ou a Roboto
- Cadastros de contato e de processo na página agrupam os campos num cartão; modal e gaveta seguem sem cartão
- Altura das linhas de texto igual em todos os sistemas, mantendo o texto centralizado em etiquetas e abas
- Publicação: versionar os novos arquivos Satoshi-*.ttf do engine e reconstruir a imagem dele; o build falha sem as fontes

## [1.8.2] — 25/11/2026

### Notas da revisão

...

### Alterações realizadas

- ...

## [1.8.1] — 25/11/2026

### Notas da revisão

Revisão da responsividade do app, do Portal do Cliente e do Super Admin no celular e no tablet (360, 390, 768 e 1024 px), tela por tela: textos longos (e-mails, URLs, números CNJ, nomes de arquivo, hashes e JSON) passam a quebrar dentro dos cartões, modais e gavetas, linhas de campos e botões que estouravam a tela descem de linha e as opções do seletor segmentado dividem a largura no celular em vez de ficarem cortadas. O desktop não muda. Sem migrações e sem mudanças no backend; na publicação, refaça só a imagem do app.

### Alterações realizadas

- Seletor segmentado, listas de seleção, descrição do modal, confirmações e "Ver todos os resultados" da pesquisa sem estourar a tela no celular
- [App] Processos, andamentos e cálculos do RGPS: busca do histórico, selos dos andamentos, campos de honorários e multa e botões da Fábrica de Cálculos ajustados ao celular
- [App] ODSign, contatos, documentos e atividades: área de envio, pedidos de documento, nomes de arquivo, cabeçalho do CSV, popover do contato e resumo da recorrência sem estourar a tela
- [App] Fluxos de trabalho, Meu perfil, cobranças, sugestões de audiência, integrações, minuta com IA e busca automática ajustados ao celular
- [App] Convite, instalação e Portal do Cliente com e-mails, URLs e textos longos quebrando dentro dos cartões
- Super Admin: Atendimento, integrações, revisões, sistema, funcionalidades, configurações, cobrança e busca de processos ajustados ao celular, com gavetas que não passam da largura da tela

## [1.8.0] — 25/11/2026

### Notas da revisão

A análise com IA dos escritórios ganha a redação, a jurisprudência com fonte e as proteções: minuta de peça a partir do processo, revisão de peça com o trecho citado, pesquisa de jurisprudência só em sites oficiais (jus.br e planalto.gov.br) com o link de cada julgado, citações marcadas para conferência e a análise desligada em processo em segredo de justiça e para cliente que pediu para não usar IA. Tudo continua desligado até a liberação em Super Admin › Integrações › IA dos escritórios e Funcionalidades › Análise com IA, e pelo administrador do escritório. A pesquisa de jurisprudência usa a busca na web da Anthropic, que precisa estar liberada na organização (Console). A migration acrescenta `options` às análises e as marcações em contatos e processos, sem reescrever tabelas. A versão leva também as respostas com IA no chat do site, já no main.

### Alterações realizadas

- [App] Minuta com IA a partir do processo (tipo de peça, orientações, até 5 documentos e o modelo do escritório), com os marcadores [preencher], [inserir precedente] e [conferir dispositivo], salva como documento do processo
- [App] Revisão de peça com IA: pontos a corrigir, pedidos e fundamentos, datas, valores e partes conferidos com o processo, citações a conferir e linguagem, cada apontamento com o trecho citado
- [App] Pesquisa de jurisprudência com IA só em jus.br e planalto.gov.br, com o link de cada julgado e sem dados do cliente nas buscas
- [App] Súmulas, temas, recursos e processos citados na minuta e na revisão marcados para conferência, com a busca no site do tribunal
- [App] Segredo de justiça no cadastro do processo e "não usar IA" no cadastro do cliente, que desligam a análise no pedido e de novo no job
- Supervisor `ai` do Horizon com prazo de 900 s, para as minutas e revisões de peça
- Respostas com IA no chat do site pela chave dos ajustes do Atendimento
- Testes das fases 2 a 4 da análise com IA e documentação do módulo

## [1.7.5] — 25/11/2026

### Notas da revisão

…

### Alterações realizadas

- …

## [1.7.4] — 25/11/2026

### Notas da revisão

...

### Alterações realizadas

- ...

## [1.7.3] — 25/11/2026

### Notas da revisão

...

### Alterações realizadas

- ...

## [1.7.2] — 25/11/2026

### Notas da revisão

...

### Alterações realizadas

- ...

## [1.7.1] — 24/11/2026

### Notas da revisão

O Super Admin também usa a nova fonte. O Atendimento ganha o chat do site, que é atendido só pela equipe, sem o assistente de IA, e fica desligado até ser ligado nos ajustes, com dias e horário. Entra também a base da análise com IA dos escritórios, desligada por padrão.

Na publicação, há migração: a tabela das análises com IA, a opção no escritório e o RLS. O Horizon ganha a fila orvya-ai (HORIZON_AI_PROCESSES, padrão 2). Refaça as imagens do app e do engine.

### Alterações realizadas

- Chat do site no Atendimento, atendido só pela equipe e sem o assistente de IA, desligado até ser ligado nos ajustes, com dias, horário e fuso da equipe
- Ajustes do Atendimento com a seção do chat do site, a indicação de dentro ou fora do horário e o registro das mudanças na auditoria
- Conversas do chat do site com o e-mail informado pelo visitante no lugar do celular, a página de origem, a indicação de visitante presente, envio só de texto e limite de 1.000 caracteres
- Encerramento das conversas do site com um aviso curto, sem pedido de nota, e sem as mensagens automáticas e o pedido para parar, que valem só no WhatsApp
- Aviso por e-mail à equipe que identifica o chat do site, com o e-mail informado e a página, e orienta que a resposta aparece só no chat
- API do site externo com o estado e o horário do chat e as rotas do chat com a chave do site, verificação contra robôs e sem cache
- Base da análise com IA dos escritórios pela chave da Anthropic, para o resumo e o prazo sugerido das publicações, o resumo do processo, o andamento explicado ao cliente e a leitura de documentos, desligada por padrão
- Funcionalidade Análise com IA no catálogo e nos planos, liberada só com a integração ligada e com a ativação pelo administrador do escritório
- Integração IA dos escritórios em Super Admin › Integrações, com o estado, o teto diário e o gasto do dia
- Explicações de andamento revisadas e publicadas pelo escritório visíveis no Portal do Cliente, sem o texto original quando o andamento não foi compartilhado
- Super Admin com a nova fonte
- Migração com a tabela das análises com IA, a opção no escritório e o RLS
- Fila orvya-ai no Horizon, com supervisor próprio (HORIZON_AI_PROCESSES, padrão 2, prazo de 330 s)
- Testes do chat do site, dos ajustes do Atendimento, da análise com IA, dos e-mails, das integrações e das fontes, pesos e contratos visuais
- Documentação da identidade visual, do design system, do design-sync, dos cálculos, da arquitetura e das filas, e registro da versão no CHANGELOG

## [1.7.0] — 24/11/2026

### Notas da revisão

[App] A Roboto passa a ser a fonte única do app, do Portal, do Super Admin, dos e-mails e dos PDFs, documentos e planilhas gerados, no lugar da Akzidenz Grotesk, e os e-mails seguem o desenho atual do app, sem mudar os textos. O Super Admin acompanha o novo visual. O CSV de conversões do Google Ads passa a ter só as colunas do modelo do Google, e as conversões só com wbraid ou gbraid ficam na fila para a Data Manager API. O envio do e-mail e do celular com hash vem desligado por padrão; configurações já salvas mantêm o valor. Sem migrações; na publicação, refaça as imagens do app e do engine.

### Alterações realizadas

- [App] Roboto (Regular e SemiBold, com as itálicas) no lugar da Akzidenz Grotesk no app, no Portal do Cliente e no Super Admin, servida pelo próprio app, com o texto centralizado na altura de botões, badges e campos em qualquer sistema
- [App] Roboto embutida nos PDFs de relatórios, cálculos, documentos padrão, comprovantes e boletos simulados, com o sinal de menos nos valores negativos da planilha de cálculo, e indicada como fonte padrão dos DOCX e das planilhas exportados
- [App] Texto das abas com 15 px, no componente compartilhado
- [App] Roboto variável no app (WOFF2 com todos os pesos), com o 500 de verdade no número do processo, nas legendas, na navegação e nos títulos de atividade, inclusive nas atividades vinculadas
- [App] Todos os botões, filtros e alternâncias em 600; os links dentro de frases seguem o peso do texto
- [App] Lista de processos com o botão de copiar o número e o ícone do vínculo com o tribunal à direita do número, os dois com 14 px, no lugar da coluna do monitoramento
- [App] Ícones de fechar (X) e de busca (lupa) com peso 600
- [App] Checkbox da lista de processos com o mesmo recuo da borda das demais listas, como em Contatos
- [App] Logo centralizado acima dos campos nas telas de acesso (login, cadastro, recuperação de senha e convite), também no computador
- [App] Andamentos do processo num quadro com borda e cantos arredondados, como as listas, na aba Andamentos, na página de andamentos e nos Últimos andamentos da capa
- [App] Todas as listas com o mesmo quadro (borda externa e cantos de 8 px, também dentro de cartões e modais), o mesmo recuo das linhas, 16 px entre o checkbox e o conteúdo e os ícones no centro da altura da linha
- [App] Botão primário azul sem a borda externa
- [App] Listas de seleção abertas no menu compartilhado do app (o mesmo do Adicionar), com a opção atual marcada, no lugar da lista do navegador; no celular e no tablet, continua a lista do aparelho
- [App] Mural de notícias das telas de acesso sem as notas das versões e com 18 novidades dos módulos e funções do Orvya, com as datas em que cada recurso chegou ao app (migration `2026_11_25_120000_publish_module_news`)
- [App] Exportar CSV e Configurações do ODSign como os botões só de ícone do cabeçalho do app
- Roboto na pilha de fontes dos e-mails e e-mails no desenho do app: cartão, quadros e botão com 8 px de raio e o botão principal em 12 px, semibold e caixa alta, como os botões com fundo
- Super Admin com a nova fonte, os cinzas, o foco, os ícones e os controles do Astrea
- CSV de conversões do Google Ads só com as colunas do modelo de conversões de cliques do Google; conversões só com wbraid ou gbraid ficam na fila, com o motivo, para a Data Manager API
- Envio do e-mail e do celular com hash ao Google Ads desligado por padrão, valendo só quando o Super Admin ligar
- Gerador de ícones com as exceções registradas com os próprios eixos
- Testes das conversões do Google Ads pelo arquivo (cadastro vindo de anúncio, exclusões e janela de 90 dias) e dos tokens, pesos, fontes e contratos visuais
- Documentação da identidade visual, do design system, do design-sync, dos cálculos e das conversões de anúncios (IDs das ações, upload programado e troca pela Data Manager API), e registro da versão 1.6.11 no CHANGELOG

## [1.6.12] — 24/11/2026

### Notas da revisão

[App] A Akzidenz Grotesk substitui a Source Sans 3 como fonte do app, do Portal do Cliente, dos e-mails e dos PDFs, documentos e planilhas gerados. O foco do teclado vira uma linha fina com um anel azul claro, e os ícones ganham um traço mais leve.

[App] Nos processos, Ação passa a se chamar Classe, Objeto passa a Assunto e Última movimentação passa a Último andamento, inclusive no Portal, nos filtros e nas exportações. A lista mostra as colunas Processo, Classe / Assunto, Juízo e Últ. andamento.

[App] Campos, listas, menus, botões, foco e tamanhos de texto passam a seguir o desenho do Astrea, com os cinzas do Astrea e os azuis do Orvya: botões em caixa alta, campos com a borda azul no hover e no foco, abas maiores, listas com o cabeçalho em caixa alta num quadro com borda e menus sem seta. Os e-mails e os PDFs acompanham os novos cinzas. As telas de acesso (login, cadastro, recuperação de senha e convite) passam ao tema claro, com os mesmos componentes do app.

O Super Admin também usa a nova fonte. Não há migrações nem configurações novas. Na publicação, refaça as imagens do app e do engine. O build do backend e do engine passa a instalar a Arial e falha se ela não for instalada.

### Alterações realizadas

- [App] Akzidenz Grotesk no lugar da Source Sans 3 no app e no Portal do Cliente, servida pelo próprio app (só a Roman, a Light e a Bold, sem itálicas)
- [App] Akzidenz Grotesk embutida nos PDFs de relatórios, cálculos, documentos padrão, comprovantes e boletos simulados, com Bold nos destaques, e indicada como fonte padrão dos DOCX e das planilhas XLSX exportados
- Akzidenz Grotesk na pilha de fontes dos e-mails
- [App] Processos com Ação renomeada para Classe, Objeto para Assunto e Última movimentação para Último andamento na ficha, no formulário, no Portal, nos filtros e nas exportações
- [App] Lista de processos com as colunas Processo, Classe / Assunto, Juízo e Últ. andamento, e coluna Classe / Assunto nos resultados da busca de processos
- [App] Foco no desenho do Astrea, no lugar do contorno de 2 px: linha de 1 px na cor do foco e anel liso de 2 px em azul claro em botões, abas e controles; nos campos, a borda azul com o mesmo anel por fora
- [App] Ícones Material Symbols com peso 200 e GRAD 200, com fechar e buscar em peso 700; Cancelar atividade com o ícone de cancelar
- [App] Listas e dropdowns no mesmo desenho: painel com borda fina e sombra suave a 4 px do campo, opções de 32 px sem divisórias, texto à esquerda e seleção em cinza claro
- [App] Painéis de filtro sem rolagem: crescem até o espaço livre da janela e organizam os campos lado a lado nos processos, cobranças, atendimentos, agenda e documentos
- [App] Menus sem contorno de foco: opção em foco em cinza claro, Excluir só com o texto vermelho, linha fina entre grupos e título de grupo em caixa alta
- [App] Campos e listas com o raio igual nos quatro cantos e a lista a 4 px do campo
- [App] Barra de pesquisa do cabeçalho com o mesmo raio das barras de pesquisa das páginas
- [App] Seletor segmentado em pílula cinza clara, com a opção atual em cinza
- Super Admin com a nova fonte, o novo foco e os novos ícones
- Instalação da Arial nas imagens do backend e do engine, com o contrib do Debian e a licença do ttf-mscorefonts-installer aceita no build, que falha sem a fonte
- Testes das fontes nos PDFs, no DOCX, nos e-mails, nas planilhas e nos ícones, sem exigir setas, ○ e ✓, que a nova fonte não tem
- Documentação da identidade visual, dos cálculos, do design system e do design-sync, e registro da versão 1.6.11 no CHANGELOG
- [App] Paleta de cinzas do Astrea no app, no Portal, no Super Admin, nos e-mails e nos PDFs, com os azuis do Orvya: texto `#202124`, texto secundário `#6C757D`, bordas `#DEE2E6`, superfícies claras `#F1F3F4` e fundo de campo `#F8F9FA`
- [App] Botões com fundo em 12 px, negrito, caixa alta e 20 px de padding lateral; primário com o hover de 80% de opacidade, outline, secundário e filtro no cinza claro com o texto no cinza 600 do Astrea e destrutivo em vermelho sólido
- [App] Campos, botões, menus e superfícies com 8 px de raio; campos com 10 px de padding lateral, borda azul no hover e rótulo em Grafite
- [App] Menus, filtros e calendários sem seta, a 4 px do botão, com a sombra dos menus do Astrea; opções com 16 px de padding e hover cinza com o texto azul
- [App] Listas com cabeçalho de 12 px em caixa alta e Grafite, células com 16 px de respiro e, no computador, a tabela num quadro com borda e 8 px de raio
- [App] Abas de 16 px com 24 px de padding, a aba atual na cor do texto e a borda inferior de 4 px no azul
- [App] Títulos de página e de modal em 24 px e itens do menu lateral em Grafite
- [App] Texto no centro da altura de botões, badges e campos em qualquer sistema: as métricas verticais da Akzidenz Grotesk passam a ser as mesmas do Windows também no Mac e no Linux
- [App] Badges com 18 px de altura, com ou sem ícone e com o X de remover, e o texto centralizado
- [App] Sombra padrão compartilhada por menus, filtros, calendários, listas suspensas e seletores, mantida com o foco dentro do painel
- [App] Botões que abrem menus, popovers e dicas também em caixa alta, e o título focado ao trocar de página sem o anel do foco
- [App] Telas de login, cadastro, recuperação de senha, convite, instalação e saída no tema claro e com os componentes do app: fundo branco, logo no azul da marca e os mesmos campos, botões e menus das telas internas
- [App] Mural de notícias das telas de acesso em cinza claro, com cartões brancos na tipografia do app, e filtro e gaveta de leitura no tema claro
- [App] Itens do menu lateral do escritório e do Super Admin com 40 px de altura, abertos ou recuados
- [App] Botão Adicionar do cabeçalho com o mesmo raio de 8 px dos botões da página
- [App] Cards da área de trabalho e indicadores do Financeiro e das Cobranças sem o ícone de ajuda
- [App] Ícone do monitoramento com 16 px na lista e na ficha do processo, e número do processo em 500 na lista
- Testes dos tokens, dos pesos de fonte e dos contratos visuais ajustados ao desenho do Astrea, e documentação da identidade visual, do design system e do design-sync

## [1.6.12] — 24/11/2026

### Notas da revisão

[App] A Akzidenz Grotesk passa a ser a fonte única do app, do Portal, do Super Admin, dos e-mails, dos PDFs gerados pelo Orvya (relatórios, cálculos, documentos padrão, comprovantes e boletos simulados) e a fonte indicada nos DOCX e nas planilhas XLSX, no lugar da Source Sans 3. Na publicação, refazer as imagens do app e do engine.

### Alterações realizadas

- [App] Akzidenz Grotesk no app, no Portal e no Super Admin, servida pelo próprio app (só a Roman, a Light e a Bold, sem itálicas)
- [App] Akzidenz Grotesk nos PDFs de relatórios, cálculos, documentos padrão, comprovantes e boletos simulados, com Bold nos destaques
- Akzidenz Grotesk na pilha de fontes dos e-mails e como fonte padrão dos DOCX exportados e das planilhas XLSX
- Testes das fontes dos PDFs, do DOCX e dos e-mails e documentação da identidade visual e dos cálculos
- [App] Lista de processos com as colunas Processo, Classe / Assunto, Juízo e Últ. andamento; Ação passa a Classe, Objeto a Assunto e Última movimentação a Último andamento na ficha, no formulário, no Portal, nos filtros e nas exportações
- [App] Foco com linha de 1 px e brilho em degradê na cor do foco, que vai apagando, em botões, campos, painéis e menus
- [App] Ícones Material Symbols Rounded com peso 200 e GRAD 200 (close e search em peso 700); Cancelar atividade com o ícone de cancelar

## [1.6.11] — 24/11/2026

### Notas da revisão

[App] A fonte do Orvya passa a ser a Source Sans 3, no app, no Portal do Cliente, nos e-mails, nas planilhas e nos PDFs e documentos gerados, inclusive nos documentos padrão do escritório. Os textos passam do Marinho ao cinza, o foco do teclado vira um contorno azul e os menus e listas suspensas ganham uma sombra leve.

[App] As listas de seleção abrem a lista do próprio navegador, e o cadastro de um item novo fica no botão "+" ao lado do campo. O menu lateral fica mais espaçado, com o contador logo depois do nome, a aba atual ganha uma borda azul mais grossa e a tela Cálculos abre com Utilidades, sem os textos de apoio.

No Super Admin, o menu segue o novo desenho do menu do escritório, e as chamadas à Fábrica de Cálculos, inclusive o teste da chave, passam a se identificar como Orvya. Não há migrações nem configurações novas; os PDFs mudam com o rebuild da imagem do engine feito nesta troca de versão.

### Alterações realizadas

- [App] Source Sans 3 como fonte única do app, do Portal do Cliente e do Super Admin, servida pelo próprio app nos arquivos variáveis da Adobe, com a licença ao lado
- Source Sans 3 nos e-mails, nas planilhas XLSX e nos PDFs e DOCX de relatórios, cálculos, documentos padrão, comprovantes e boletos simulados, sem os arquivos da SF Pro Text no engine
- [App] Texto em cinza #555555 e texto secundário em #8E8E8E, com o Marinho nos fundos escuros e nas dicas
- [App] Foco em contorno azul de 2 px, também na borda dos campos, no app, no Super Admin e nas telas públicas
- [App] Sombra suave nos menus, listas suspensas, autocompletes e popovers
- [App] Listas de seleção com a lista nativa do navegador e a fonte do app nas opções, com o cadastro de item novo no botão "+" ao lado do campo
- [App] Menu lateral com itens de 38 px, ícone de 18 px, página atual com o fundo do hover e contador vermelho logo depois do nome
- Menu escuro do Super Admin no mesmo desenho do menu do escritório
- [App] Aba atual com texto e borda inferior de 3 px em azul claro (Céu no tema escuro)
- [App] Seletor segmentado compacto de 24 px com texto de 12 px, mantendo 36 px nas telas de toque
- [App] Tela Cálculos com Utilidades antes de RGPS Benefícios e RGPS Atrasados, sem subtítulos e sem o aviso do rodapé, e calculadora de Utilidades na largura da Fábrica
- User-Agent do Orvya em todas as chamadas à Fábrica de Cálculos, inclusive no teste da chave, que antes esperava até o tempo esgotar
- Testes da fonte nos PDFs e no DOCX, dos e-mails, das abas, do menu lateral, do seletor nativo e da Fábrica de Cálculos, e registro da versão 1.6.10 no CHANGELOG

## [1.6.10] — 24/11/2026

### Notas da revisão

[App] Novos cálculos previdenciários pela Fábrica de Cálculos, quando liberados para o escritório: a tela Cálculos passa a abrir com as calculadoras RGPS Benefícios, Atrasados e Utilidades e com Meus cálculos. As abas ficam em texto regular e sem contador, e o monitoramento do processo usa ícones de Wi-Fi.

No Super Admin, chegam a integração com a Fábrica de Cálculos e o envio de conversões ao Google Ads pela Data Manager API, com teste e reenvio das falhas. O cadastro registra o aceite dos avisos pelo WhatsApp, os e-mails perdem o ícone do destaque e a carga inicial e o IPC-FIPE manual dos índices foram corrigidos.

Na publicação, rodar as três migrações (inclui a tabela RgpsCalculation com RLS). A chave FABRICA_CALCULOS_API_KEY é opcional, e a funcionalidade rgpsCalculations nasce desligada.

### Alterações realizadas

- [App] Cálculos previdenciários pela Fábrica de Cálculos, liberados pela funcionalidade de cálculos RGPS, com a tela Cálculos abrindo nas calculadoras Atualização judicial, RGPS Benefícios, RGPS Atrasados, RGPS Utilidades e Meus cálculos
- [App] RGPS Benefícios com tempo de contribuição, análise das regras da EC 103/2019, reafirmação da DER e RMI por marco temporal, com importação do CNIS e de arquivos da Fábrica
- [App] RGPS Atrasados com liquidação de devidos menos pagos, correção, juros, SELIC, prescrição, honorários, multa, acordo, alçada e valor da causa
- [App] Cálculos previdenciários salvos com processo e pessoa, demonstrativos em PDF para baixar ou salvar em Documentos e link para reabrir na Fábrica
- [App] RGPS Utilidades com enquadramento de tempo especial, soma de tempo, conversor especial, prescrição, intervalo, Simulador TC, Simulador RMA, segmentador de PDF e extrator de padrões
- [App] Meus cálculos com os cálculos de atualização judicial e os previdenciários juntos, com busca e filtro por calculadora
- [App] Abas em texto regular, com hover na cor do texto, aba atual em azul e linha fina na barra, sem contador em Notificações e Publicações
- [App] Ícones de Wi-Fi no monitoramento do processo para ativo, com problema e desligado
- Integração Fábrica de Cálculos no Super Admin com chave de API cifrada, liga e desliga, teste sem gastar cota e uso das últimas 24 horas
- Envio de conversões ao Google Ads pela Data Manager API como alternativa ao arquivo, com conta de serviço ou OAuth e ações de conversão por evento
- Envio automático a cada 10 minutos, com espera de 6 horas do clique, novas tentativas com espera crescente e consulta do processamento no Google
- E-mail e celular com hash nas conversões otimizadas para leads, respeitando a oposição à medição e as contas fora do envio
- Painel de conversões com fila filtrada por falhas e pendências, resumo por plataforma, teste de validação sem gravar e reenvio das falhas
- Arquivo de importação com Order ID, amostra para conferir o formato, repetição por 7 dias e janela contada a partir do clique
- Nomes padrão dos eventos de início do teste e de importação de processos atualizados
- Comando de terminal para consultar e operar a saída de conversões de anúncios
- Registro no cadastro do aceite dos avisos da conta pelo WhatsApp, com envio das boas-vindas e sem desfazer um pedido de parar
- Modelos recomendados do WhatsApp com textos mais acolhedores, links atuais e botão de parar no retomar atendimento
- Correção da carga inicial vazia dos índices, que passa a falhar e aguardar 10 minutos em vez de repetir a cada minuto
- Correção do IPC-FIPE manual, que exige a série carregada, e da cobertura da meta SELIC, que não recua mais
- Remoção dos ícones do destaque dos e-mails, mantendo só o cadeado do aviso de segurança
- Migrações da tabela de cálculos previdenciários com RLS, dos campos da Data Manager API nas conversões e da origem do aceite no cadastro
- Armazenamento ilimitado nos planos do site externo
- Documentação dos cálculos previdenciários, das conversões de anúncios, da revisão da integração de índices e do relatório da campanha do Google Ads
- Testes dos cálculos previdenciários, das conversões do Google Ads, do cadastro, do atendimento e das abas, e registro da versão 1.6.9 no CHANGELOG

## [1.6.9] — 23/11/2026

### Notas da revisão

[App] As abas ficam sem contorno e sem fundo, também ao passar o mouse e na aba atual, com uma linha fina na parte de baixo da barra e a aba atual marcada por um traço azul mais claro. Os pesos de fonte foram revisados: nomes em listas, links, valores, rótulos de grupo e opções em cartão ficam em texto regular, e os títulos de atividade e a página atual no menu do Portal do Cliente aparecem em peso médio.

No Super Admin, os nomes das listas também passam ao peso regular. Nos e-mails, o negrito do corpo fica um pouco mais leve. A documentação da identidade visual traz os pesos de cada função, e um teste passa a barrar pesos que não seriam aplicados nos botões. Não há migrações nem configurações novas.

### Alterações realizadas

- [App] Abas sem contorno e sem fundo, também no hover e na aba atual, com linha de 2 px na base da barra e a aba atual marcada por borda inferior em azul mais claro (Céu no tema escuro)
- [App] Títulos de atividade em peso médio nas subatividades, nas próximas atividades do processo e no painel de comentários
- [App] Página atual do menu do Portal do Cliente em peso médio
- [App] Nomes, valores e dados de cobrança em peso regular no plano, no checkout, no cupom aplicado e no resumo da troca de plano
- [App] Rótulos dos dias nas notificações, nomes das opções em cartão, índices de correção e dias do minicalendário em peso regular
- [App] Nomes dos signatários e dos documentos da assinatura eletrônica em peso regular
- [App] Links e ações em texto das telas de acesso e texto da oferta no cadastro em peso regular
- Nomes nas listas do Super Admin (contas, funcionalidades, integrações, WhatsApp, planos, cupons, revisões, equipe e API de buscas) e no menu do usuário em peso regular
- Autor das mensagens do Atendimento em peso médio, com rótulos de categoria, de contatos e de configurações em peso regular
- Negrito do corpo dos e-mails em 600 no lugar do 700 do navegador
- Documentação da identidade visual com os pesos de fonte por função e o novo desenho das abas
- Teste de pesos que recusa peso médio ou semibold sem o `!` na tag de um botão
- Testes e2e atualizados para o novo visual das abas e o peso dos títulos de atividade
- Registro da versão 1.6.8 no CHANGELOG

## [1.6.8] — 23/11/2026

### Notas da revisão

[App] O juízo dos processos passa a ter um formato único, como "3º Juizado Especial Cível de Cascavel/PR", nas buscas, no cadastro, na importação e no monitoramento. Nos órgãos com várias competências, fica a da classe processual. Juízo Único, Vara Única e Vara Judicial mantêm o próprio nome. Os processos já cadastrados são ajustados.

Uma migration reescreve o juízo dos processos existentes e guarda os valores antigos no esquema arquivo_juizo, que o down restaura. O DataJud só completa processos sem juízo e é adiado quando a fonte está indisponível. A falta da lista diária do CNJ só gera alerta após as 18h do dia seguinte. O deploy para a fila e o agendador antes de recriar os contêineres. Reconstrua as imagens do web e do engine para levar a SF Pro Text.

### Alterações realizadas

- [App] Juízo dos processos em formato único, como "3º Juizado Especial Cível de Cascavel/PR", nas buscas, no cadastro, na edição, na importação e no monitoramento
- [App] Competência dos órgãos com várias competências escolhida pela classe processual, mantendo o próprio nome em Juízo Único, Vara Única e Vara Judicial
- [App] Cidade e UF do juízo pelo nome, pelo número CNJ ou pela sigla do tribunal, com ordinais corrigidos e abreviações e siglas da importação antiga expandidas
- [App] Resultados já guardados na tela de buscas exibidos com o juízo no novo formato
- [App] Processo sem juízo preenchido pela coleta do monitoramento já no novo formato, num campo só
- Migration que normaliza o juízo dos processos existentes e guarda os valores anteriores no esquema arquivo_juizo, restaurados pelo down
- Enriquecimento pelo DataJud apenas para processos sem juízo, adiado quando a fonte está indisponível
- Espera pela lista diária do CNJ até as 18h do dia seguinte antes de alertar falha, sem reservar o dia nem rebaixar o sinal da fonte
- Parada da fila e do agendador no deploy antes de recriar os contêineres, evitando falhas de DNS e deadlock durante as migrations e o rls.sql
- Arquivos WOFF2 da SF Pro Text no app e no engine, no lugar dos TTF da Roboto e da dependência do fontsource, com rebuild das imagens do web e do engine
- Atualização da documentação da identidade visual, dos processos e dos cálculos
- Testes da normalização do juízo no shared e no backend, com os mesmos casos nos dois
- Registro da versão 1.6.7 no CHANGELOG

## [1.6.7] — 23/11/2026

### Notas da revisão

[App] Ajustes visuais para facilitar a leitura. No tema claro, as abas em repouso passam a ter fundo branco, e o passar do mouse e a aba atual mantêm os tons de Marinho. Os títulos das atividades ficam em destaque nas listas da área de trabalho, da lixeira e do processo. Na agenda, o relógio das pílulas e dos blocos passa a ter 14 px. A SF Pro Text passa a ser a fonte de todo o app, do portal e do Super Admin, e também dos e-mails, dos PDFs gerados, dos DOCX exportados e das planilhas, no lugar da Roboto.

A versão também registra a 1.6.6 no histórico de versões. Não há migrações nem configurações novas. Na publicação, as imagens do web e do engine precisam ser reconstruídas para levar a nova fonte.

### Alterações realizadas

- [App] Abas em repouso com fundo branco no tema claro, mantendo os tons de Marinho ao passar o mouse e na aba atual
- [App] Títulos das atividades com peso 500 nas listas da área de trabalho, da lixeira e do processo
- [App] Relógio de 14 px nas pílulas e nos blocos da agenda
- [App] SF Pro Text no app, no portal, no Super Admin, nos e-mails, nos PDFs, nos DOCX e nas planilhas, servida pelo próprio app em WOFF2 (Regular, Medium e SemiBold, com as itálicas), sem a dependência da Roboto
- Registro da versão 1.6.6 no CHANGELOG

## [1.6.6] — 23/11/2026

### Notas da revisão

[App] O armazenamento passa a ser ilimitado em todos os planos, e nenhum envio é recusado por falta de espaço. A agenda mostra o horário e o título nos blocos, e os modais seguem um padrão único.

No Super Admin, a tela Alterar versão ganha a opção "Trazer do GitHub". O Atendimento pelo WhatsApp deixa de enviar a confirmação automática: sem a IA, a conversa vai para "Aguardando a equipe".

Na publicação, a migração unlimited_storage remove a cota dos planos, os limites de espaço e o adicional de armazenamento. Os jobs longos passam para a fila orvya-long, configurada por HORIZON_LONG_PROCESSES (padrão 2). O site externo precisa passar a mostrar o armazenamento como ilimitado.

### Alterações realizadas

- [App] Armazenamento ilimitado em todos os planos e escritórios, no teste grátis e fora dele, sem recusa de envio de documentos, modelos, anexos ou PDF do cálculo por falta de espaço
- [App] Cartões de plano com "Armazenamento ilimitado" no lugar dos GB
- Remoção da cota de armazenamento dos planos, do limite personalizado de espaço dos escritórios e do adicional "Armazenamento adicional (GB)", com migração unlimited_storage e o espaço usado ainda contado por escritório
- Retirada do campo Armazenamento (GB) do formulário de plano e da exceção de espaço nos limites do escritório no Super Admin, com o assistente do Atendimento informando o armazenamento como ilimitado
- Remoção de storageBytes da API de planos (/plans e /public/site), exigindo que o site externo mostre o armazenamento ilimitado
- Opção "Trazer do GitHub" em Super Admin › Alterar versão, que integra por merge os commits novos da branch sem enviar nada, recusa alterações sem commit, resolve conflitos pela IA ou desfaz a operação e avisa quando há commits no GitHub fora da versão
- Fim da confirmação automática "Recebemos a sua mensagem" no Atendimento pelo WhatsApp, com a conversa indo para "Aguardando a equipe" sem o assistente de IA, com o motivo e o aviso na hora
- Manutenção da conversa com a IA em falhas passageiras, com aviso imediato à equipe, e prévia dos ajustes do atendimento mostrando a resposta ao pedido de falar com a equipe
- Fila própria orvya-long no Horizon para as rotinas da API de buscas e os processamentos em lote, com supervisor long (HORIZON_LONG_PROCESSES, padrão 2) e prazo de 3.400 s, liberando e-mails, webhooks e crons de minuto
- Envio de HORIZON_PROCESSES ao contêiner do Horizon, que mantinha a fila principal sempre com 4 workers
- [App] Horário e título em destaque nas pílulas e blocos da agenda, com o relógio no lugar do ícone do tipo
- [App] Títulos das atividades com peso 500 nas listas da área de trabalho, da agenda, do processo e da lixeira, e relógio de 14 px nas pílulas e blocos da agenda mensal e semanal
- [App] Confirmações simples num componente único, com o visual dos modais e estado de carregamento, inclusive na desistência da contratação
- [App] Rodapé padrão em 47 modais, botão Cancelar com contorno e larguras dos modais numa escala única de 480 a 1080 px
- [App] Navegação de período única na agenda e no financeiro
- [App] Abas em repouso com fundo branco no tema claro, mantendo as cores do hover e da aba atual
- [App] Menu secundário em faixa horizontal no tablet até 1024 px
- [App] Aviso da plataforma com até duas linhas no celular e minicalendário da área de trabalho depois da lista de atividades
- [App] Correção do teclado que reabria a lista do seletor durante o cadastro de um título pelo Enter
- Correção do fundo da gaveta que bloqueava os cliques depois de fechar uma confirmação aberta sobre ela
- Remoção da cor fixa de um comentário do tema escuro para atender ao lint de cores
- Atualização dos testes do autocomplete, da recuperação de senha por e-mail, das integrações sem o SMS+, do armazenamento ilimitado, do Atendimento, do pull do GitHub e da fila longa
- Atualização do CHANGELOG, da identidade visual e da documentação de planos, documentos, Atendimento, Super Admin, operação e site externo

## [1.6.5] — 22/11/2026

### Notas da revisão

[App] O SMS sai do Orvya: o acesso fica com senha e Google, a recuperação de senha usa o código e o link do e-mail, e o celular continua obrigatório no cadastro, sem confirmação, podendo ser alterado em Meu perfil sem código. A interface adota o novo azul da marca, revisa o tema escuro, usa menu em tela cheia e áreas de toque maiores no celular e mostra o progresso real no carregamento das páginas.

A integração SMS+ e seu webhook saem do Super Admin, e a migração remove_sms_verification apaga os tokens salvos. O expurgo, a retenção, o despacho de crons e o bloqueio do banco com cadastro ilegível ficam mais seguros, e entra a rota /livez.

### Alterações realizadas

- [App] Remoção do SMS do acesso, com login apenas por senha ou Google, sem código por SMS e sem a confirmação obrigatória do celular
- [App] Recuperação de senha apenas pelo código e pelo link enviados por e-mail
- [App] Celular obrigatório no cadastro, sem confirmação, com o código de cadastro sempre por e-mail, criação direta do escritório no cadastro pelo Google e celular salvo em Meu perfil sem código
- [App] Aceite dos avisos pelo WhatsApp sem exigir o celular confirmado
- Remoção da integração SMS+ e do webhook do Super Admin, com migração que apaga os tokens salvos
- Adoção do Azul Profundo como cor primária da marca em tokens, logotipos, favicons e imagens de e-mail, com a cor da barra do navegador acompanhando o tema ativo
- Botões primários no mesmo azul do botão Adicionar e avatares com iniciais brancas
- Navegação em tela cheia no celular para app, portal, Super Admin e páginas públicas, sob o cabeçalho fixo
- Barra de carregamento no topo na navegação entre páginas, com progresso real em vez de animação fixa
- Revisão do design system no tema escuro e em telas de toque, com áreas de toque maiores e correção de seletores, abas, avisos e painéis que ultrapassavam a tela no celular
- Novos componentes de seletor com busca no próprio campo, gaveta, painel flutuante e campo de data, aplicados às telas do app e do Super Admin
- Unificação das ações de linha, do contador do menu lateral e da ajuda ⓘ, que passa a abrir também pelo toque
- [App] Reorganização das ações e informações das atividades, com ações de linha visíveis em telas de toque e anexos, comentários e lembretes nos novos componentes
- [App] Botão de lida/não lida no painel de notificações, igual ao da lista, com margem também no celular
- Rolagem do menu lateral inteiro, incluindo o aviso e o rodapé
- Pesquisa do cabeçalho e busca no celular com o mesmo modal no escritório e no painel, que fecha ao abrir um resultado
- Tema escuro do Orvya nas telas públicas e nas notícias do login, com mensagem de erro e nova tentativa quando o login com Google não carrega
- [App] Proteção da sessão entre abas, exigência da senha atual em contas migradas e invalidação de redefinições de senha e convites ao trocar e-mail ou celular
- [App] Proteção do último coordenador ativo e criação de um único vínculo em convites simultâneos
- [App] Preservação do tipo de serviço e das observações não enviados no formulário de faturamento
- Melhorias no Atendimento do Super Admin, com celular aceitando DDI, erros exibidos junto ao campo, nova tentativa nas listas e identificação de celulares não confirmados
- Conexão do Codex em Integrações disponível mesmo com as revisões desativadas
- Reforço da segurança do expurgo de escritórios e do arquivo descontinuado e validação dos prazos de retenção e das listas de IPs
- Agendamento de tarefas e reprocessamento de falhas sem perda nem duplicação de tarefas, bloqueio do banco quando o cadastro está ilegível, nova rota /livez e revalidação do token na conclusão da instalação
- Atualização dos testes e da documentação de acesso, operação, design system e da revisão de acesso de 22/11/2026

## [1.4.1] — 22/11/2026

### Notas da revisão

O site público, a central de ajuda, o blog e os textos legais saem do app e passam a rodar em hospedagem própria. Eles usam só a API pública do site, protegida por chave. As rotas abertas antigas deixam de responder e o app não é mais indexável.

Entra a integração com a OpenAI em Integrações, desligada até ser ligada, pela assinatura do ChatGPT ou por chave de API. Com ela, o Atendimento pode responder pela OpenAI e cada revisão escolhe a IA, o modelo e a força. Enviar modelo libera os modelos de Marketing para qualquer conversa, sem conferir o aceite. O menu lateral ganha ícones novos.

Na publicação, definir SITE_API_KEY e VITE_SITE_ORIGIN, remover VITE_APP_ORIGIN, VITE_ADMIN_ORIGIN e SITE_PLANS_URL e deixar no proxy do servidor só os hosts do app.

### Alterações realizadas

- Remoção do site público, da central de ajuda, das ferramentas, do blog e dos textos legais do app, que passam a rodar em hospedagem própria
- Nova API pública do site com marca, endereços, catálogo de planos e situação da busca pela OAB, além da medição de visitas e da busca pela OAB protegidas pela chave do site
- Remoção das rotas abertas antigas de medição de visitas e de busca pela OAB, que passam a responder como página não encontrada
- Links do app para a central de ajuda, os Termos, a Política de Privacidade e os planos no site definidos pela configuração
- Endereço raiz levando ao app e endereços fora das áreas do app encaminhados para o mesmo caminho no site
- Endereços do site definidos na configuração passam a ser usados no rodapé dos e-mails, nos modelos recomendados do WhatsApp e nos dados iniciais do sistema
- Bloqueio da indexação do app por buscadores, com robots.txt fechado e cabeçalho noindex em todas as páginas
- Servidor web e modelos do proxy do servidor restritos aos hosts do app
- Configuração da imagem web reduzida a VITE_SITE_ORIGIN, sem VITE_APP_ORIGIN, VITE_ADMIN_ORIGIN e SITE_PLANS_URL
- Nova integração com a OpenAI em Integrações no Super Admin, desligada por padrão, com conexão pela assinatura do ChatGPT por código de dispositivo ou por chave de API cifrada, mascarada e testada sem consumo de tokens
- Escolha do provedor (Anthropic ou OpenAI) e do modelo no assistente do Atendimento, sempre pela chave de API, com o custo calculado pela tabela de preços da OpenAI
- Escolha da IA, do modelo e da força do raciocínio em cada revisão, entre ChatGPT, Codex CLI, Anthropic e Claude Code, com aviso do que falta quando a IA está indisponível
- Codex CLI 0.171.0 no executor de revisões, limitado às ferramentas da revisão, sem terminal, aprovações nem busca na web
- Liberação dos modelos de Marketing em Enviar modelo para qualquer conversa, sem conferir o aceite de novidades, mantendo a exigência do aceite nas jornadas automáticas de marketing
- Novos ícones de Atendimentos e de Aquisição no menu lateral, com o item ativo e o aviso do plano em ícones regulares e sem ícone repetido entre funções diferentes dos menus
- Atualizações na interface, nas atividades, nas notícias públicas e na gestão do escritório
- Documentação atualizada sobre o site externo, a API pública com chave e os links do app, com a proposta de texto da Política de Privacidade para a OpenAI aguardando decisão

## Em desenvolvimento

- O mural de notícias do login exibe as notas da revisão e as alterações realizadas que afetam o aplicativo do escritório ou o portal do cliente, inclusive nas versões anteriores.
- As telas de acesso do Orvya integram os formulários ao fundo marinho e usam o desenho do SEEU no mural de notícias, com filtro por categoria, leitura completa e histórico. No celular, o mural fica abaixo do formulário.
- O Super Admin gerencia as notícias em **Configurações › Comunicação**. A migração `2026_11_22_150000_create_platform_news` cria a tabela editorial e inclui duas publicações iniciais sobre a agenda e a recuperação de acesso.
- As bordas neutras e divisórias do tema claro usam o mesmo cinza `#D2D1D1`.
- Os campos de autocomplete exibem a opção **Limpar seleção** na lista, com apenas a seta ao lado do valor no campo.
- Badges, etiquetas e contadores seguem o modelo das notícias do login, com contorno fino, cantos de 4 px e texto em caixa alta.
- Os botões primários de todas as páginas usam o mesmo azul do botão **Adicionar** do cabeçalho, também ao passar o mouse e ao clicar, nos temas claro e escuro.
- Os avatares com as iniciais usam o mesmo azul do botão primário, com as iniciais brancas.
- O SMS sai do app: o login fica com senha e Google, sem o código por SMS; o app deixa de exigir a confirmação do celular; a recuperação de senha usa só o código e o link do e-mail; e a integração SMS+ sai do Super Admin, com o webhook. A migração `2026_11_22_160000_remove_sms_verification` apaga os tokens do SMS+.
- O cadastro continua exigindo o celular, sem confirmação, e o código de confirmação vai sempre por e-mail. Pelo Google, o escritório é criado direto na etapa de dados. Em Meu perfil, o celular é salvo sem código.
- Os avisos pelo WhatsApp do Orvya passam a valer para o celular da conta, confirmado ou não: o aceite no app e os envios automáticos não exigem mais a confirmação.
- No Atendimento, os celulares não confirmados também identificam a pessoa na conversa e aparecem na agenda da Nova conversa.
- Revisão do design system no tema escuro: divisórias na cor das bordas, como no claro, devolvendo o contorno aos menus, aos painéis flutuantes e às linhas das listas; filtros, pesquisas e campos com a mesma borda; aba atual em destaque; aviso de sucesso, barras de progresso e gráfico de cobranças nos tons de status do tema; botão ativo do editor de texto legível; painel de notificações e cartões da busca pela OAB na superfície dos painéis; coluna fixa do fluxo de caixa, etapas do workflow, grade da agenda mensal e separadores na superfície e na borda do tema; faixas dos destinatários do ODSign distintas; bloco de registro do Super Admin com contorno; e a barra do navegador no celular no azul do botão primário.
- Componentes unificados no design system: a regra das ações que surgem no hover da linha (tabela, anexos, andamentos e publicações), o contador do menu lateral (escritório e Super Admin) e as cores de status da barra de progresso, iguais às dos badges e dos indicadores. O avatar usa o token do botão primário e o cartão do plano no menu recuado tem a altura dos itens (36 px).
- No celular e nas telas de toque, o botão de fechar dos modais e gavetas ganha área de toque de 40 px e o "x" das etiquetas, de 26 px, sem mudar o desenho. As ações das linhas ficam com 38 px e afastadas, o seletor segmentado sobe para 36 px e os links das métricas da área de trabalho, para 32 px.
- A ajuda ⓘ passa a abrir também pelo toque, num botão único do design system usado nos indicadores, na área de trabalho, nos formulários de cobrança e de tarefa, nos destinatários do ODSign e no filtro de cliente dos painéis.
- No celular, o seletor abre a lista sem subir o teclado virtual (a pesquisa recebe o foco ao tocar no campo); abas e menu secundário mantêm o item atual à vista; opções de autocomplete e itens de menu quebram linha em vez de serem cortados; os avisos sobem para não cobrir o botão principal dos modais; a confirmação rola quando não cabe na tela; os painéis de filtro da agenda e dos processos não passam mais da borda da tela; e a pesquisa do cabeçalho fica presa ao topo.
- Ajustes de telas no celular e no tablet: coluna presa do fluxo de caixa mais estreita, dados do cliente da Efí em uma coluna, e-mail longo do destinatário do ODSign quebrando linha, campos de assinatura nas páginas do envelope em quatro colunas no tablet, grade do modal de atribuição de publicações sem campos espremidos e área de toque maior nos ícones de copiar o número CNJ e abrir no tribunal.
- Mais componentes unificados: o menu ⋮ das linhas usa o `RowMenu` em atendimentos, andamentos, faturas, membros, planos e modelos de documentos; os botões só de ícone do design system (limpar seleção, lixeira das linhas repetíveis, setas do seletor de mês) usam o `IconButton`, e o fechar do guia, o mesmo fechar dos modais; o painel de filtros e o filtro de seleção múltipla compartilham o grupo de caixas; o `Panel` usa a superfície dos cartões; a gaveta de campanhas usa os mesmos tons dos modelos do WhatsApp; e "Em execução" fica em azul também na API de buscas.
- Confirmação única no design system (`ConfirmDialog`), a mesma do `useConfirm`, agora com o raio, o título e o rodapé dos modais (Cancelar à esquerda da ação, dividindo a linha no celular) e com estado de carregamento; a desistência da contratação passa a usá-la. As confirmações com campos continuam no `FormModal`.
- Uma só navegação de período (`PeriodNav`) na agenda e no financeiro.
- Rodapé padrão dos modais (`ModalActions`), o mesmo do `FormModal`, em 47 modais que montavam "Cancelar + ação" à mão, e "Cancelar" com contorno também nas gavetas do Super Admin, nas revisões, na conexão da OpenAI e no painel de filtros.
- Larguras dos modais numa escala única (`size`: 480, 560, 680, 760, 920 e 1080 px, com os tokens `--size-modal-w-*`), no lugar de 22 larguras fixas.
- No tablet, o menu secundário (Financeiro › Configurações, Usuários e acessos, Tabelas, Relatórios) fica em faixa horizontal até 1024 px, sem apertar o conteúdo.
- No celular, o aviso da plataforma no topo mostra até duas linhas; e o minicalendário da área de trabalho fica depois da lista de atividades.
- A gaveta volta a receber os cliques depois de uma confirmação aberta sobre ela: o fundo transparente, remontado ao voltar, ficava por cima do painel.
- Enquanto um título é cadastrado pelo Enter no seletor, o teclado não reabre a lista.
- Testes atualizados ao autocomplete com a pesquisa sobre o gatilho, ao cadastro pelo seletor, à recuperação de senha só por e-mail e às integrações sem o SMS+, e comentário do tema escuro sem cor fixa (lint de cores).
- Fila própria para os jobs longos (`orvya-long`, supervisor `long` do Horizon, `HORIZON_LONG_PROCESSES`, padrão 2): as rotinas da API de buscas que esperam o engine por até 30 min, a exportação de escritório, a cópia do armazenamento, a importação de monitoramentos, as ações em lote dos processos, o reajuste de planos e a conciliação do Asaas saem da fila principal, onde quatro deles ao mesmo tempo seguravam e-mails, webhooks e os crons de minuto. O prazo desses jobs passa a 3.400 s, acima da espera do engine, para a falha da chamada ser registrada pelo próprio job.
- `HORIZON_PROCESSES` chega ao contêiner do Horizon: o número de workers da fila principal ficava sempre em 4, mesmo definido no `.env`.
- No Atendimento pelo WhatsApp, a resposta automática "Recebemos a sua mensagem. A equipe do Orvya responde por aqui em…", com o botão **Falar com a equipe**, deixa de ser enviada. As demais mensagens automáticas não mudam, e a prévia em **Ajustes do atendimento** passa a mostrar a resposta ao pedido de falar com a equipe.
- Sem o assistente de IA (desligado, não pronto ou pausado pelo teto do dia), a mensagem passa a conversa para **Aguardando a equipe**, com o motivo na conversa e o aviso por e-mail na hora; ela fica na fila até alguém assumir, mesmo depois de aberta. Na falha passageira da IA, a conversa continua com ela, e a equipe é avisada na hora.
- O armazenamento passa a ser ilimitado em todos os planos e escritórios, no teste grátis e fora dele: nenhum envio de arquivo (documentos, modelos, anexos e o PDF do cálculo) é recusado por falta de espaço. A migração `2026_11_23_100000_unlimited_storage` remove a cota do plano (`Plan.storageBytes`), o limite personalizado de armazenamento dos escritórios e o adicional "Armazenamento adicional (GB)".
- O campo **Armazenamento (GB)** sai do formulário de plano, a exceção de espaço sai dos limites do escritório no Super Admin e os cartões de plano mostram "Armazenamento ilimitado". A lista de escritórios continua mostrando o espaço usado por cada um, e o assistente do Atendimento informa o armazenamento como ilimitado.
- A API de planos (`/plans` e `/public/site`) deixa de devolver `storageBytes`: o site externo, fora deste repositório, precisa mostrar o armazenamento ilimitado no lugar dos GB.
- Em Super Admin › Painel › **Alterar versão**, o Código-fonte ganha **Trazer do GitHub** (tarefa `git.pull` do executor de revisões): integra na instalação os commits novos da branch no GitHub, por merge, sem enviar nada, e com conflitos resolvidos pela IA ou a operação desfeita. É recusado com alterações sem commit, e a gaveta avisa quando o GitHub tem commits que ficariam fora da versão.
- [App] Cálculos previdenciários pela **Fábrica de Cálculos** do TRF3, escondidos atrás da funcionalidade `rgpsCalculations` (Super Admin › Funcionalidades, desligada): `/app/calculos` vira a tela inicial com as calculadoras em cards (**Atualização judicial**, **RGPS Benefícios**, **RGPS Atrasados**, **RGPS Utilidades** e **Meus cálculos**). Sem a funcionalidade, a tela continua sendo a lista de cálculos de atualização, e os links com filtros abrem a lista como antes.
- [App] **RGPS Benefícios**: tempo de contribuição, análise de benefícios pelas regras da EC 103/2019 (cumpridos, não cumpridos e reafirmação da DER) e RMI por marco temporal, com importação do CNIS e de arquivos `.calc` da Fábrica. **RGPS Atrasados**: liquidação de benefícios devidos menos pagos, com correção, juros, SELIC, prescrição, honorários, multa, acordo e alçada, e o valor da causa. Os cálculos ficam salvos no Orvya com processo e pessoa; o cálculo roda na fila (job `rgps.calculate`, até 6 tentativas) e devolve os demonstrativos em PDF, que podem ser baixados ou salvos em Documentos, e o link para reabrir na Fábrica.
- [App] **RGPS Utilidades**: pesquisa de enquadramento de tempo especial (pela Fábrica) e, no próprio Orvya, soma de tempo, conversor especial, prescrição e intervalo, Simulador TC, Simulador RMA (tabelas públicas de reajuste da Fábrica), segmentador de PDF (engine, `/v1/pdf/split`) e extrator de padrões. As regras foram conferidas com as calculadoras da Fábrica (DIAS360 do Excel, fator com duas casas, corte da prescrição).
- [App] **Meus cálculos** lista os cálculos de atualização judicial e os previdenciários juntos, com busca e filtro por calculadora.
- Os e-mails deixam de mostrar o ícone do modelo no destaque sobre Marinho: o título abre o bloco, seguido da frase de apoio e do botão, em todos os modelos (avisos, resumos da agenda, conta, convites, cobrança e operação). Saem do código a escolha do ícone por categoria e por tipo de aviso, a imagem embutida e os dez PNGs dos ícones (`backend/resources/orvya/brand/email`) com o trecho que os gerava em `scripts/tools/brand-assets.cjs`; o cadeado do aviso de segurança continua.
- Super Admin › Integrações › **Fábrica de Cálculos** (área Plataforma): chave `x-api-key` cifrada (ou `FABRICA_CALCULOS_API_KEY`), liga e desliga (nasce desligada), teste sem gastar cota e o uso das últimas 24 h. A migração `2026_11_24_140000_create_rgps_calculations` cria a tabela `RgpsCalculation` com RLS e a chave `rgpsCalculations` desligada. O código da Fábrica não foi copiado (licença CC BY-NC-ND); a integração usa só a API pública. Pedido da chave, liberação e texto de privacidade são decisões do dono ([calculos-previdenciarios.md](docs/modulos/calculos-previdenciarios.md)).

## [1.6.1] — 22/11/2026

### Notas da revisão

[App] O aplicativo, o portal e os documentos gerados pelo escritório passam a usar a fonte Roboto. O comprovante da Efí e o boleto simulado também passam a exibir os acentos.

A versão 1.6.1 troca a tipografia do Orvya pela Roboto em tudo: o app do escritório, o portal, o Super Admin, os PDFs gerados pelo engine, os documentos padrão exportados em PDF e DOCX, as planilhas e os e-mails. A Inter (texto) e a Outfit (títulos) saem, assim como as reservas Segoe UI, Helvetica e Arial, a Calibri dos DOCX e XLSX e as fontes do sistema nos códigos (`<code>`, `<pre>`, `font-mono`). Os títulos usam peso 400 e a classe `font-heading` mantém o espaçamento da escala.

No navegador, a Roboto é servida pelo próprio app (`@fontsource-variable/roboto`), sem Google Fonts. Os PDFs embutem a Roboto em TTF e o comprovante da Efí e o boleto simulado passam a ter acentos, que antes eram retirados porque a fonte padrão do PDF não os tinha. Os e-mails continuam sem fontes remotas: usam a Roboto onde ela estiver instalada (Android, Gmail, ChromeOS) e a sans-serif padrão do cliente nos demais. Os arquivos enviados pelos escritórios (modelos DOCX e PDFs de terceiros) mantêm as próprias fontes.

Não há migrações. A imagem do engine precisa ser reconstruída para levar as fontes novas, e a do frontend para instalar a dependência nova.

### Alterações realizadas

- Paleta de interface baseada no SEEU, aplicada aos temas claro e escuro pelos tokens do Orvya
- Roboto Variable (com a itálica) no app, no portal e no Super Admin, no lugar da Inter Variable e da Outfit Variable
- Pilhas de fonte só com a Roboto e a sans-serif genérica, nos tokens, no botão do Google e nas bandeiras de cartão
- Códigos, chaves e registros (`<code>`, `<pre>`, `font-mono`) também em Roboto
- E-mails com `'Roboto', sans-serif` nos títulos e nos textos
- [App] Títulos do aplicativo, dos e-mails e dos documentos gerados em Roboto Regular (400)
- [App] Relatórios, planilha de cálculo, documentos padrão, comprovante da Efí e boleto simulado em PDF com a Roboto embutida (Regular, Italic, SemiBold e SemiBold Italic), sem a Helvetica de reserva
- [App] Comprovante da Efí e boleto simulado gerados com acentos
- [App] DOCX dos documentos padrão e planilhas XLSX com a Roboto como fonte padrão
- Dependências de fontes sem uso retiradas (Inter, Outfit e as duas versões do Font Awesome)
- Teste do engine que confere que todo PDF gerado só embute a Roboto, e teste dos e-mails sem outras fontes
- Identidade visual, cálculos, kit do Claude Design e orientações das revisões atualizados para a Roboto
- [App] Atualização da paleta de cores dos temas claro e escuro.

## [1.6.0] — 21/11/2026

### Notas da revisão

[App] O menu lateral do escritório ganhou um ícone próprio para Atendimentos.

A versão 1.6.0 traz a OpenAI para o Super Admin, numa integração nova com duas abas: a assinatura do ChatGPT, conectada pelo Codex CLI com o código de dispositivo, e a chave de API da OpenAI. A integração nasce desligada e é ligada no próprio painel. As revisões por IA passam a abrir um modal no Revisar, onde se escolhe a IA (ChatGPT, Codex CLI, Anthropic ou Claude Code), o modelo e a força do raciocínio.

O assistente do Atendimento, que responde o chat e o WhatsApp, pode usar a Anthropic ou a OpenAI, sempre pela chave de API. As assinaturas do ChatGPT e do Claude continuam só para as funções do próprio Super Admin, porque não podem atender outras pessoas.

No menu lateral, Atendimentos ganha um ícone próprio, a pessoa falando, e deixa de repetir o fone do suporte do Super Admin, assim como a Aquisição deixa de repetir o gráfico dos Relatórios. Os ícones do menu passam a ser sempre regulares, sem a variante preenchida no item ativo.

Não há migrações. O executor de revisões precisa ser reconstruído para ganhar o Codex CLI (versão 0.171.0). Antes de usar a OpenAI no assistente em produção, falta decidir o texto da Política de Privacidade que a cita como operadora, proposto na documentação do Atendimento.

### Alterações realizadas

- Integração OpenAI em Super Admin › Integrações, com as abas Assinatura do ChatGPT (Codex CLI) e Chave de API, desligada até ser ligada no painel
- Conexão da assinatura do ChatGPT pelo código de dispositivo: o executor roda o Codex CLI, o endereço e o código aparecem na tela, com cancelamento, teste e desconexão
- Conexão do ChatGPT guardada cifrada no painel, com a conta e o plano na tela e os tokens renovados pelo Codex de volta ao painel
- Chave de API da OpenAI cifrada e mascarada, com teste pela Models API sem consumir tokens e OPENAI_API_KEY no servidor com prioridade
- Modal Revisar com a escolha da IA (ChatGPT, Codex CLI, Anthropic ou Claude Code), do modelo e da força do raciocínio, com o que falta em cada IA indisponível
- Revisões pelo ChatGPT na Responses API e pelo Codex CLI só com as ferramentas da revisão, sem terminal, sem aprovações e sem busca na web
- Histórico e relatório das revisões com a IA usada
- Assistente do Atendimento com a escolha do provedor (Anthropic ou OpenAI) e os modelos de cada um, sempre pela chave de API
- Custos do assistente pela tabela de preços da OpenAI, conferida em 21/11/2026
- Codex CLI 0.171.0 instalado no executor de revisões (INSTALL_CODEX e CODEX_VERSION)
- Ícone próprio para Atendimentos no menu do escritório (a pessoa falando) e para Aquisição no Super Admin (o clique no anúncio), sem repetir desenho entre funções diferentes
- Menu lateral só com ícones regulares, também no item ativo e no aviso do plano
- Documentação das revisões, do Atendimento, do Super Admin e da operação atualizada, com a proposta de texto da Política de Privacidade para a OpenAI
- [App] Atendimentos passa a ser identificado pelo desenho de uma pessoa falando.
- [App] Os ícones do menu mantêm o traço regular ao selecionar uma página.

## [1.5.1] — 19/11/2026

### Notas da revisão

A versão 1.5.1 libera os modelos de Marketing em Enviar modelo, no Atendimento do Super Admin, para qualquer conversa. A equipe passa a enviá-los sem aviso e sem conferência do aceite de novidades e ofertas. Eles saem para quem aceitou, para quem ainda não decidiu, para quem pediu para parar e para conversas identificadas só pelo BSUID, sem número.

Os bloqueios gerais continuam valendo, como modelo com arquivo no cabeçalho e conversa sem destino. As jornadas automáticas de marketing seguem enviando só para quem deu o aceite. A versão também registra a 1.5.0 no histórico de versões.

Não há migrações nem configurações novas. Convém orientar a equipe de que o envio manual de Marketing agora alcança também quem pediu para parar.

### Alterações realizadas

- Modelos de Marketing liberados em Enviar modelo, no Atendimento do Super Admin, para qualquer conversa, sem conferência do aceite de novidades e ofertas
- Envio manual de Marketing também para quem ainda não decidiu, para quem pediu para parar e para conversas só com BSUID, sem número
- Remoção do aviso exibido ao escolher um modelo de Marketing para quem não aceitou novidades
- Bloqueios gerais mantidos, como modelo com arquivo no cabeçalho e conversa sem destino
- Jornadas automáticas de marketing seguem enviando só para quem deu o aceite
- Documentação do Atendimento pelo WhatsApp atualizada com a nova regra de envio de Marketing
- Registro da versão 1.5.0 no histórico de versões

## [1.5.0] — 18/11/2026

### Notas da revisão

[App] Os links de ajuda e dos documentos legais do aplicativo agora levam diretamente ao site do Orvya.

A versão 1.5.0 tira do app o site público e a central de ajuda, que passam a rodar numa hospedagem própria, em orvya.net e docs.orvya.net, com o mesmo conteúdo. O app fica só com o aplicativo, o portal e o Super Admin em app.orvya.net, e os links para a central, os termos e a privacidade passam a apontar para o site por configuração. As rotas abertas de medição e da busca pela OAB saem: o site usa as rotas protegidas pela chave do site.

### Alterações realizadas

- Site público, central de ajuda, ferramentas e blog fora do app, numa hospedagem própria em orvya.net, que consome a API pública do app
- Links do app para a central de ajuda, os Termos de Uso e a Política de Privacidade pelo domínio do site configurado
- Endereço antigo do site aberto no app leva à mesma página no site
- Rotas abertas /public/hits e /public/oab-preview removidas; o site usa as rotas com X-Site-Key
- nginx do app sem as páginas do site e com noindex em tudo
- [App] A Central de Ajuda, os Termos de Uso e a Política de Privacidade abrem nos respectivos endereços do site.
- [App] Os endereços antigos da ajuda no aplicativo encaminham para a página correspondente.

## [1.4.1] — 18/11/2026

### Notas da revisão

A versão 1.4.1 prepara a saída do site público e da central de ajuda para uma hospedagem própria. O app passa a ter uma API pública para o site: os dados da marca, os links, os planos e o estado das ferramentas num só endereço, e rotas protegidas por uma chave do site para a medição de visitas e cliques e para a busca pela OAB, com o IP e o navegador do visitante repassados pelo site. Nada muda para quem usa o app, e as rotas abertas de antes continuam funcionando.

### Alterações realizadas

- API pública do site em GET /api/v1/public/site: marca, links, dados legais, planos e estado das ferramentas, com cache curto
- Rotas do site protegidas por X-Site-Key para a medição e a busca pela OAB, com o IP e o navegador do visitante
- Chave do site só no .env (SITE_API_KEY); sem chave, as rotas protegidas respondem 503, e com chave errada, 401

## [1.4.0] — 18/11/2026

### Notas da revisão

[App] A sugestão de prazo das publicações mostra como a data foi calculada. O escritório também pode consultar os feriados e configurar a suspensão de fim de ano.

A versão 1.4.0 prepara o Orvya para a divulgação.

Os prazos das publicações passam a contar a partir do primeiro dia útil depois da publicação, como mandam o art. 224 do CPC e o art. 4º da Lei 11.419/2006. A suspensão de 20/12 a 20/01 do art. 220 entra na contagem, ligada por padrão e configurável por escritório. O Orvya passa a registrar a origem de cada escritório, da visita ao primeiro pagamento, sem cookie de rastreamento, sem pixel e sem script de terceiros, e mostra o funil em Super Admin › Aquisição. O site público, a central de ajuda, as ferramentas e o blog passam a sair como páginas geradas no build, com visual próprio, título, descrição, canônica e JSON-LD por página, 404 de verdade, sitemap e noindex fora do domínio do site. Fora da integração, o produto deixa de citar o ODSign.

Tudo o que é novo e externo nasce desligado: a saída de conversões para Google Ads, Meta e Microsoft Ads e a busca pública "Veja seus processos pela OAB". A Política de Privacidade e os Termos de Uso novos, de 18/11/2026, descrevem a medição, as conversões e a integração com o ODSign; as conversões só ligam com a data dessa publicação informada no Super Admin.

Há cinco migrations novas. A `2026_11_22_140000_archive_ops_tables` move as 9 tabelas do Ops para o esquema `arquivo_descontinuado`: faça e confira o backup do banco antes de publicar. Em produção, a área Operação passa a exigir a lista de IPs do Super Admin, e as Revisões por IA e o Git só existem com `REVIEWS_ENABLED=true`. Cadastre os IPs antes de publicar.

### Alterações realizadas

- [App] Contagem dos prazos das publicações: a publicação é o primeiro dia útil depois da disponibilização no DJEN, e a contagem começa no primeiro dia útil depois da publicação
- [App] Suspensão de 20/12 a 20/01 na contagem dos prazos, ligada por padrão e configurável em Administração › Dados do escritório
- [App] Motivo da sugestão de prazo com as datas de disponibilização, publicação e início da contagem
- [App] Aba Feriados na Administração, com os feriados nacionais e os do escritório
- Registro da origem de cada escritório no cadastro por e-mail e pelo Google: UTM, identificadores de clique do Google, da Meta e da Microsoft, convênio, indicação, cupom, página de entrada, domínio de referência e momento da chegada, sem IP nem navegador
- Marcos do funil por escritório: cadastro, teste, processos importados, primeira publicação tratada e primeiro pagamento
- Origem do checkout gravada na primeira fatura, para atribuir a compra à campanha de e-mail ou WhatsApp
- [App] Pergunta "Como conheceu o Orvya" de volta no cadastro e no complemento do cadastro pelo Google
- Visitas e cliques nos botões do site somados por dia, sem identificar a pessoa e sem contar robôs
- Super Admin › Aquisição: funil por canal, fonte, meio, campanha, página de entrada, domínio de referência, tipo de clique e convênio, com período, CSV, gasto mensal por canal e custo por cliente
- Origem do escritório na visão geral do escritório no Super Admin
- [App] Aba Privacidade em Meu perfil, para não usar os próprios dados na medição de anúncios
- Saída de conversões desligada: arquivo de importação programada para Google Ads e Microsoft Ads, com usuário e senha, e Conversions API da Meta, com e-mail e celular em SHA-256
- Convênios com CAAs e subseções em Super Admin › Aquisição, com o cupom do convênio aplicado sozinho no checkout
- Busca pública "Veja seus processos pela OAB" desligada: só contagens dos últimos 12 meses, prova de trabalho no próprio servidor, cache de 24 h, limites por IP, por OAB e por dia, e continuação no cadastro
- [App] E-mail de boas-vindas do teste, e-mail 2 dias antes do fim do teste e passo "trate a primeira publicação" depois da importação
- UTM e cupom nos botões dos modelos de campanha do WhatsApp
- Modelos de Marketing em Enviar modelo só para quem aceitou novidades e ofertas
- Site público, central de ajuda, ferramentas e blog gerados no build como HTML, com visual próprio, ícones do Tabler e JavaScript só nas partes interativas (83 kB com gzip na página inicial)
- Título, descrição, canônica, Open Graph e JSON-LD próprios em cada página do site
- 404 de verdade para endereço desconhecido, sitemap.xml declarado no robots.txt, noindex no app, no demo e na busca da ajuda, e 301 para orvya.net das páginas do site abertas no host do app
- Preços no HTML a partir do catálogo do backend no build, atualizados no navegador pela API
- Página inicial com a busca "Veja seus processos pela OAB" e páginas de ferramentas, soluções, `/links`, convênios, blog e comparativos
- Central de ajuda organizada por tarefas do escritório, com anatomia própria e índice de busca gerado no build
- Origem levada nos links do site e visitas e cliques enviados por sendBeacon, sem cookie
- Três posts-piloto do blog em rascunho
- Termos e Privacidade como páginas do site, no lugar da página legal do app
- Revisões por IA e Git registrados só com `REVIEWS_ENABLED`, desligado por padrão em produção
- Área Operação e Horizon com a lista de IPs obrigatória em produção
- Seed de demonstração só com `DEMO_SEED`, fora de produção, com senha gerada e Super Admin só em endereço local
- Remoção do compose de produção com o Vite em HMR, do arquivo de tokens do demo e do `.env` e da pasta `review/` das imagens
- Variáveis que o código lê e o Compose não repassava, com o `.env.example` completo e a versão padrão atualizada
- Domínio orvya.net no proxy, no README e nos links de suporte
- Retirada das frases que ligavam o Orvya ao ODSign no site, na central de ajuda, nos comentários e na documentação, e da cor `odsign-soft`
- Política de Privacidade e Termos de Uso na versão 2026-11-18, com o contato contato@orvya.net, a integração com o ODSign, a medição de campanhas, a oposição em Meu perfil › Privacidade e o inventário de cookies e do armazenamento no navegador
- Botão Copiar único no aplicativo, no Super Admin e no portal, com o mesmo aviso de sucesso e de falha
- CLAUDE.md, README reescrito, mapa da documentação e documentos do porte em `docs/historico/portabilidade`
- Remoção da pasta `review/` e das ferramentas de cobertura, inventário e paridade do porte, guardadas na tag `arquivo/porte-revisao-2026-11-18`
- Arquivamento das 9 tabelas do Ops no esquema `arquivo_descontinuado`, com os segredos cifrados dos agentes apagados
- Remoção da imagem e do prompt do assistente Otto, da rota de imagens do engine e dos restos da assinatura própria
- Remoção de código sem uso: controller base e seeder padrão do Laravel, `backend/.env.example`, `config/services.php`, gerador de datas do frontend, rotas `docx/validate` e `publications/capture` do engine e a configuração `court_browser_url`
- Registro do webhook do Asaas na instalação quando a opção é marcada, que a tela oferecia e não fazia
- Fim do cookie `sidebar_state` do menu lateral, que repetia a escolha já guardada no navegador
- Testes vencidos sem pagamento e cancelamentos por canal no relatório de aquisição
- PHPStan no nível 2, com baseline dos erros que já existiam
- Inclusão de testes automatizados dos prazos, da origem no cadastro, do funil, das conversões, da busca pela OAB, dos convênios, da segurança do painel, da instalação, do site gerado e da paridade dos dois schema.prisma
- [App] O cupom de convênio é aplicado automaticamente na contratação.
- [App] O botão Copiar confirma o resultado da ação no aplicativo e no portal.

## [1.2.13] — 17/11/2026

### Notas da revisão

[App] Os processos cadastrados na busca de boas-vindas por OAB já entram em monitoramento enquanto houver vagas no plano.

A versão 1.2.13 faz a busca de boas-vindas por OAB monitorar os processos que cadastra, até o limite do plano, com aviso no quadro de acompanhamento quando as vagas acabam. Em Enviar modelo, o atendimento passa a usar modelos de Marketing, bloqueados para quem pediu para parar e com aviso quando falta o aceite de novidades. Também ganha o botão Copiar código e modelos recomendados de campanha.

O ícone de Assinaturas no menu foi trocado.

Não há migrações nem configurações novas. A central de ajuda já explica o novo monitoramento.

### Alterações realizadas

- [App] Monitoramento automático dos processos cadastrados pela busca de boas-vindas por OAB, até o limite do plano, com processo já cadastrado mantendo o estado e CNJ inválido entrando sem monitoramento
- [App] Quadro de acompanhamento da busca de boas-vindas com os processos monitorados e aviso quando as vagas de monitoramento do plano se esgotam
- [App] Aviso de conclusão da busca de boas-vindas informando que os processos são monitorados até o limite do plano
- Modelos de Marketing em Enviar modelo do atendimento, com os de Utilidade listados primeiro e mantidos como escolha inicial
- Bloqueio dos modelos de Marketing para quem pediu para parar de receber novidades e aviso antes do envio quando falta o aceite de novidades no app
- Preenchimento único da informação repetida no modelo, como o cupom que aparece no texto e no botão
- Botão Copiar código nos modelos de Marketing, limitado a um por modelo e preenchido com o cupom digitado no envio, com até 20 caracteres
- Modelos recomendados de campanha no grupo Campanhas e ofertas: abertura, plano em destaque, teste grátis, do mensal para o anual, volta ao Orvya, cupom de desconto e últimos dias, todos com o nome da campanha no cabeçalho
- Novos campos de campanha nos modelos: nome da campanha, oferta, preço a partir de, fim da oferta e código do cupom
- Explicação em português do erro 131050 da Meta, quando a pessoa pediu ao WhatsApp para não receber mensagens de marketing
- [App] Troca do ícone de Assinaturas no menu
- Atualização dos artigos da central de ajuda sobre o monitoramento na busca de boas-vindas e o aviso de vagas esgotadas
- Atualização da documentação do atendimento pelo WhatsApp com Marketing em Enviar modelo e os modelos de campanha, e da documentação do monitoramento
- Inclusão de testes automatizados do monitoramento na busca de boas-vindas, de Enviar modelo e dos modelos do WhatsApp
- Inclusão das notas da versão 1.2.12 no changelog

## [1.2.12] — 17/11/2026

### Notas da revisão

[App] A página Notificações organiza os avisos em Hoje, Ontem e Anteriores e permite marcá-los sem perder a posição na lista.

A versão 1.2.12 traz para a página Notificações a mesma lista do painel do sino. As notificações ficam agrupadas em Hoje, Ontem e Anteriores, com a hora ao lado do título, a bolinha para marcar como lida ou não lida e o ponto de exclamação para importante. O que é marcado continua no lugar até trocar de aba, de filtro ou de página, e a caixa de seleção das ações em lote fica antes do ícone.

Saem os botões flutuantes de ir ao topo e ao final. O botão de remover das etiquetas fica inteiro dentro delas, sem corte no contorno de foco. A moldura dos cards e do resumo do cabeçalho não some mais quando um botão interno recebe foco.

Não há migrações nem configurações novas. Os artigos da central de ajuda já refletem as mudanças.

### Alterações realizadas

- [App] Página Notificações com a mesma lista do painel do sino, agrupada em Hoje, Ontem e Anteriores, com o rótulo do grupo fixo abaixo do cabeçalho durante a rolagem
- [App] Hora curta ao lado do título das notificações da página, com a data e a hora completas na dica
- [App] Bolinha para marcar como lida ou não lida e ponto de exclamação para marcar como importante na página Notificações, como no painel do sino
- [App] Notificações marcadas pela bolinha ou pelo importante na página mantidas no lugar até trocar de aba, de filtro ou de página, com retorno ao estado anterior se a marcação falhar
- [App] Notificação sem link marcada como lida no lugar ao ser clicada na página Notificações
- [App] Lista da página mais compacta, com título, vínculo e texto em até duas linhas cada, e caixa de seleção das ações em lote antes do ícone
- [App] Remoção dos botões flutuantes de ir ao topo e ao final da página
- [App] Botão de remover das etiquetas em círculo dentro da etiqueta, sem corte no contorno de foco, com espaçamento igual dos dois lados e destaque próprio ao passar o mouse
- [App] Correção da moldura dos cards e do resumo do cabeçalho, que sumia quando um botão ou campo interno recebia foco
- Atualização dos artigos da central de ajuda sobre notificações e sobre menu, busca e botão Adicionar, com nova captura do painel do sino
- Atualização da documentação do design system sem os botões de ir ao topo e ao final
- Inclusão de testes automatizados da página Notificações
- Inclusão das notas da versão 1.2.11 no changelog

## [1.2.11] — 17/11/2026

### Notas da revisão

[App] A agenda envia os compromissos às 7h e o relatório do dia às 19h, no fuso do perfil. Cada e-mail tem sua própria preferência de frequência.

A versão 1.2.11 amplia os e-mails diários da agenda e reformula o painel do sino. O resumo da manhã passa a sair às 7h, com cada atividade completa como na página da atividade. O novo Relatório do dia, às 19h, lista as atividades do dia em cumpridas, não cumpridas e pendentes. Cada e-mail tem a sua frequência em Meu perfil, com dias úteis por padrão, e os horários seguem o fuso do perfil.

O painel de notificações desliza da direita, só com as abas Importantes e Não lidas, e agrupa as notificações em Hoje, Ontem e Anteriores. As marcações ficam no lugar até o painel ser fechado.

Não há migrações. Há uma nova tarefa agendada às 19h, e quem não alterou a preferência passa a receber o relatório em dias úteis.

### Alterações realizadas

- [App] Novo e-mail Relatório do dia às 19h, com as atividades do dia em Cumpridas, Não cumpridas e Pendentes e um quadro com as contagens
- [App] Inclusão no relatório das atividades de outros dias concluídas hoje, com a data, quem concluiu e quando, o resultado e o motivo do cancelamento
- [App] Mensagem própria para cada seção vazia do relatório e aviso de que as pendentes passam a constar como atrasadas na Agenda
- [App] Envio do e-mail Compromissos do dia às 7h, no lugar das 6h30, com cada atividade completa como na página da atividade
- [App] Inclusão nos e-mails diários da prioridade, da atividade principal (só para quem também a vê), do alerta, do autor, das observações e dos checklists com o progresso e os itens feitos riscados
- [App] Horários dos e-mails diários no fuso escolhido no perfil, com o nome da cidade quando o relógio difere do de Brasília
- [App] Frequência própria para cada e-mail diário em Meu perfil, com dias úteis por padrão e o horário de envio na dica de cada opção
- Conferência do vínculo com o escritório no envio dos e-mails diários, sem enviar a quem perdeu o acesso, e registros fora dos dois e-mails
- [App] Painel de notificações do sino deslizando pela borda direita da tela, como as gavetas
- [App] Remoção da aba Lidas do painel, que passa a ter só as abas Importantes e Não lidas
- [App] Agrupamento das notificações do painel em Hoje, Ontem e Anteriores, com o rótulo do grupo fixo no topo durante a rolagem
- [App] Hora curta ao lado do título da notificação ("agora", minutos, horário ou data) e a data e a hora completas na dica
- [App] Bolinha para marcar como lida ou não lida e ponto de exclamação para marcar como importante em cada notificação
- [App] Notificações marcadas pela bolinha ou pelo importante mantidas no lugar até fechar o painel ou trocar de aba, com retorno ao estado anterior se a marcação falhar
- [App] Opção Marcar todas como lidas também na aba Importantes, aplicada só às notificações da aba aberta
- [App] Notificação sem link marcada como lida no lugar ao ser clicada, sem fechar o painel
- [App] Lista do painel mais compacta, com título, vínculo e texto em até duas linhas cada
- Atualização dos artigos da central de ajuda sobre notificações, com nova captura do painel do sino
- Atualização dos artigos de lembretes, preferências de notificação, troca de escritório e glossário e da página de funcionalidades do site com os e-mails diários da agenda
- Atualização da documentação técnica do módulo de rotina, da identidade visual dos e-mails e do guia de portabilidade
- Inclusão de testes automatizados dos e-mails diários da agenda, do painel do sino e das preferências do relatório do dia
- Inclusão das notas da versão 1.2.10 no changelog

## [1.2.10] — 17/11/2026

### Notas da revisão

[App] A área Assinaturas eletrônicas reúne todos os envelopes em uma lista. Use o botão Filtrar para encontrar uma situação específica, os seus envios ou um processo.

A versão 1.2.10 reúne os envelopes de assinatura eletrônica numa lista única, sem as pastas do app do ODSign. A seção, agora chamada Assinaturas eletrônicas, abre sempre com todos os envelopes, sem recorte de data. O botão Filtrar oferece a situação, com o total de cada uma e os Excluídos, além de Enviados por mim e o processo.

As ações passam a ser feitas só pelo Orvya. Saem Assinar, Abrir no ODSign e Corrigir no ODSign, e o menu não repete o botão principal. Quem está na vez aparece pelo nome do remetente, e o link do plano fica só para quem administra a integração. O logotipo fica menor no menu lateral e no cabeçalho.

Não há migrações, configurações novas nem mudança no backend. Os links antigos com ?pasta= continuam funcionando.

### Alterações realizadas

- [App] Unificação dos envelopes numa lista única em Assinaturas eletrônicas, sem o menu de pastas e sempre com todos os envelopes, sem recorte de data
- [App] Filtro de situação no botão Filtrar (em curso, expiram em breve, concluídos, rascunhos, recusados, anulados ou expirados e Excluídos), com o total de cada uma, além de Enviados por mim e processo
- [App] Remoção dos filtros de período, de estado em várias escolhas e de contato, e da pasta Ação necessária
- [App] Situação registrada no endereço da página, com os links antigos de pastas aceitos e os atalhos da Área de trabalho abrindo a lista já filtrada
- [App] Ações dos envelopes feitas só pelo Orvya, sem Assinar, Abrir no ODSign, Corrigir no ODSign e os links Editar no ODSign, Continuar a correção e Ver documento pessoal no ODSign
- [App] Botão Reenviar nos envelopes em curso também na vez do remetente, com "Aguardando" e o nome dele no lugar de "É necessário assinar"
- [App] Opção Copiar no aviso de envio recusado do rascunho, no lugar de Abrir no ODSign
- [App] Menu Mais ações sem repetir o botão principal na lista e nos detalhes, com todas as ações mantidas na aba Assinaturas do contato
- [App] Novos textos dos avisos de rascunho e de envelope em correção nos detalhes, sem direcionar ao app do ODSign
- [App] Link do plano do ODSign no Configurar envelope visível só para quem administra a integração
- [App] Renomeação da seção ODSign para Assinaturas eletrônicas nos títulos, na trilha de navegação e nos links de volta
- [App] Trilha dos detalhes do envelope direto sob Assinaturas eletrônicas, sem o elo que só redirecionava para a lista
- [App] Total de envelopes acima da tabela com a hora da última conferência no ODSign e o botão Atualizar ao lado
- [App] Vínculos abaixo do assunto com ícones de processo e contato, sem repetir o contato que já é destinatário, e ícones alinhados quando o nome quebra no celular
- [App] Ordem padrão por última alteração indicada no título da coluna e no seletor de ordem do celular
- [App] Novas mensagens da lista vazia, com os botões Ver todos os envelopes e Limpar filtros, e aviso de exclusão indicando a situação Excluídos
- [App] Redução do logotipo para 112 px no menu lateral expandido e para 96 px no cabeçalho com o menu recuado ou em gaveta
- Atualização dos artigos da central de ajuda e da página do site sobre assinaturas eletrônicas, com nova captura da lista de envelopes
- Atualização da documentação do módulo ODSign e da identidade visual, com os tamanhos do logotipo na interface
- Inclusão de testes automatizados da lista única, do filtro de situação, das ações sem o app do ODSign e da trilha de navegação
- Inclusão das notas da versão 1.2.9 no changelog

## [1.2.9] — 17/11/2026

### Notas da revisão

[App] Os e-mails de notificação trazem os detalhes de andamentos, publicações e atividades que o destinatário pode consultar. Os andamentos recebidos ficam no sino e na página Notificações.

A versão 1.2.9 faz os e-mails dos avisos reproduzirem a notificação completa. Andamentos, publicações, atividades e tarefas atrasadas chegam inteiros, conforme as permissões de cada destinatário, que são conferidas de novo no envio. Textos longos vêm recolhidos com Ver mais, e o resumo diário detalha cada compromisso. Os andamentos recebidos ficam só no sino e em Notificações, sem aviso na tela.

Na cobrança da plataforma pelo Asaas, a URL com barra final passa a funcionar, eventos sem id são ignorados e a exclusão da cobrança cancela a fatura vencida. PIX, linha digitável e contratação de outro ambiente retornam erro claro. O estorno simulado no Sandbox é recusado, e alterar o vencimento descarta a linha digitável guardada. Não há migrações nem configurações novas.

### Alterações realizadas

- [App] E-mails dos avisos com a notificação completa (título, vínculo, texto, categoria e hora) e o registro a que ela se refere, no lugar do simples convite para abrir as notificações
- [App] Reprodução nos e-mails de cada andamento recebido inteiro, do mais recente, com a instância, quem movimentou e a audiência identificada com data
- [App] Inclusão nos e-mails das publicações recebidas com o texto integral, a data, o diário e o processo vinculado, também nas publicações importadas
- [App] Detalhes completos da atividade nos e-mails (tipo, data, status, responsável, envolvidos, prioridade, processo ou atendimento, local, fórum, sala virtual, alerta, resultado, autor e observações), com botão para abrir o registro
- [App] Lista das atividades atrasadas no e-mail de tarefas atrasadas, das mais antigas para as mais recentes, com o processo ou o atendimento de cada uma
- [App] Resumo diário da agenda com cada compromisso detalhado (horário, tipo, título, processo ou atendimento, responsável, envolvidos, local, sala virtual e observações), e compromissos de processo restrito só com o tipo e o horário
- [App] Conteúdo dos e-mails conforme as permissões de cada destinatário, sem processos ocultos e sem o texto das publicações para quem não acessa Publicações
- Nova conferência, no momento do envio, do vínculo ativo, da preferência de e-mail e do acesso ao registro, com cancelamento do e-mail de quem perdeu o acesso
- [App] Textos longos recolhidos com Ver mais e Ver menos nos leitores de e-mail compatíveis e exibidos inteiros nos demais, sem repetição na versão em texto
- [App] Limite de tamanho dos e-mails abaixo do corte do Gmail, com aviso de texto resumido e indicação dos andamentos, publicações ou compromissos que não couberam
- [App] Assunto e prévia da caixa de entrada com o título da notificação e o processo, e lembrete de sigilo profissional nos avisos e no resumo diário
- Envio do e-mail simples anterior quando a montagem do conteúdo completo falha, sem perder o aviso nem desfazer a operação que o gerou
- [App] Ocultação do aviso na tela para andamentos recebidos, que ficam só no sino e na página Notificações
- Correção da URL do Asaas configurada com barra final, que gerava caminhos inválidos nas chamadas
- Descarte dos eventos do Asaas sem id textual da cobrança ou da assinatura, evitando alcançar a fatura de outro escritório
- [App] Cancelamento da fatura vencida ou pendente quando o Asaas avisa a exclusão da cobrança
- Resposta de erro clara para PIX, linha digitável, contratação e sincronização de outro ambiente de cobrança, e cancelamento e desistência sem consultar o Asaas para registros de outro ambiente
- Recusa do estorno simulado no Sandbox do Asaas, com a opção retirada da tela da fatura no Super Admin
- [App] Descarte da linha digitável guardada ao alterar o vencimento da fatura
- Atualização dos artigos da central de ajuda sobre notificações, lembretes, preferências e andamentos
- Atualização da documentação do layout dos e-mails, da rotina, dos planos e do módulo Asaas, com o registro da revisão de 16/11 da integração
- Inclusão de testes automatizados dos novos e-mails dos avisos e das correções do Asaas
- Inclusão das notas da versão 1.2.8 no changelog

## [1.2.8] — 16/11/2026

### Notas da revisão

[App] O escritório pode conectar a conta pelo botão Conectar com ODSign, consultar o uso do plano e acompanhar os pedidos de reconexão.

A versão 1.2.8 troca o token da API do ODSign pelo botão Conectar com ODSign. As configurações mostram a conta, quem conectou, o plano e o uso do mês, e as telas avisam quando é preciso reconectar. O envio segue o plano do ODSign, aceita papel, rubrica e documentos pedidos, e dispensa o e-mail com WhatsApp ou SMS.

O Super Admin configura o aplicativo em Integrações › ODSign. A migração tira o token e o webhook das conexões antigas e pede reconexão, mantendo envelopes, vínculos e preferências. Antes de publicar, defina ODSIGN_OAUTH_CLIENT_ID, ODSIGN_OAUTH_CLIENT_SECRET e ODSIGN_EVENTS_SECRET (ou preencha no Super Admin) e cadastre no ODSign os endereços de retorno e de eventos.

### Alterações realizadas

- [App] Conexão da conta ODSign pelo botão Conectar com ODSign no lugar do token da API, com as opções Criar conta e Trocar de conta
- [App] Abertura da janela do ODSign no próprio clique, com página de retorno que avisa o resultado e fecha sozinha, e confirmação antes de gravar uma conta ODSign diferente da anterior
- [App] Exibição da conta, de quem conectou, do plano e do uso do mês nas configurações do ODSign, com a opção Atualizar dados para reler a conta
- [App] Novas situações da conexão (Conectada, Reconexão necessária, Conta parada no ODSign, Desconectada pelo ODSign e Desconectada), com aviso no sino aos administradores quando é preciso reconectar
- [App] Aviso de conexão parada na lista de envelopes e em Configurar envelope, com botão para reconectar
- [App] Renovação automática e segura do acesso ao ODSign, sem exigir nova conexão a cada hora
- [App] Revogação da autorização no ODSign ao desconectar, mantendo envelopes, vínculos e preferências para a próxima conexão
- [App] Envio de envelopes ajustado ao plano do ODSign, com formas de envio e de autenticação, arquivos e documentos pedidos conforme o que a conta permite
- [App] Inclusão do papel na assinatura (até 3, com "Outro" e nome livre), da rubrica em todas as páginas e de até 10 documentos pedidos a quem assina, também exibidos no detalhe do envelope
- [App] Exigência automática do CPF para testemunhas no envio ao ODSign
- [App] E-mail do destinatário obrigatório só com envio por e-mail, com a recusa do ODSign explicada em português no campo E-mail quando ele ainda o exigir
- Releitura do plano da conta ao abrir as configurações, a cada hora na conferência periódica, quando o ODSign avisa a mudança de plano e quando o envio esbarra em limite ou forma fora do plano
- Recepção dos eventos do ODSign em um único endereço para todos os escritórios, com tratamento da conexão desfeita no ODSign e da mudança de plano, no lugar do webhook cadastrado por escritório
- Conferência periódica também das contas paradas no ODSign, que voltam a Conectada na primeira chamada que funcionar
- Nova área Integrações › ODSign no Super Admin, com Client ID, segredos mascarados, endereços de retorno e de eventos para cadastrar no ODSign, teste das credenciais, ligar e desligar e o total de escritórios conectados ou para reconectar
- Inclusão do ODSign na visão geral de integrações do Super Admin, com a situação, os eventos com falha nas últimas 24 h e os escritórios conectados
- Configuração das credenciais do aplicativo pelas variáveis ODSIGN_OAUTH_CLIENT_ID, ODSIGN_OAUTH_CLIENT_SECRET e ODSIGN_EVENTS_SECRET, que têm prioridade sobre o salvo no Super Admin
- Migração que remove o token e o webhook das conexões antigas e as marca para reconectar, mantendo envelopes, vínculos e preferências
- Remoção do retorno do Conectar com ODSign do log de erros do nginx e retirada da máscara do antigo webhook por escritório
- Atualização dos artigos da central de ajuda sobre assinatura eletrônica e integrações, da página do recurso no site e da referência do assistente do Atendimento, com novas capturas das configurações e do arquivamento
- Inclusão de testes automatizados com respostas reais do ODSign e atualização da documentação do módulo
- Inclusão das notas da versão 1.2.7 no changelog

## [1.2.7] — 15/11/2026

### Notas da revisão

[App] A contratação mostra o desconto em relação ao preço mensal. O portal também passou a encerrar a sessão quando o contato perde o acesso.

A versão 1.2.7 traz ao site a seção da Black November, em Planos e no início. Ela aparece enquanto houver promoção vigente em novembro e mostra o desconto por ciclo, a economia em reais e a contagem regressiva. Os selos de desconto do site e do checkout passam a comparar com o mensal normal, e o anual volta a mostrar 50% na Black November.

O acesso ao portal não volta mais para contato excluído nem duplica o cliente. A sessão do portal sem acesso é encerrada, e o cliente não vê mais o plano do escritório. As telas seguem os estados e componentes do design system. O painel do Super Admin conta e reprocessa as falhas da fila em lotes.

Não há migrações. O orvya:test-db ganha --max-size (256 MB) e --recreate para recriar o banco de testes.

### Alterações realizadas

- Nova seção da Black November no site, em Planos e no início, com o desconto de cada ciclo, o menor preço por mês, a contagem regressiva e o prazo, exibida só enquanto houver promoção vigente em novembro
- Chamada no topo da página inicial levando a Planos durante a Black November
- Cartões de planos do site com a economia em reais, o prazo da promoção e o percentual correto, atualizados no instante em que a promoção vence
- Correção dos selos de desconto do site e do checkout, que passam a comparar com o preço normal do mensal: o anual volta a mostrar 50% na Black November em vez de 37%
- [App] Recusa da reativação e do reenvio de acesso ao portal para contato excluído, inclusive após a limpeza de conta, ou para contato que já tem outro acesso ativo ou convite pendente
- [App] Proteção do convite, da reativação e do reenvio de acesso ao portal contra a exclusão simultânea do contato e contra dois convites ao mesmo tempo para o mesmo contato
- [App] Encerramento da sessão do portal sem acesso válido, que passa a levar ao login em vez de ficar presa no aviso de contexto alterado
- [App] Encerramento imediato das sessões do portal na limpeza de conta
- [App] Remoção do plano, do consumo e da situação da assinatura do escritório dos dados enviados ao cliente do portal
- [App] Registro do último acesso no aceite do convite, com senha ou Google, e fim do "Nunca acessou" para quem acabou de entrar
- [App] Bloqueio de equipes com o mesmo nome criadas ou editadas ao mesmo tempo
- [App] Opção Encerrar todas as sessões sempre disponível em Configurações › Segurança, e Reativar acesso oculto para convite cancelado em Configurações › Acesso › Clientes
- Contagem de tarefas da fila e reprocessamento de falhas no painel do Super Admin feitos em lotes, sem carregar a fila inteira na memória, com reprocessamento de até 1.000 falhas por vez
- [App] Exibição das falhas de carregamento com cartão de erro e "Tentar novamente", em vez de lista vazia ou texto solto, em vínculo de cobrança, documento gerado, convite, cadastro com Google e outras telas
- [App] Selos de papéis, tipos e rótulos com tom próprio, sem reaproveitar situações, e "Com erro" no lugar de "ERROR" nas integrações do escritório
- [App] Filtro de situação dos processos dentro do botão único Filtrar, rótulos de busca uniformes e campo de busca sempre identificado como busca
- [App] Escolha do lançamento ao vincular cobrança com opções navegáveis pelo teclado
- [App] Nomes acessíveis que incluem o rótulo visível em Monitoramento, País emissor, Corrigir linhas rejeitadas e na área de envio de arquivos, e ajudas "ⓘ" alcançáveis pelo teclado
- Botão da pessoa e versão iguais no Aplicativo, no Portal e no Super Admin
- [App] Padronização de ações: Adicionar recorrência, link de volta "Planos" no checkout e envio do certificado das consultas judiciais pelo campo padrão de arquivos, com limite de 1 MB
- Ajustes de textos (reticências, "Tentar novamente", limites em MB), raios, tipografia e bordas conforme a identidade visual, com prévias dos componentes atualizadas
- Recriação automática do banco de testes a partir de 256 MB (--max-size) ou sob demanda (--recreate) no orvya:test-db
- Atualização dos artigos da central de ajuda e dos testes de ponta a ponta com os novos textos das telas
- Inclusão de testes automatizados e atualização do README e da documentação dos módulos de acesso, operação, planos, site e design system
- Inclusão das notas da versão 1.2.6 no changelog
- [App] Correção do percentual de desconto exibido na contratação do plano anual.

## [1.2.6] — 15/11/2026

### Notas da revisão

A versão 1.2.6 faz a revisão por IA persistir até o alvo ficar íntegro. A IA não encerra mais como não íntegra: segue em novas sessões, tenta de novo após falhas passageiras e, se o executor reiniciar, volta à fila de onde parou. O Pint corrige o estilo antes da validação final, que roda numa única cópia do código. Se as verificações estiverem indisponíveis, a revisão termina como erro.

As telas de Revisões por IA, Anthropic e GitHub deixam de ser somente leitura nas revisões. Só a revisão íntegra impõe intervalo até a próxima.

Não há migrações. Há as novas variáveis REVIEW_MAX_SESSIONS, REVIEW_RETRY_SECONDS e REVIEW_CHECKS_WAIT_SECONDS, e REVIEW_MAX_MINUTES passa a 480 por padrão. O Compose constrói cada imagem num só serviço, o que evita a falha do BuildKit na troca de versão.

### Alterações realizadas

- Revisão por IA passa a persistir até o alvo ficar íntegro: a IA não consegue mais encerrar como não íntegra, e a opção "não íntegro" deixa de existir na conclusão
- Continuação automática numa nova sessão da IA quando a sessão se esgota por limite de passos, pedidos para continuar, recusa ou erro, informando os arquivos já alterados, a situação do registro de integridade e as verificações que falharam
- Novas tentativas com pausas crescentes em falhas passageiras da API ou do Claude Code, como sobrecarga, rede ou limite de requisições, e espera maior quando o limite de uso da assinatura é atingido
- Retomada da revisão interrompida por reinício, nova versão ou queda do executor: ela volta à fila e continua de onde parou, com o mesmo prazo e até 5 retomadas
- Revisões órfãs, sem processo e sem sinal de vida há 5 minutos, também voltam à fila
- Encerramento sem íntegro passa a ocorrer só pelo sistema: cancelamento, prazo, limite de sessões, 8 falhas seguidas, erro de configuração (chave, token, créditos, instalação) ou verificações indisponíveis
- Correção automática do estilo do backend pelo Pint antes da validação final, inclusive em migrations existentes e arquivos somente leitura, sem sobrescrever arquivos alterados durante a correção
- Nova ferramenta de correção de estilo à disposição da IA durante a revisão
- Validação final sobre uma única cópia do código, recusada quando o código muda fora da revisão durante a validação
- Aviso, nas falhas da validação final, dos arquivos alterados por outra pessoa ou sessão e dos arquivos protegidos citados nos erros
- Recusa de nova validação final quando nada mudou desde a última que falhou, liberada quando a verificação reprovada volta a passar
- Falha de infraestrutura das verificações encerra a revisão como erro, depois de aguardar o contêiner de verificações voltar por até 15 minutos
- Nova revisão de um alvo cuja revisão anterior terminou sem íntegro parte do resumo e das verificações que falharam nela
- Telas do Super Admin de Revisões por IA, Anthropic e GitHub deixam de ser somente leitura nas revisões
- Intervalo mínimo entre revisões do mesmo alvo passa a valer só depois de uma revisão íntegra
- Resultado da última validação final gravado na revisão e visível no painel já durante a revisão, e uso de tokens somado entre sessões e retomadas
- Sinal de vida mantido durante respostas longas da IA e pausas entre tentativas
- Cancelamento na fila de uma revisão que ia ser retomada avisa que as alterações feitas continuam no código local
- Novas configurações REVIEW_MAX_SESSIONS (padrão 8), REVIEW_RETRY_SECONDS (padrão 60) e REVIEW_CHECKS_WAIT_SECONDS (padrão 900), e REVIEW_MAX_MINUTES passa de 150 para 480 por padrão
- Construção de cada imagem do Docker Compose por um só serviço, para evitar a falha do BuildKit na troca de versão, e repasse das novas variáveis ao serviço de revisão
- Ajuste da ordem das importações na migration de verificação de telefone por SMS, sem mudar o SQL, para a verificação de estilo do backend voltar a passar
- Pausas entre tentativas dos clientes HTTP do Asaas e da Efí zeradas nos testes, eliminando a espera de 15 s por conta de sandbox na conciliação noturna
- Isolamento dos testes de conciliação de rodadas interrompidas, com o encerramento da conciliação deixada em andamento e a volta de billing.reconcile ao padrão
- Inclusão de testes automatizados das revisões e atualização do README e da documentação dos módulos de revisões, Super Admin e acesso
- Inclusão das notas da versão 1.2.5 no changelog

## [1.2.5] — 14/11/2026

### Notas da revisão

[App] Os envelopes excluídos no Orvya podem ser restaurados pela pasta Excluídos. Também foram corrigidos o acesso a escritórios em somente leitura e a edição de equipes com membros desativados.

A versão 1.2.5 traz a exclusão e a restauração de envelopes do ODSign no Orvya e corrige pontos de acesso e segurança. Rascunhos e envelopes encerrados saem direto; os em curso usam "Anular e excluir". Os excluídos vão para a nova pasta Excluídos, de onde podem ser restaurados. Na conta ODSign, eles continuam como estão.

Encerrar todas as sessões passa a alcançar membros parados em outro escritório. A recuperação por código não revela se o e-mail tem conta, e o login não prende quem não administra num escritório em somente leitura. Equipes com membro desativado seguem editáveis, e ninguém desativa o próprio acesso.

Não há migrações nem configurações novas. Os códigos RESET_CODE_EXPIRED, RESET_CODE_LOCKED e ODSIGN_DELETE_NOT_VOIDED deixaram de existir.

### Alterações realizadas

- [App] Exclusão de envelopes do ODSign no Orvya, com as regras do Eliminar do app: rascunho, concluído, recusado, anulado e expirado saem direto; em curso ou a corrigir, "Anular e excluir" pede o motivo e anula no ODSign antes de excluir
- [App] Nova pasta Excluídos na lista de envelopes, com filtro e ordenação pela data da exclusão, indicação de quem excluiu e contador próprio
- [App] Restauração de envelopes excluídos pelo botão principal, pelo menu, em lote na pasta Excluídos e pelo Desfazer do aviso da exclusão
- [App] Detalhes, histórico e downloads do envelope excluído continuam disponíveis, com aviso de quando e por quem ele foi excluído
- [App] Retorno automático às pastas do envelope excluído que muda de situação no ODSign depois da exclusão, como um rascunho enviado pelo app do ODSign
- Envelope excluído deixa de gerar avisos e de ser arquivado automaticamente, e webhooks atrasados não mudam a situação dele
- [App] Avisos do envelope excluído passam a contar como lidos para todos do escritório, com atualização imediata do contador do menu e do sino
- [App] Envelope não encontrado na conta ODSign conectada passa a mostrar a opção "Excluir do Orvya", que tira só a cópia do Orvya, sem anular
- [App] Menu Mais ações em cada envelope da aba Assinaturas do contato, botão Excluir rascunho nos detalhes e exclusão em lote sem os envelopes em curso
- Encerrar todas as sessões do escritório passa a encerrar também as sessões de membros ativos que estavam em outro escritório ou no painel
- [App] Recusa única na recuperação de senha por código, com a mesma mensagem para código errado, vencido, usado, bloqueado ou e-mail sem conta, sem revelar se o e-mail está cadastrado
- [App] Login deixa de abrir um escritório em somente leitura para quem não o administra quando há outro escritório disponível
- [App] Equipes com membro desativado continuam editáveis, e membros desativados não podem entrar em novas equipes
- [App] Bloqueio da desativação do próprio acesso, também pela tela de clientes do portal, com orientação para pedir a outro administrador
- [App] Verificação do último administrador do escritório passa a considerar só administradores com a conta ativa
- Conexão com o Google passa a contar no mesmo limite de tentativas de senha da troca de senha e da desconexão
- [App] Conclusão de etapa do onboarding passa a devolver só as dicas do escritório atual
- Atualização da central de ajuda sobre envelopes, equipes, usuários, segurança do escritório, troca de escritório, recuperação de senha e escritório somente leitura
- Inclusão de testes automatizados, ajuste dos testes de ponta a ponta do aceite de convite sem gênero e atualização da documentação dos módulos de acesso e ODSign com o registro da revisão de integridade
- [App] Encerrar todas as sessões também alcança membros que estavam em outro escritório.

## [1.2.4] — 14/11/2026

### Notas da revisão

[App] O Financeiro e as Cobranças ganharam indicadores com o mesmo padrão. Nos cadastros de contato, processo e envelope, uma seção recolhida se abre quando contém um campo que precisa de correção.

A versão 1.2.4 corrige a integração do Asaas da plataforma e padroniza telas do app e do Super Admin. Com ASAAS_API_URL vazia, o ambiente vem do prefixo da chave. Chave e URL de ambientes diferentes são recusadas com ASAAS_ENV_MISMATCH, visível no teste de conexão. Eventos fora da lista assinada são ignorados sem criar fatura. A contratação e a fatura avulsa criam novo cliente quando o gravado é de outro ambiente ou, na contratação, foi removido no Asaas.

Avatares, indicadores do Financeiro e das Cobranças, cabeçalhos de processo e atendimento, seções de formulários e contadores das abas passam a seguir o mesmo padrão.

Não há migrações nem configurações novas. Antes de publicar, confira se ASAAS_API_KEY e ASAAS_API_URL são do mesmo ambiente.

### Alterações realizadas

- Correção do ambiente da chave do Asaas definida no servidor: com ASAAS_API_URL vazia, o ambiente passa a vir do prefixo da chave, em vez de as requisições irem para um endereço vazio
- Recusa da chave do servidor quando ela não é do mesmo ambiente de ASAAS_API_URL, com o erro ASAAS_ENV_MISMATCH antes de qualquer chamada ao Asaas, sem expor a chave e visível no teste de conexão do Super Admin
- Correção do webhook do Asaas da plataforma: eventos fora da lista assinada passam a ser ignorados sem efeito, sem criar fatura pendente
- Criação de novo cliente no Asaas na contratação, na reativação e na fatura avulsa do Super Admin quando o cliente gravado é de outro ambiente (simulado × real), em vez de travar com "Registro não encontrado"
- Criação de novo cliente na contratação quando o cliente gravado foi removido no Asaas, mantendo visíveis os demais erros do Asaas para quem contrata
- Resposta 400 (evento inválido) para eventos do webhook com identificador ou tipo que não são texto, em vez de erro interno 500
- Unificação do avatar no app, no Super Admin e no site, com as mesmas iniciais (primeiro e último nome) em todas as telas e o ícone de grupo para atividades de equipe
- [App] Padronização dos totais de Financeiro › Lançamentos, da Área de trabalho e do resumo de Cobranças com o mesmo indicador, que mostra valor, detalhe, participação no total e cor conforme a situação
- [App] Resumo de Cobranças com valor líquido, clientes e cobranças no próprio indicador, que abre a lista da situação e fica desativado quando não há cobranças
- Padronização dos cartões de situação nas telas do Super Admin (Integrações, Sistema, VPS e API de busca) com o cartão em linhas e rodapé
- [App] Cabeçalho padrão nas telas de detalhe de processo e de atendimento, com selos de situação ao lado do título e o cliente principal no subtítulo
- [App] Padronização das seções dos formulários de contato, processo e envelope do ODSign, com seções opcionais recolhíveis que abrem sozinhas quando há campo inválido ao salvar
- [App] Visualização do cadastro do contato com as mesmas seções do formulário e rótulos sem caixa alta
- [App] Padronização dos contadores das abas de contato e de processo e da situação das conexões no menu da página de Integrações
- [App] Padronização dos selos nas telas de plano e seção de endereço de cobrança recolhível no checkout
- [App] Ações em texto, como "Usar CNPJ" e "Usar CPF" no cadastro de contato, passam a usar o botão em formato de link do padrão visual
- [App] Inclusão do plural "Registros" no filtro de tipos da agenda
- [App] Botão Cancelar do cadastro completo de processo sempre com contorno
- Remoção da sombra lateral do painel de notificações e da opção de abas pequenas, que não tinha efeito
- [App] Painel de variáveis dos editores de modelos de documento sem o fundo cinza
- Inclusão de testes automatizados da integração Asaas da plataforma e atualização da documentação do módulo com o registro da revisão
- Ajustes internos de tipos do site e do teste de login com Google
- [App] Correção da contratação de plano quando o cadastro de cobrança anterior já havia sido removido.

## [1.2.3] — 14/11/2026

### Notas da revisão

A versão 1.2.3 apenas registra no histórico de versões as notas da 1.2.2. Elas descrevem o atendimento pelo WhatsApp no Super Admin, o painel de notificações, o site público e as correções nos escritórios.

Não há mudança de funcionamento para os usuários. As telas, as permissões e os dados continuam iguais aos da 1.2.2.

Na publicação, não há migrações nem configurações novas. Se a 1.2.2 ainda não foi aplicada no ambiente, siga as orientações registradas para ela: rodar as migrações das tabelas de plataforma, apontar os domínios para orvya.net e usar a nova sobreposição do Docker Compose de produção.

### Alterações realizadas

- Registro no histórico de versões das notas da 1.2.2, com o resumo da revisão, as orientações de publicação e a lista de alterações realizadas nela
- Nenhuma mudança de funcionamento, telas, permissões ou dados em relação à 1.2.2

## [1.2.2] — 14/11/2026

### Notas da revisão

[App] O sino do cabeçalho ganhou um painel de notificações. Há melhorias nos modelos em Word, no portal do cliente, nos cálculos e nos envelopes de assinatura.

A versão 1.2.2 traz o atendimento pelo WhatsApp da plataforma no Super Admin, com assistente de IA e mensagens automáticas de conta, cobrança e marketing com aceite e opt-out. Inclui ainda o painel de notificações no sino, o site público com central de ajuda e as fontes Outfit e Inter.

Nos escritórios: logotipo e inscrição estadual nos modelos em Word, outros documentos no portal, exclusão de envelopes ODSign anulados, avisos que respeitam as preferências e correção do download de IPCA, INPC e IPCA-15.

Na publicação: rodar as migrações das novas tabelas de plataforma, apontar os domínios para orvya.net e usar a nova sobreposição do Docker Compose de produção. O atendimento vem desligado; registre o número na Cloud API com o PIN.

### Alterações realizadas

- Atendimento do suporte pelo WhatsApp da plataforma no Super Admin, com conversas, contatos, modelos e assistente de IA, desligado por padrão e com a nova permissão platform.support.reply
- Telas do Atendimento no Super Admin: item no menu com contador das conversas que pedem a equipe, compositor, gaveta do assistente de IA, retenção nas configurações e painel Integrações › WhatsApp
- Mensagens automáticas pelo WhatsApp nas jornadas de conta, cobrança e marketing, com aceite no app, opt-out pela conversa, limites de frequência e modelos recomendados de Utilidade e Marketing
- Interpretação pelo assistente das respostas aos avisos automáticos, com registro dos pedidos de negociação
- Exigência do registro do número do WhatsApp na Cloud API: número verificado sem registro fica Pendente, com orientação sobre o PIN e explicação dos erros 133xxx da Meta
- Site público e central de ajuda na raiz do domínio, com páginas de recursos, soluções e planos, busca nos artigos e leitura da sessão do app
- [App] Painel de notificações no sino do cabeçalho, com abas Importantes, Não lidas e Lidas e ícones de categoria iguais aos da página de notificações
- [App] Correção do download dos índices IPCA, INPC e IPCA-15, que era bloqueado pelo firewall do SIDRA do IBGE
- [App] Exclusão no Orvya de envelopes ODSign anulados, que saem das listas, contadores e detalhes e não voltam na conferência
- [App] Exibição do processo e do documento assinado no detalhe do envelope ODSign, junto do contato
- [App] Logotipo do escritório nos modelos em Word pela variável ${Logo_escritório}, sem impedir a geração em caso de falha na leitura do arquivo
- [App] Inscrição estadual nos modelos em Word e correção das variáveis de tratamento e grau por extenso, título de eleitor, ficha com zeros e polos das partes
- [App] Seção Outros documentos no portal do cliente para documentos fora dos processos dele, e Novidades no menu só quando há comunicado
- [App] Preferências de notificação respeitadas nos avisos em lote, com preferência própria para tarefas atrasadas e e-mail opcional, e avisos financeiros sob a preferência Financeiro
- [App] Troca da fonte Museo Sans por Outfit nos títulos e Inter no corpo, no app e nos PDFs, com cinzas da identidade sem tom azulado
- [App] Correções de campos e listagens em atividades, importação de contatos, financeiro, processos, integrações e suporte
- Configuração de produção do Docker Compose com rotação de logs, ajustes e limites de memória do Postgres, Mailpit desligado e console do MinIO sem publicação
- Atualização dos domínios públicos do site e do app para orvya.net, com ajustes no nginx e nos cabeçalhos de segurança
- Atualização da política de privacidade com o atendimento e os avisos pelo WhatsApp, aceite e recusa, a Meta como operadora e a transferência internacional
- [App] Mudança de Assinaturas eletrônicas para logo abaixo da Área de trabalho no menu, com ícone comum no lugar do símbolo do ODSign
- [App] Rótulo Teste grátis no lugar de Trial nos planos e assinaturas
- [App] Data no formato brasileiro no nome do arquivo e na descrição do PDF do cálculo
- [App] Fim do zoom automático do iPhone ao focar campos no celular
- Animação de deslize comum às gavetas e ajustes em componentes, cabeçalho, trilha de navegação, menus laterais, filtros dos relatórios e campo do Atendimento
- Documentação do atendimento pelo WhatsApp e das mensagens automáticas, com ajustes nos testes do suporte

## [1.2.1] — 13/11/2026

### Notas da revisão

[App] O escritório pode incluir seu logotipo nos modelos em Word e compartilhar documentos avulsos pelo portal. As preferências de avisos passam a incluir as mensagens do Orvya pelo WhatsApp.

A versão 1.2.1 traz o site público e a central de ajuda na raiz do domínio, com recursos, soluções, planos e artigos com busca. Também traz as mensagens automáticas pelo WhatsApp do Orvya: avisos de conta e cobrança e novidades, com aceite em Meu perfil, saída pela conversa e limites de frequência, em Super Admin › Atendimento.

Os modelos em Word passam a usar o logotipo do escritório e têm variáveis corrigidas. O portal ganha Outros documentos, os avisos em lote respeitam as preferências de notificação e a interface adota Outfit e Inter.

Há duas migrations novas. Atualize o nginx (site na raiz e sessão por CORS) e aprove na Meta os modelos recomendados antes de ligar as jornadas.

### Alterações realizadas

- Novo site público na raiz do domínio, com páginas de recursos, soluções e planos, que reconhece a sessão aberta no aplicativo
- Nova central de ajuda com artigos organizados por categoria e busca nos textos
- Novas mensagens automáticas pelo WhatsApp do Orvya em Super Admin › Atendimento › Mensagens automáticas, com chave geral, horário de envio, limites, jornadas, situação dos modelos na Meta, números de 30 dias, últimos envios e rodada imediata
- Jornadas de conta e cobrança: boas-vindas, fim do teste grátis, fatura vencendo, fatura vence hoje, fatura em atraso, aviso de suspensão, acesso suspenso e pagamento confirmado
- Jornadas de relacionamento e marketing, desligadas por padrão, para quem aceitou novidades: dicas para começar, teste encerrado, sentimos sua falta e plano anual
- [App] Aceite das mensagens automáticas em Meu perfil › Notificações e no aviso da área de trabalho, para o celular confirmado, com boas-vindas logo após ativar
- Saída das mensagens pela conversa respondendo PARAR, pelo botão do aviso, pelo assistente ou pela equipe, com registro da recusa na auditoria
- Limite diário de mensagens automáticas por número, intervalo mínimo entre mensagens de marketing, envio único por gatilho e espera enquanto a equipe atende a conversa
- [App] Botões de resposta rápida nos avisos: Já paguei, Receber por e-mail com reenvio da fatura aos e-mails de cobrança, Quero saber mais e falar com a equipe
- Assistente do Atendimento passa a entender as respostas aos avisos automáticos, a desligar avisos a pedido e a registrar pedidos de negociação de fatura em atraso
- Modelos recomendados de Utilidade e Marketing para as jornadas na integração WhatsApp
- Conversas que só têm avisos automáticos ficam fora da lista do Atendimento até a pessoa responder
- [App] Novo logotipo do escritório em Configurações › Escritório (PNG, JPG ou GIF de até 1 MB), usado no lugar de ${Logo_escritório} nos modelos em Word, sem impedir a geração quando o arquivo não pode ser lido
- [App] Novo campo de inscrição estadual no cadastro de contatos e correção das variáveis dos modelos em Word: tratamento e grau por extenso, título de eleitor, ficha com zeros e polos das partes
- [App] Nova seção Outros documentos no portal do cliente para os documentos compartilhados fora dos processos dele, e menu Novidades exibido só quando há comunicado
- [App] Preferência própria para tarefas atrasadas, com e-mail opcional, e respeito à preferência Financeiro nos avisos de fatura vencida e de honorário no êxito
- [App] Data no formato brasileiro no nome do PDF do cálculo e na descrição do documento salvo
- Troca do rótulo Trial por Teste grátis na situação dos escritórios e das assinaturas
- [App] Troca da fonte Museo Sans por Outfit nos títulos e Inter nos textos, também nos e-mails e nos PDFs, e cinzas da identidade sem o tom azulado
- Animação de deslize comum às gavetas e ajustes nos componentes compartilhados, no cabeçalho, na trilha de navegação e nos menus laterais
- [App] Correções de campos e listagens em atividades, importação de contatos, financeiro, processos, integrações e suporte
- Atualização da configuração do nginx e dos cabeçalhos de segurança para servir o site na raiz e compartilhar a sessão por CORS
- Registro das notas da versão 1.1.3 no CHANGELOG e documentação do site, dos documentos, das notificações, dos planos e do atendimento pelo WhatsApp
- Atualização dos testes automatizados das mensagens automáticas, do portal, dos modelos em Word, dos cálculos, dos contatos, das atividades e do financeiro

## [1.1.3] — 13/11/2026

### Notas da revisão

[App] Nas listagens do aplicativo, o botão Filtrar reúne os filtros e as etiquetas mostram quais estão ativos.

A versão 1.1.3 traz o Atendimento do suporte do Orvya pelo WhatsApp da plataforma (Cloud API da Meta), em Super Admin › Atendimento. A área reúne conversas, modelos de mensagem e retenção configurável. Um assistente de IA opcional, desligado por padrão, usa a chave de API da Anthropic e tem teto diário de gasto. O perfil Atendimento passa a responder às conversas.

No aplicativo e no Super Admin, os filtros das listagens viram um botão único com etiquetas, e avisos e erros ganham visual padronizado.

Há duas migrations novas. Configure o WhatsApp em Integrações › WhatsApp ou pelas variáveis WHATSAPP_*. Publique o Horizon com a nova fila orvya-support (HORIZON_SUPPORT_PROCESSES) e atualize a configuração do nginx.

### Alterações realizadas

- Novo Atendimento em Super Admin › Atendimento, para o suporte do Orvya responder pelo WhatsApp da plataforma (Cloud API da Meta), com conversas, nova conversa, envio de mídia, emojis, respostas rápidas e modelos de mensagem
- Item Atendimento no menu do Super Admin com o contador das conversas que pedem a equipe
- Nova integração WhatsApp em Integrações › WhatsApp, com conexão do número, recebimento de mensagens pela Meta, criação e sincronização de modelos e situação no resumo de integrações
- Assistente de IA opcional no Atendimento, desligado por padrão, que usa só a chave de API da Anthropic, com escolha de modelo e esforço, instruções próprias e teto diário de gasto em dólar
- Confirmação de identidade no Atendimento por código de 6 dígitos enviado ao e-mail da conta antes de mostrar dados da conta
- Ações do assistente confirmadas pela pessoa com botões: reenvio de convite, segunda via de fatura e registro de pedidos para a equipe com protocolo enviado por e-mail
- Passagem da conversa para a equipe quando a pessoa pede, quando a IA falha ou quando o teto do dia é atingido, com resposta automática e aviso à equipe por e-mail
- Descarte da resposta da IA quando a equipe assume a conversa enquanto ela escreve, e limite de respostas por hora em cada conversa
- Lembrete único após 30 minutos sem resposta da pessoa, encerramento automático do atendimento parado e pedido de nota de 1 a 5
- Ocultação automática de CPF, CNPJ, códigos, links pessoais e tokens nas respostas do assistente
- Painel do assistente com custo estimado, gasto do dia, atendimentos resolvidos sem a equipe, reaberturas e média das notas dos últimos 30 dias
- Geração da referência do produto usada pelo assistente em Revisões por IA, a partir do código do repositório
- Comando de avaliação do assistente com casos de teste, critérios objetivos e nota de um modelo juiz, sem entrar no gasto do dia
- Nova permissão de resposta no Atendimento para Super Admin e para o perfil Atendimento, que passa a responder às conversas
- Retenção configurável das conversas do Atendimento em Super Admin › Configurações
- Novos e-mails do código de identidade, do protocolo do pedido e do aviso de nova mensagem à equipe
- Aceite de números de outros países no Atendimento, com o formato do WhatsApp para celulares brasileiros
- Tabelas do Atendimento e do WhatsApp restritas à plataforma e fechadas para os escritórios
- Fila própria orvya-support no Horizon para as respostas do assistente, sem atrasar e-mails e rotinas, com pausa da manutenção e reprocessamento de falhas em todas as filas
- Unificação dos filtros das listagens em um botão único com etiquetas no aplicativo e no Super Admin
- [App] Padronização de avisos e estados de erro nos layouts, nas páginas públicas e nas telas de falha
- Isolamento das cores oficiais do Pix e das bandeiras de cartão, e uso da cor da identidade no resumo de cobranças
- Ajustes em componentes compartilhados de filtros, navegação por período e popovers, e na configuração do nginx
- Registro das notas da versão 1.1.2 no CHANGELOG e documentação do atendimento pelo WhatsApp, do Super Admin e da matriz de cobertura
- Atualização dos testes automatizados do Atendimento, do assistente, da integração WhatsApp, das permissões e do Super Admin
- [App] Os filtros das listagens ficam reunidos em um botão.
- [App] O resumo de cobranças e os meios de pagamento usam cores padronizadas.

## [1.1.2] — 12/11/2026

### Notas da revisão

[App] O escritório recebe avisos sobre o encerramento de envelopes de assinatura e pode consultar as cobranças de cada contato diretamente no cadastro.

A versão 1.1.2 permite escolher no Super Admin as funções de cada plano, com uma só regra de acesso: exceção do escritório, chave global e plano, que só retira módulos. As revisões por IA ganham área própria, e o painel deixa de mostrar indicadores e cartões informativos. "Teste grátis" substitui avaliação e trial, e renovar um teste encerrado conta os dias a partir de hoje.

Nos escritórios, envelopes ODSign finalizados avisam toda a equipe. As cobranças podem ser vinculadas a contatos e ordenadas por emissão, e a aba Atividades do processo abre em Todas. A Museo Sans passa a ser a fonte da interface, dos e-mails e dos PDFs.

Não há migration nova. O novo catálogo de planos vale só para bancos novos e os títulos padrão só para escritórios novos. Publique o engine junto, por causa das fontes dos PDFs.

### Alterações realizadas

- Escolha das funções de cada plano em Super Admin › Planos › Funções, com aviso quando o módulo está desligado para todos; o plano só retira busca de processos, publicações, fluxos de trabalho e ODSign
- Regra única de acesso aos módulos (exceção do escritório, chave global e plano) no login, no ODSign, na busca de processos e no catálogo de Funcionalidades, que passa a mostrar quando o plano retira a funcionalidade
- Nova área Revisões por IA no Super Admin, separada de Funcionalidades, com abas de alvos, histórico e repositório, e commit e envio ao GitHub em Revisões por IA › Repositório
- Remoção das faixas de indicadores, notas de rodapé e cartões apenas informativos do painel do Super Admin, com as contagens úteis levadas para as abas e os filtros
- [App] Aviso a todo o escritório quando um envelope ODSign é concluído, recusado, anulado ou expirado, uma única vez por situação, também quando a mudança chega pela conferência automática e respeitando quem desligou esses avisos
- [App] Contador de avisos de envelopes não vistos no menu, zerado ao abrir os detalhes do envelope, e ODSign no fim do menu com as cores da marca
- [App] Ações em lote na lista de envelopes e card de envelopes concluídos na Área de trabalho
- [App] Vínculo de cobranças ao cadastro de contatos, com o pagador, os contatos de mesmo CPF/CNPJ e a opção de vincular a um contato existente ou cadastrar o pagador como contato
- [App] Nova aba Cobranças no contato, com as cobranças dele em todas as contas, da emissão mais recente para a mais antiga
- [App] Escolha do contato na Efí aplicada às demais cobranças e às próximas do mesmo CPF/CNPJ, resolvendo a duplicidade, e no Asaas um único cliente por contato em cada conta
- [App] Ordenação da lista de cobranças por data de emissão
- [App] Renovação de teste grátis já encerrado com os dias contados a partir de hoje, e e-mail ao escritório informando se o teste foi estendido ou renovado
- Padronização do termo "teste grátis" no lugar de "avaliação" e "trial" em e-mails, mensagens de erro e ações do Super Admin
- Novo catálogo inicial de planos para bancos novos, com Essencial, Profissional, Business e Enterprise de orvya.net/planos, promoção válida até 30/11/2026 e plano Interno para o primeiro escritório
- [App] Profissional como plano padrão do teste grátis do cadastro
- Criação das tabelas de títulos padrão de tarefas, eventos, prazos e audiências para todo escritório novo
- [App] Adoção da Museo Sans na interface, nos e-mails e nos PDFs gerados, com a fonte servida pelo próprio Orvya no lugar de Inter e Outfit
- [App] Abertura da aba Atividades do processo na situação Todas, mantendo a situação indicada nos links que a especificam
- [App] Ajuste das menções nos comentários das atividades
- Ajustes em componentes compartilhados da interface
- Registro das notas da versão 1.1.1 no CHANGELOG
- Atualização da documentação de planos, Super Admin, revisões por IA, ODSign, Asaas, contatos, processos e identidade visual
- Atualização dos testes automatizados de planos, cobranças, ODSign, teste grátis, revisões por IA, menções e Super Admin

## [1.1.1] — 12/11/2026

### Notas da revisão

[App] A integração com o ODSign permite enviar envelopes para assinatura e acompanhar o andamento pelo Orvya. A fatura do plano pode ser paga por cartão, Pix ou boleto na mesma página.

A versão 1.1.1 traz a integração de assinatura eletrônica com o ODSign. Cada escritório conecta a própria conta por token, cria e envia envelopes, acompanha o andamento e baixa os arquivos assinados ou os guarda no Orvya. O pagamento da fatura do plano agora é feito numa página única, com cartão, Pix e boleto, sem sair do Orvya. Os dados do cartão seguem só para o Asaas.

Login, cadastro e recuperação de senha foram reorganizados em etapas. O menu lateral, os ícones e o painel do Super Admin ganharam novo visual, e o Painel deixa de mostrar os indicadores comerciais.

Há migration nova para o ODSign e ajuste na configuração do nginx. O módulo vem ligado por padrão e pode ser desligado em Funcionalidades.

### Alterações realizadas

- [App] Nova integração de assinatura eletrônica com o ODSign, com conexão da conta do escritório por token, envio de envelopes, acompanhamento do andamento e download dos arquivos
- [App] Lista de envelopes com pastas, busca, filtros por período, remetente, contato e processo, contadores e exportação em CSV
- [App] Criação de envelopes com arquivos enviados na hora ou documentos já guardados no Orvya, com destinatários, ordem de assinatura, formas de autenticação e campos posicionados
- [App] Reenvio, anulação com motivo, trilha de auditoria e vínculo do envelope a contato e processo
- [App] Arquivamento do documento assinado nos documentos do Orvya, manual ou automático na conclusão, com aviso a quem criou o envelope na conclusão ou na recusa
- Atualização dos envelopes por webhooks assinados e por conferência automática a cada 30 minutos, com importação completa ao conectar a conta
- Aba de assinaturas no contato e opção de desligar o módulo ODSign por escritório em Funcionalidades
- [App] Pagamento da fatura do plano com cartão dentro do Orvya, em página única com cartão, Pix e boleto, sem redirecionar para o Asaas
- Envio dos dados do cartão direto ao Asaas, sem gravação nem registro em log, com limite de tentativas e bloqueio enquanto uma resposta inconclusiva é verificada
- Descarte do token do cartão nos eventos recebidos por webhook do Asaas
- [App] Cadastro reorganizado em três etapas (e-mail, dados e código), com o Orvya desfocado ao fundo, e recuperação de senha no mesmo modelo
- [App] Login com e-mail e senha juntos e opções de SMS e Google abaixo do separador, e Termos e Política de Privacidade com o cabeçalho do cadastro
- [App] Novo menu lateral recolhível para 72 px, com botão no topo, preferência lembrada e ícone preenchido no item ativo
- [App] Card do teste grátis ou da assinatura pendente movido para o fim do menu e remoção do botão Contratar do cabeçalho
- [App] Interruptor de tema em formato de pílula e indicador da situação das buscas de processos no cabeçalho
- Migração dos ícones para Material Symbols Rounded embutidos, sem fonte externa, com escala padronizada de tamanhos
- Painel do Super Admin com os componentes do design system em todas as telas
- Remoção dos indicadores e cartões comerciais do Painel do Super Admin, mantendo a situação dos serviços e o cartão Sistema
- [App] Cabeçalho do portal do cliente compacto no celular, rolando com a página, e apenas o botão de voltar ao topo, sem cobrir as ações dos cartões
- Navegação dos links do design system pelo roteador da aplicação
- Atualização da configuração do nginx
- Registro das notas da versão 1.0.5 no CHANGELOG
- Atualização da documentação dos módulos de acesso, planos, Super Admin e ODSign
- Atualização dos testes automatizados de cadastro, login, checkout, ODSign, design system e Super Admin

## [1.0.5] — 11/11/2026

### Notas da revisão

[App] O login passa a oferecer um código de seis dígitos por SMS para quem tem celular confirmado. Cada código vale por dez minutos e pode ser usado uma vez.

A versão 1.0.5 troca o link de acesso enviado por e-mail pelo código de acesso por SMS. Depois de informar o e-mail, o usuário escolhe entre receber um código de seis dígitos por SMS, válido por 10 minutos e para um único acesso, ou entrar com a senha. O código vai só para o celular confirmado da conta, e trocar o número invalida o código já enviado.

Com o SMS+ desligado, a tela oferece apenas a senha ou o Google. Links antigos recebidos por e-mail deixam de abrir sessão.

Na IA do Super Admin, os textos da versão e os commits organizados pela IA usam no máximo o esforço alto e têm prazo maior, para não estourar o tempo do executor. Não há migrations nesta versão.

### Alterações realizadas

- [App] Substituição do link de acesso por e-mail pelo código de acesso de seis dígitos por SMS, válido por 10 minutos e para um único acesso
- [App] Envio do código de acesso apenas para o celular confirmado da conta, com invalidação do código já enviado quando o celular é trocado
- [App] Nova tela de login com escolha entre receber código por SMS ou acessar com senha, e reenvio do código após a contagem
- [App] Acesso apenas pela senha ou pelo Google quando o SMS+ está desligado, com aviso de acesso por código indisponível
- [App] Remoção dos links antigos de acesso do endereço da página, sem abrir sessão
- Registro do método de login por código SMS na auditoria e confirmação do e-mail apenas pelo link antigo
- Limite de esforço alto e prazo maior para os textos da versão e os commits organizados pela IA, com orientação no painel da Anthropic
- Registro das notas da versão 1.0.4 no CHANGELOG
- Atualização da documentação do módulo de acesso e dos testes automatizados para o código por SMS

## [1.0.4] — 11/11/2026

### Notas da revisão

[App] O cadastro passa a pedir o celular, e a recuperação de senha pode ser feita por código. Nos processos, o escritório pode indicar uma equipe responsável e registrar o polo de cada parte.

A versão 1.0.4 aplica a identidade visual Orvya v1.0 (cores, fontes, logos, ícones Lucide, e-mails e PDFs) e integra o SMS+ para confirmar o celular, agora obrigatório no cadastro, com recuperação de senha por código no e-mail ou SMS. O processo aceita equipe responsável e as partes guardam o polo. O gênero do usuário sai do sistema e os nomes próprios passam a ser capitalizados.

No Super Admin, as tarefas do executor rodam em processo próprio, com teto de 45 minutos, e os painéis mostram a tarefa em andamento.

Aplique as migrations de 2026_11_12 e 2026_11_13, que capitalizam os nomes existentes e removem a coluna de gênero. Com o SMS+ ligado no painel, quem ainda não confirmou o celular deverá confirmá-lo no próximo acesso.

### Alterações realizadas

- [App] Aplicação da identidade visual Orvya v1.0, com a paleta da marca (Azul Orvya, Azul Profundo, Marinho, Céu, Bruma e Grafite), tema escuro sobre Marinho, Inter nos textos e Outfit nos títulos
- Novos logo, símbolo e logo SuperAdmin (horizontal e empilhado) a partir dos arquivos oficiais, além de novos favicon, ícone do aplicativo e painel das telas públicas em Marinho
- Troca dos ícones Font Awesome por ícones Lucide em SVG e substituição das ilustrações por gênero por cenas SVG próprias, iguais para todos
- Novo padrão visual do design system, com sidebar de 260 px, controles compactos, cantos sem recorte e badges, avatares, tabelas e pesquisa no padrão da identidade, aplicado às telas do app e do Super Admin
- [App] Unificação dos campos de busca em um único componente de pesquisa
- Novo modelo base dos e-mails, com cabeçalho, destaque em Marinho com ícone por tipo de mensagem, quadro de segurança e rodapé com copyright e endereço da Orvya Digital
- [App] Logo e cores da marca nos PDFs de relatórios e cálculos
- Integração com o SMS+ em Configurações do Super Admin, com token da API, teste de conexão com saldo e webhook de status de entrega
- [App] Celular obrigatório no cadastro, inclusive pelo Google, com o código de confirmação enviado por SMS quando o SMS+ está ligado
- Confirmação do celular exigida antes de abrir o aplicativo para quem ainda não confirmou, exceto no Portal do Cliente, para administradores da plataforma e em impersonação
- [App] Confirmação e troca do celular no perfil, com pedido da senha atual para trocar um celular já confirmado e aviso por e-mail da alteração
- [App] Recuperação de senha por código de seis dígitos enviado por e-mail ou SMS na tela de recuperação, com limite de tentativas e intervalo de um minuto entre envios
- [App] Bloqueio do cadastro com e-mail que tem convite pendente quando a confirmação é por SMS, com orientação para usar o link do convite
- [App] Equipe responsável no processo, cujos membros veem e editam o processo, recebem avisos e aparecem nos painéis, com contagem por equipe no painel estratégico
- [App] Registro do polo das partes do processo (ativo, passivo ou terceiro), vindo da busca no tribunal ou escolhido no cadastro
- [App] Capitalização dos nomes próprios, inclusive com acentos, nos dados existentes e nos novos registros
- Remoção do gênero do usuário do perfil, do cadastro, do convite, do login com Google e da instalação, com descarte do valor enviado por telas antigas
- Execução de cada tarefa do Super Admin em processo próprio no executor, uma por vez e com limite de 45 minutos, com encerramento como falha da tarefa interrompida
- Exibição da tarefa em andamento nos painéis da Anthropic e do GitHub e suspensão da leitura automática do repositório enquanto outra operação roda
- Correção da falha no commit causada por leituras simultâneas do repositório, que deixam de travar o índice do Git
- Inclusão do design system como alvo das revisões por IA, para consolidar componentes duplicados e padronizar as telas
- Inclusão do CHANGELOG, do guia de identidade visual e dos arquivos da marca na documentação
- Atualização dos testes automatizados e de contrato visual para os novos fluxos e o novo padrão visual
- [App] O perfil, o cadastro e os convites deixam de pedir o gênero da pessoa.

## [1.0.3] — 11/11/2026

### Notas da revisão

[App] As publicações passam a indicar falhas de captura e a sugerir o processo de mesmo número. A assinatura própria, os certificados A1, o WhatsApp do escritório e as intimações eletrônicas foram descontinuados nesta versão.

A versão 1.0.3 descontinua a assinatura digital, os certificados A1, o WhatsApp e as intimações eletrônicas. Ela também reformula o Super Admin em nove áreas, com troca de versão, dados da VPS e recursos do servidor ao vivo. Em publicações, a captura mostra falhas por pesquisa, sugere o processo de mesmo número e inclui os tribunais superiores no DJEN.

Os dados removidos ficam arquivados. Cada escritório afetado recebe um aviso com 90 dias para pedir a exportação. A Política de Privacidade e os Termos de Uso foram atualizados.

Na publicação, aplique as migrations 2026_11_11_100000 e 2026_11_11_110000 e instale os agentes do servidor (scripts/install-host-agents.sh). Com SMTP_HOST vazio, o e-mail usa o provedor configurado no painel.

### Alterações realizadas

- [App] Remoção da assinatura digital de documentos, dos certificados A1 do escritório, da integração com WhatsApp e das intimações eletrônicas, com os dados arquivados e a via assinada mantida como documento
- [App] Aviso único aos administradores dos escritórios afetados, por e-mail e notificação, com prazo de 90 dias para pedir a exportação dos dados arquivados
- [App] Inclusão dos dados arquivados, PDFs e fotos na exportação completa do escritório, sem os arquivos de certificado A1, e bloqueio do expurgo definitivo enquanto houver aviso pendente ou prazo em curso
- [App] Atualização da Política de Privacidade e dos Termos de Uso, versão 2026-11-10, com os recursos descontinuados, o canal do encarregado e os contatos institucionais
- Reformulação do Super Admin em nove áreas, com redirecionamento das URLs antigas e retirada das telas Ops, terminal do engine e página de banco
- Novas listas no Super Admin com indicadores, filtros, abas, paginação e gavetas, além de avisos no canto inferior esquerdo, central de integrações, catálogo de funcionalidades e ações em lote
- Troca de versão pelo Super Admin com build, recriação dos contêineres, atualização do CHANGELOG, volta à versão anterior em caso de falha, histórico, log ao vivo, cancelamento e textos gerados por IA
- Execução das ações de servidor por agentes instalados na VPS, que atendem aos pedidos do sistema
- Revisões por IA com a API da Anthropic ou o Claude Code, verificações isoladas em contêiner, guarda dos originais e do diff, e operações de Git de escrita só por ação explícita
- Commit e envio ao GitHub sempre visíveis no Super Admin, com o motivo quando indisponíveis
- Detalhes da VPS e alteração do nome do host e do DNS em Configurações › Servidor, com backup e reversão
- Painel com vCPUs, memória, disco e tráfego ao vivo, ações de limpar cache, reiniciar workers e reprocessar tarefas com falha, e lista dos últimos erros
- [App] Registro e exibição das falhas de captura de publicações por pesquisa, com aviso e selo "Falha na captura"
- [App] Sugestão do processo com o mesmo número na publicação recebida quando não há vínculo automático
- [App] Inclusão dos tribunais superiores na abrangência por estado do DJEN
- Remoção dos destinatários inativos ao salvar a pesquisa de publicação e trava do limite de nomes de publicação contra pedidos simultâneos
- Encerramento das conexões em tempo real durante a manutenção de banco, sem entrega de eventos e com reconexão automática ao final
- Recusa de uploads com arquivo em campo não esperado ou acima da quantidade permitida, em vez de ignorá-los
- [App] Correção da prévia do checkout com preço negociado fora do catálogo, que passa a pedir outro ciclo em vez de dar erro interno
- [App] Correção das dicas e do onboarding sem escritório ativo, que passam a pedir a seleção de um escritório em vez de dar erro interno
- [App] Correção da coluna "Provisão (%)" na exportação de valores, que fica vazia quando não há percentual
- SMTP configurável, com desativação do Mailpit quando SMTP_HOST está vazio e provedor real definido pelo painel
- Modelos de proxy HTTPS do nginx para os domínios app e admin e opção de recarga do frontend em produção com conexão segura
- Ajuste do peso da unidade nos cards de recursos do sistema
- Ajustes de estilo e análise estática do backend, verificações de CI, testes mais estáveis e documentação da revisão funcional e do monitoramento atualizadas
