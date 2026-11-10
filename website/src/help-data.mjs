import { supportHelpArticles } from './help-support.mjs';
import { additionalHelpArticles, helpEnhancements } from './help-guides.mjs';
export { helpJourneys } from './help-guides.mjs';
// Instruções baseadas nos módulos de apps/web/src/modules.
// As imagens são reproduzíveis com node e2e/capture-help.mjs.
export const helpCategories = [
  {id:'assinatura',title:'Planos e assinatura',icon:'paid',description:'Escolha um plano, confira faturas e gerencie a renovação.'},
  { id:'primeiros-passos', title:'Primeiros passos', icon:'grid', description:'Conheça seu ambiente e cadastre seus contatos.' },
  { id:'processos', title:'Processos e publicações', icon:'folder', description:'Cadastre casos, pesquise processos e trate publicações.' },
  { id:'agenda', title:'Agenda e atividades', icon:'calendar', description:'Organize tarefas, compromissos e responsáveis.' },
  { id:'documentos', title:'Documentos e assinaturas', icon:'sign', description:'Guarde arquivos e prepare envios para assinatura.' },
  { id:'gestao', title:'Atendimentos e CRM', icon:'people', description:'Mantenha o histórico de conversas e acompanhe as etapas da equipe.' },
  { id:'financeiro', title:'Financeiro', icon:'chart', description:'Configure contas e registre entradas, despesas e recebimentos.' },
  { id:'conta', title:'Conta e equipe', icon:'settings', description:'Gerencie usuários, permissões, senha e notificações.' },
  { id:'calculos', title:'Cálculos', icon:'insights', description:'Prepare um cálculo e consulte a memória dos valores.' },
];

const originalHelpArticles = [
  {
    slug:'conhecer-area-de-trabalho', category:'primeiros-passos', title:'Conhecer a Área de trabalho',
    description:'Encontre compromissos, atalhos e os próximos passos da sua rotina.',
    keywords:'início painel dashboard resumo navegar começar atividades indicadores', image:'area-de-trabalho',
    caption:'Área de trabalho: resumo da operação, calendário e lista de atividades.',
    appPath:'/app/workspace', before:'Entre no aplicativo com sua conta e selecione o escritório em que deseja trabalhar.',
    steps:[
      'No menu lateral, abra <strong>Área de trabalho</strong>. Os cartões reúnem compromissos, processos e assinaturas do escritório conforme o seu acesso.',
      'Clique em um indicador para abrir a lista correspondente já filtrada. Por exemplo, <strong>Atrasados</strong> abre as atividades vencidas.',
      'Use o calendário lateral para escolher uma data ou clique em <strong>Mostrar agenda completa</strong> para abrir a Agenda.',
      'Em <strong>Adicionar atividade</strong>, escolha tarefa, evento, prazo ou audiência. Preencha o formulário e salve para criar a atividade.',
      'Use a pesquisa no topo para procurar contatos, processos e atividades. Selecione um resultado para abrir seu registro.',
    ],
    result:'Você consegue partir do resumo para a lista ou o registro que precisa consultar, sem refazer a busca.',
    note:'Os indicadores seguem as permissões da sua conta. Um módulo ausente no menu pode depender do plano ou do acesso concedido pelo administrador.',
    related:['criar-tarefa','usar-agenda','cadastrar-contato'],
  },
  {
    slug:'cadastrar-contato', category:'primeiros-passos', title:'Cadastrar um contato ou cliente',
    description:'Crie o cadastro de uma pessoa ou empresa e identifique quem é cliente.',
    keywords:'pessoa física jurídica empresa telefone email endereço CPF CNPJ', image:'adicionar-contato',
    caption:'Formulário de contato: identificação, indicação de cliente e dados complementares.',
    appPath:'/app/contacts', before:'Tenha os dados de identificação da pessoa ou empresa. Confira se o contato já existe na busca de Contatos.',
    steps:[
      'Abra <strong>Contatos</strong> no menu lateral e clique em <strong>Adicionar</strong>.',
      'Escolha pessoa física ou jurídica e preencha o nome. Os campos de identificação mudam conforme o tipo escolhido.',
      'Em <strong>Perfil</strong>, escolha <strong>Cliente</strong> se essa pessoa ou empresa for cliente do escritório. Um contato também pode representar outro envolvido no caso.',
      'Inclua telefone, e-mail e os demais dados disponíveis. Ao adicionar uma linha de endereço ou outro grupo, preencha os campos obrigatórios dessa linha.',
      'Clique em <strong>Salvar</strong>. Se algum campo for apontado, corrija-o e salve novamente.',
    ],
    result:'O contato passa a estar disponível para seleção nos processos, atendimentos e demais registros relacionados.',
    note:'Cadastrar um contato não cria automaticamente um processo nem concede acesso ao portal do cliente.',
    related:['cadastrar-processo','registrar-atendimento'],
  },
  {
    slug:'cadastrar-processo', category:'processos', title:'Cadastrar um processo',
    description:'Vincule o cliente, os envolvidos e os dados do caso em um único registro.',
    keywords:'judicial consultivo administrativo ficha partes autor réu CNJ manual', image:'adicionar-processo',
    caption:'Cadastro de processo com cliente, qualificação e dados processuais.',
    appPath:'/app/matters/new?type=LAWSUIT', before:'Cadastre o cliente em Contatos ou utilize a opção de adicionar contato quando ela estiver disponível na seleção.',
    steps:[
      'Abra <strong>Processos</strong> e use a opção de adicionar processo. Escolha o tipo de registro adequado ao caso.',
      'Selecione o <strong>Cliente</strong> e sua <strong>Qualificação</strong>. Ao digitar em um campo de busca, escolha uma opção da lista para confirmar o vínculo.',
      'Preencha os outros envolvidos e suas qualificações. Revise linhas preenchidas parcialmente: uma qualificação sem o nome do envolvido impede salvar.',
      'Complete os dados processuais, o responsável e as opções de acesso aplicáveis. O título é montado a partir das partes; a ficha é atribuída ao salvar.',
      'Clique em <strong>Salvar</strong>. Na página do processo, consulte <strong>Visão geral</strong>, <strong>Andamentos</strong> e <strong>Atividades</strong>.',
    ],
    result:'O caso fica registrado com suas partes. No detalhe, o botão de adicionar ao processo permite criar registros já vinculados, como tarefas e documentos.',
    note:'O cadastro manual do processo, por si só, não ativa o monitoramento automático. Pesquisas e monitoramentos têm configuração e limites próprios.',
    related:['buscar-processos','criar-tarefa','adicionar-documento'],
  },
  {
    slug:'buscar-processos', category:'processos', title:'Buscar processos pelo número CNJ',
    description:'Inicie a pesquisa e acompanhe o processamento em segundo plano.',
    keywords:'busca automática tribunal órgão OAB lote resultados monitoramento vagas', image:'busca-processual',
    caption:'Busca pelo número CNJ e painel de vagas de monitoramento.',
    appPath:'/app/lawsuit-search/new', before:'O recurso de busca automática precisa estar habilitado para o escritório. Tenha o número CNJ completo.',
    steps:[
      'No topo do aplicativo, escolha <strong>Adicionar → Processo busca automática</strong>. Na página de busca, selecione <strong>Pelo número CNJ</strong>.',
      'Digite ou cole até <strong>40 números CNJ</strong>, separados por vírgula. Confira os números que o formulário indicar como inválidos.',
      'Acione a busca e aguarde a confirmação de que ela foi iniciada. A pesquisa continua em segundo plano; você pode sair da página.',
      'No topo do aplicativo, abra <strong>Resultados de buscas</strong> para acompanhar a situação e consultar os resultados retornados pelas fontes. No celular, essa opção fica em <strong>Ferramentas</strong>.',
      'No resultado, revise as informações antes de usar as ações disponíveis para adicionar ou acompanhar o processo.',
    ],
    result:'A pesquisa fica disponível na lista de resultados, com a situação de processamento e os dados obtidos.',
    note:'Pesquisar não consome vagas de monitoramento. A capacidade considera os processos monitorados; disponibilidade de fontes e modalidades pode variar.',
    related:['cadastrar-processo','tratar-publicacoes'],
  },
  {
    slug:'tratar-publicacoes', category:'processos', title:'Consultar e tratar publicações',
    description:'Revise as publicações recebidas e transforme providências em atividades.',
    keywords:'diário intimação recebidas concluídas dispensadas importar prazos', image:'publicacoes',
    caption:'Publicações organizadas em Recebidas, Concluídas e Dispensadas.',
    appPath:'/app/publications', before:'Para receber publicações automaticamente, o escritório precisa de plano com nomes de pesquisa e configuração do serviço. A importação manual é uma alternativa disponível no módulo.',
    steps:[
      'Abra <strong>Publicações</strong> e escolha a aba <strong>Recebidas</strong>.',
      'Filtre o período ou pesquise pelo conteúdo, diário ou número CNJ para localizar o item.',
      'Leia a publicação e confira o processo relacionado antes de definir a providência.',
      'Selecione as publicações desejadas e abra <strong>Ações → Adicionar atividades</strong> para cadastrar as providências. Revise os campos de cada atividade e o processo vinculado. Clique em <strong>Salvar e concluir</strong> para criar as atividades e concluir a publicação.',
      'Para concluir sem criar atividades, use <strong>Concluir</strong> quando terminar o tratamento ou <strong>Dispensar</strong> quando não houver providência. Consulte depois nas abas correspondentes.',
    ],
    result:'Os itens tratados saem de Recebidas e podem ser consultados em Concluídas ou Dispensadas.',
    note:'Concluir uma publicação registra o tratamento da publicação. Confira separadamente a conclusão das atividades criadas a partir dela.',
    related:['criar-tarefa','usar-agenda','buscar-processos'],
  },
  {
    slug:'criar-tarefa', category:'agenda', title:'Criar uma tarefa e definir o responsável',
    description:'Organize o que precisa ser feito, em qual lista e por quem.',
    keywords:'atividade prazo audiência evento data lista prioridade responsável equipe', image:'adicionar-tarefa',
    caption:'Tarefa com descrição, data, lista, vínculo e responsável.',
    appPath:'/app/workspace', before:'Escolha quem será responsável. Você precisa ter permissão para criar esse tipo de atividade.',
    steps:[
      'Na <strong>Área de trabalho</strong>, clique em <strong>Adicionar atividade → Tarefa</strong>.',
      'Selecione o <strong>Título da tarefa</strong> e escolha a <strong>Lista de tarefas</strong>. Use <strong>Criar nova lista</strong> se precisar de outra organização.',
      'Informe a <strong>Data</strong> se a tarefa precisar aparecer na Agenda. Sem data, ela fica apenas na lista de tarefas.',
      'Selecione o <strong>Responsável</strong>, a prioridade e, se necessário, um <strong>Processo ou atendimento</strong>. Use a lista de sugestões para confirmar a seleção.',
      'Inclua outras pessoas e informações complementares quando necessário. Clique em <strong>Salvar</strong>.',
    ],
    result:'A tarefa fica registrada na lista escolhida. Quando houver data, ela também pode ser consultada na Agenda.',
    note:'Tarefa, evento, prazo e audiência têm formulários próprios. Para registrar um prazo ou uma audiência, escolha esse tipo em Adicionar atividade.',
    related:['usar-agenda','organizar-crm','cadastrar-processo'],
  },
  {
    slug:'usar-agenda', category:'agenda', title:'Consultar e filtrar a Agenda',
    description:'Encontre os compromissos por data, pessoas, tipo e situação.',
    keywords:'calendário dia semana mês lista hoje filtros vencidas concluídas exportar', image:'agenda',
    caption:'Agenda na visão semanal, com navegação de datas e filtros de atividades.',
    appPath:'/app/calendar', before:'As atividades precisam ter sido cadastradas. Uma tarefa sem data permanece na lista e não aparece na Agenda.',
    steps:[
      'Abra <strong>Agenda</strong> no menu lateral. Escolha uma visão como <strong>Semana</strong> ou <strong>Lista</strong>.',
      'Use <strong>Anterior</strong> e <strong>Próximo</strong> para mudar o período. Clique em <strong>Hoje</strong> para voltar à data atual.',
      'No filtro de pessoas, selecione quem deseja consultar e as relações consideradas, como responsável, envolvidos ou quem criou. Clique em <strong>Aplicar</strong>.',
      'No filtro de atividades, ajuste os tipos e a situação. Clique em <strong>Aplicar</strong> para atualizar a visão.',
      'Clique em uma atividade para consultar seus detalhes. No menu de mais ações, use <strong>Exportar planilha</strong> se precisar da lista em XLSX.',
    ],
    result:'A Agenda exibe as atividades que atendem à combinação de período, pessoas, tipos e situação escolhidos.',
    note:'Se uma atividade não aparecer, revise os filtros e a data do cadastro. Os filtros são combinados; uma seleção pode excluir o item da visão atual.',
    related:['criar-tarefa','conhecer-area-de-trabalho'],
  },
  {
    slug:'adicionar-documento', category:'documentos', title:'Adicionar um arquivo aos Documentos',
    description:'Carregue o arquivo e relacione-o ao contexto do trabalho.',
    keywords:'upload anexar arquivo pasta cliente processo responsável modelo', image:'adicionar-documento',
    caption:'Envio de arquivo com descrição e campos de vínculo do documento.',
    appPath:'/app/documents/new', before:'Tenha o arquivo no seu dispositivo e confira o espaço disponível no plano do escritório.',
    steps:[
      'Abra <strong>Documentos</strong> e escolha <strong>Novo documento → Documento (arquivo)</strong>.',
      'Arraste o arquivo para a área de envio ou clique nela para selecionar no dispositivo.',
      'Preencha a descrição e os campos obrigatórios indicados no formulário.',
      'Quando necessário, selecione o cliente, o processo e o responsável nos campos de vínculo disponíveis.',
      'Clique em <strong>Salvar</strong> e aguarde o término do envio antes de fechar a janela. Consulte o arquivo na lista de Documentos.',
    ],
    result:'O arquivo fica registrado em Documentos com os vínculos informados no cadastro.',
    note:'Carregar um arquivo apenas o registra no aplicativo. Para coletar assinaturas, prepare um envio no módulo Assinatura digital.',
    related:['enviar-para-assinatura','cadastrar-processo'],
  },
  {
    slug:'enviar-para-assinatura', category:'documentos', title:'Preparar um envio para assinatura',
    description:'Escolha os documentos, cadastre os signatários e revise o envio.',
    keywords:'assinatura digital envelope signatário email link token ordem documentos', image:'assinaturas',
    caption:'Novo envio: documentos, signatários e revisão antes de enviar.',
    appPath:'/app/assinaturas/nova', before:'Tenha os documentos e os dados das pessoas que vão assinar. O envio por e-mail depende do serviço de e-mail configurado no ambiente.',
    steps:[
      'Abra <strong>Assinatura digital</strong> e clique em <strong>Enviar documento</strong> (com a lista vazia, <strong>Adicionar envelope</strong>). Adicione até 5 arquivos ou escolha documentos já registrados no Orvya.',
      'Em <strong>Signatários</strong>, adicione cada pessoa e confira o nome e o e-mail. Em <strong>Envio via</strong>, escolha link manual ou e-mail.',
      'Configure as verificações necessárias. Se habilitar token por e-mail, confira se o signatário poderá acessar a caixa de entrada informada.',
      'Se as pessoas precisarem assinar em sequência, marque <strong>Definir ordem de assinatura</strong> e organize os grupos. Revise a mensagem e a data limite.',
      'Confira <strong>Revise seu envio</strong> e envie. Quando usar link manual, copie o link individual de cada signatário após o envio e compartilhe com a pessoa correspondente.',
    ],
    result:'O envio fica disponível para acompanhar quem ainda precisa assinar e a situação do documento.',
    note:'Salvar a preparação e enviar para assinatura são etapas diferentes. Confirme a situação do envio e eventuais falhas de entrega no detalhe.',
    related:['adicionar-documento','conhecer-area-de-trabalho'],
  },
  {
    slug:'registrar-saida-financeira', category:'gestao', title:'Registrar uma saída no Financeiro',
    description:'Cadastre uma despesa a pagar ou já paga na conta correta.',
    keywords:'despesa lançamento conta pagar paga vencimento classificação centro custo honorários', image:'adicionar-saida',
    caption:'Saída financeira com situação, vencimento, valor, classificação e conta.',
    appPath:'/app/financial/entries', before:'Sua conta precisa de permissão de acesso ao Financeiro. Cadastre uma conta financeira e uma classificação nas Configurações do módulo.',
    steps:[
      'Abra <strong>Financeiro → Lançamentos</strong>. Clique em <strong>Adicionar → Saída</strong>.',
      'Escolha <strong>A pagar</strong> para uma obrigação em aberto ou <strong>Paga</strong> para registrar um pagamento realizado.',
      'Informe o <strong>Vencimento</strong>. Para uma saída paga, revise também a data em <strong>Paga em</strong>.',
      'Preencha tipo, favorecido em <strong>Paga para</strong>, descrição, valor, <strong>Classificação</strong> e <strong>Conta</strong>. Associe o processo e centro de custo quando aplicável.',
      'Clique em <strong>Salvar</strong>. Na lista, confira o valor, a conta e a situação do lançamento.',
    ],
    result:'A despesa fica registrada como pendente ou paga, conforme a opção selecionada.',
    note:'Salvar um lançamento registra a informação no Orvya. Essa ação não executa uma transferência bancária nem paga uma conta no banco.',
    related:['cadastrar-contato','conhecer-area-de-trabalho'],
  },
  {
    slug:'registrar-atendimento', category:'gestao', title:'Registrar um atendimento',
    description:'Guarde o assunto e o primeiro registro da conversa com o cliente.',
    keywords:'cliente reunião conversa histórico consulta relacionamento anotações', image:'adicionar-atendimento',
    caption:'Novo atendimento com clientes, assunto, processo e primeiro registro.',
    appPath:'/app/consultations', before:'Tenha o contato cadastrado para selecioná-lo no campo de clientes.',
    steps:[
      'No botão <strong>Adicionar</strong> no topo do aplicativo, escolha <strong>Atendimento</strong> para abrir o cadastro.',
      'Em <strong>Clientes</strong>, pesquise e selecione as pessoas ou empresas atendidas. É possível incluir mais de um contato.',
      'Preencha o <strong>Assunto</strong> para identificar a conversa na lista.',
      'Se houver um caso relacionado, selecione o <strong>Processo</strong>.',
      'Escreva o <strong>1º Registro do atendimento</strong> e clique em <strong>Salvar</strong>. Abra o atendimento para consultar o histórico.',
    ],
    result:'O atendimento reúne os clientes, o assunto e o registro inicial, com o vínculo ao processo quando informado.',
    note:'O primeiro registro é obrigatório ao criar o atendimento. Selecionar um processo vincula a conversa a um caso já existente.',
    related:['cadastrar-contato','cadastrar-processo','criar-tarefa'],
  },
  {
    slug:'organizar-crm', category:'gestao', title:'Organizar atividades em um quadro CRM',
    description:'Crie colunas para acompanhar as etapas das atividades da equipe.',
    keywords:'kanban quadro cartão coluna etapas arrastar concluir fluxo', image:'crm',
    caption:'Criação de quadro CRM com nome, posição das colunas e regra de conclusão.',
    appPath:'/app/crm', before:'O CRM precisa estar habilitado e sua conta deve ter permissão de edição.',
    steps:[
      'Abra <strong>CRM</strong>. No primeiro acesso, clique em <strong>Novo quadro CRM</strong>; se já houver um quadro, abra <strong>Adicionar atividade → Novo quadro CRM</strong> para criar outro.',
      'Preencha o <strong>Nome do quadro CRM</strong>. Defina a posição e o nome de cada coluna para representar as etapas do trabalho.',
      'Marque <strong>Conclui a atividade</strong> somente nas colunas que devem finalizar os cartões. Clique em <strong>Salvar</strong>.',
      'Use <strong>Adicionar atividade</strong> no quadro ou selecione o quadro e a coluna no formulário de uma atividade.',
      'Arraste os cartões entre as colunas conforme o trabalho avança. Use os filtros de responsáveis e tipos para reduzir a visão.',
    ],
    result:'As atividades aparecem como cartões nas etapas configuradas. A regra da coluna define se a movimentação conclui a atividade.',
    note:'O quadro CRM organiza atividades. Criar um quadro não cadastra automaticamente contatos, atendimentos ou processos.',
    related:['criar-tarefa','registrar-atendimento'],
  },
  {
    slug:'criar-calculo', category:'calculos', title:'Criar um cálculo de débitos',
    description:'Informe os critérios, adicione as parcelas e consulte a memória de cálculo.',
    keywords:'índices correção juros multa parcelas pagamentos custas rascunho memória', image:'calculos',
    caption:'Novo cálculo com data de atualização, índice de correção e critérios de juros.',
    appPath:'/app/calculos/novo', before:'Defina os critérios que deseja aplicar e tenha os valores e as datas das parcelas. O aplicativo aplica as opções informadas no formulário.',
    steps:[
      'Abra <strong>Cálculos</strong> e clique em <strong>Novo cálculo</strong> (com a lista vazia, <strong>Adicionar cálculo</strong>). Informe a descrição e a data em <strong>Atualizar até</strong>.',
      'Selecione o <strong>Índice de correção</strong> disponível e revise as opções de deflação. Vincule uma pessoa ou processo se necessário.',
      'Configure juros e, quando aplicável, multas, honorários e ajustes. Confira cada opção antes de calcular.',
      'Em <strong>Parcelas, pagamentos e custas</strong>, preencha as datas, valores e tipos dos itens que compõem o cálculo.',
      'Use <strong>Salvar rascunho</strong> para continuar depois ou <strong>Salvar e calcular</strong> para executar e abrir a memória de cálculo.',
    ],
    result:'A memória apresenta o cálculo produzido com os valores e critérios cadastrados.',
    note:'A disponibilidade dos índices depende dos dados carregados no ambiente. Confira os critérios e a cobertura do índice antes de utilizar o resultado.',
    related:['cadastrar-processo','registrar-saida-financeira'],
  },
];

export const helpArticles = [...originalHelpArticles.map(article => ({ ...article, ...helpEnhancements[article.slug] })), ...additionalHelpArticles, ...supportHelpArticles];

export function helpStages(article) {
  let start = 0;
  return article.stages.map(stage => {
    const section = { ...stage, start: start + 1, steps: article.steps.slice(start, stage.end) };
    start = stage.end;
    return section;
  });
}

export function helpSearchText(article) {
  return [article.title, article.description, article.keywords, article.before, ...article.steps,
    ...article.stages.flatMap(stage => [stage.title, stage.caption]),
    ...article.questions.flatMap(item => [item.question, item.answer]), article.result, article.note]
    .join(' ').replace(/<[^>]*>/g, '');
}
