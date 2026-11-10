export const features = [
  {
    slug:'processos', icon:'folder', group:'processual', label:'Processos e publicações',
    title:'Todo o contexto para conduzir cada caso.',
    description:'Reúna partes, documentos, atividades e histórico do processo para consultar as informações do caso com mais clareza.',
    outcome:'Conecte o acompanhamento processual às providências do escritório.',
    keywords:'processos publicações tribunais busca judicial CNJ partes movimentações',
    benefits:[
      ['Informações reunidas por processo','Consulte partes, responsáveis e documentos relacionados ao caso, sem reconstruir o contexto a cada consulta.'],
      ['Atividades próximas do caso','Relacione prazos e tarefas ao processo para orientar o próximo passo de quem executa o trabalho.'],
      ['Histórico para dar continuidade','Mantenha os registros do processo organizados para que o acompanhamento tenha continuidade entre as pessoas da equipe.'],
      ['Buscas e publicações','Utilize os serviços configurados no seu ambiente. Fontes, cobertura e limites devem ser confirmados para a sua atuação.']
    ],
    steps:['Organize as partes e os dados do caso.','Relacione documentos, responsáveis e atividades.','Acompanhe o histórico e as próximas providências.'],
    related:['agenda','documentos']
  },
  {
    slug:'agenda', icon:'calendar', group:'produtividade', label:'Agenda e atividades',
    title:'Prioridades claras. Responsabilidades definidas.',
    description:'Organize prazos, audiências, compromissos e tarefas em uma agenda compartilhada, com responsáveis e contexto para a equipe.',
    outcome:'Dê clareza ao que precisa acontecer, quando e por quem.',
    keywords:'agenda prazos tarefas audiências compromissos lembretes produtividade workflows',
    benefits:[
      ['A rotina na perspectiva certa','Alterne entre as visões da agenda para planejar a semana ou se concentrar nas atividades do dia.'],
      ['Responsabilidade definida','Associe responsáveis e prioridades para que cada pessoa saiba o que precisa conduzir.'],
      ['Atividades com contexto','Relacione tarefas aos processos e mantenha as informações relevantes próximas da execução.'],
      ['Continuidade nas rotinas','Use lembretes e modelos de atividades para organizar etapas que se repetem no escritório.']
    ],
    steps:['Planeje as atividades e os compromissos.','Defina responsáveis, prioridades e lembretes.','Acompanhe a execução ao longo da rotina.'],
    related:['processos','crm']
  },
  {
    slug:'financeiro', icon:'chart', group:'gestao', label:'Financeiro e honorários',
    title:'Mais clareza sobre a gestão financeira.',
    description:'Acompanhe receitas, despesas, contratos e cobranças com informações organizadas para cuidar da operação do escritório.',
    outcome:'Aproxime a prestação do serviço da gestão dos honorários.',
    keywords:'financeiro honorários receitas despesas contratos cobranças recebimentos pagamentos',
    benefits:[
      ['Receitas e despesas organizadas','Registre os lançamentos para acompanhar as movimentações e os compromissos financeiros.'],
      ['Contratos e honorários','Mantenha as condições contratadas organizadas e relacionadas ao trabalho do escritório.'],
      ['Acompanhamento das cobranças','Consulte as cobranças e os recebimentos para identificar o que precisa de atenção.'],
      ['Informação para a gestão','Use relatórios e indicadores para analisar os registros financeiros da operação.']
    ],
    steps:['Organize os contratos e os lançamentos.','Acompanhe cobranças e recebimentos.','Consulte relatórios para apoiar suas decisões.'],
    related:['inteligencia','crm']
  },
  {
    slug:'documentos', icon:'sign', group:'produtividade', label:'Documentos e assinaturas',
    title:'Da organização dos arquivos à assinatura.',
    description:'Mantenha documentos vinculados ao trabalho e acompanhe as etapas de assinatura em um fluxo com participantes e evidências.',
    outcome:'Dê continuidade ao documento sem perder o contexto do caso.',
    keywords:'documentos arquivos assinatura digital eletrônica envelopes PDF participantes evidências',
    benefits:[
      ['Arquivos no contexto do trabalho','Organize documentos e seus vínculos com processos e contatos para facilitar a consulta.'],
      ['Participantes e etapas definidos','Estruture os envelopes, a ordem dos participantes e os campos de assinatura do documento.'],
      ['Acompanhamento do envio à conclusão','Consulte o status dos envelopes para identificar as etapas ainda pendentes.'],
      ['Evidências para conferência','Acesse os artefatos e os mecanismos de verificação previstos no fluxo de assinatura do ambiente.']
    ],
    steps:['Organize o documento e seus vínculos.','Defina os participantes e os campos de assinatura.','Acompanhe as etapas e consulte os artefatos finais.'],
    related:['processos','crm']
  },
  {
    slug:'crm', icon:'people', group:'gestao', label:'CRM e relacionamento',
    title:'Relacionamentos com histórico e continuidade.',
    description:'Centralize contatos e atendimentos, organize as etapas do relacionamento e compartilhe o contexto necessário com a equipe.',
    outcome:'Conecte a primeira conversa ao acompanhamento do trabalho.',
    keywords:'CRM contatos clientes atendimento relacionamento kanban portal cliente equipe',
    benefits:[
      ['Contatos com histórico','Reúna as informações da relação para consultar o contexto de cada contato.'],
      ['Atendimentos organizados','Mantenha os registros e o encaminhamento do atendimento próximos das pessoas responsáveis.'],
      ['Etapas de relacionamento visíveis','Utilize quadros de CRM para organizar o trabalho e acompanhar a continuidade das conversas.'],
      ['Informações para o cliente','Conte com o portal do cliente conforme os recursos do plano e a configuração do escritório.']
    ],
    steps:['Cadastre o contato e registre o atendimento.','Organize as etapas e os responsáveis.','Dê continuidade à relação com o histórico disponível.'],
    related:['agenda','documentos']
  },
  {
    slug:'inteligencia', icon:'insights', group:'processual', label:'Indicadores e cálculos',
    title:'Uma visão mais clara da operação.',
    description:'Acompanhe atividades e indicadores, consulte relatórios e utilize as ferramentas de cálculos jurídicos do escritório.',
    outcome:'Transforme os registros da rotina em informação para a gestão.',
    keywords:'indicadores relatórios estatísticas cálculos jurídicos produtividade gestão',
    benefits:[
      ['Visão das prioridades','Consulte o painel de atividades para localizar o trabalho que merece atenção.'],
      ['Indicadores da operação','Acompanhe os registros e as estatísticas disponíveis para analisar a rotina do escritório.'],
      ['Perspectiva pessoal e da equipe','Consulte as informações de acordo com a responsabilidade e o acesso de cada pessoa.'],
      ['Ferramentas de cálculos','Utilize o módulo de cálculos jurídicos como parte das atividades do escritório.']
    ],
    steps:['Mantenha os registros da operação organizados.','Consulte os indicadores e relatórios disponíveis.','Use o contexto para orientar o acompanhamento do trabalho.'],
    related:['financeiro','agenda']
  }
];

export const groups = [
  {id:'todos',label:'Todos os recursos',description:'Conheça as áreas que conectam a rotina jurídica à gestão do escritório.'},
  {id:'processual',label:'Gestão jurídica',description:'Informações dos casos, acompanhamento e ferramentas para a atuação jurídica.'},
  {id:'produtividade',label:'Produtividade',description:'Atividades, documentos e etapas organizados para dar continuidade ao trabalho.'},
  {id:'gestao',label:'Gestão do escritório',description:'Relacionamento com clientes e informação financeira para conduzir a operação.'}
];

export const audiences = [
  {id:'individual',anchor:'01',label:'Advocacia individual',icon:'person',title:'Uma base organizada para quem conduz cada detalhe.',description:'Reúna os registros dos casos, os compromissos e os documentos em uma rotina de gestão mais clara.',items:['Consulte processos e contatos com contexto.','Organize compromissos e próximas providências.','Mantenha os documentos vinculados ao trabalho.'],recommended:['processos','agenda','documentos']},
  {id:'crescimento',anchor:'02',label:'Escritórios em crescimento',icon:'people',title:'Mais contexto para uma equipe que cresce.',description:'Distribua responsabilidades e aproxime as informações de quem precisa dar continuidade ao atendimento e aos casos.',items:['Defina responsáveis e prioridades.','Organize os atendimentos e o relacionamento.','Acompanhe contratos e cobranças.'],recommended:['agenda','crm','financeiro']},
  {id:'estruturado',anchor:'03',label:'Operações estruturadas',icon:'building',title:'Visibilidade para conduzir uma operação mais ampla.',description:'Combine o acompanhamento dos casos com a gestão de acesso e os indicadores do escritório.',items:['Organize permissões de acordo com as funções.','Consulte indicadores e relatórios da operação.','Reúna processos, documentos e atividades.'],recommended:['inteligencia','financeiro','processos']}
];

export const securityControls = [
  ['lock','Acesso por responsabilidade','Perfis e permissões ajudam a organizar o acesso aos recursos e às informações do escritório.'],
  ['shield','Separação entre escritórios','O escopo por escritório e as políticas de isolamento fazem parte da estrutura de acesso aos dados.'],
  ['document','Registros de ações','Ações sensíveis possuem registros de auditoria para apoiar o acompanhamento administrativo.'],
  ['clock','Gestão de sessões','A administração pode consultar sessões e encerrar acessos de membros da equipe.'],
  ['folder','Visibilidade dos processos','As regras de acesso também se aplicam aos processos e aos seus vínculos.'],
  ['sign','Evidências de assinatura','O fluxo de assinatura reúne participantes, etapas e mecanismos de verificação de documentos.']
];

export const commonFaq = [
  ['O que o Orvya reúne em uma única plataforma?','Processos, agenda, contatos, CRM, documentos, assinaturas e ferramentas de gestão financeira e de indicadores. A disponibilidade dos recursos depende do plano, das permissões e da configuração do ambiente.'],
  ['Como escolher os recursos para meu escritório?','Comece pelo que você precisa organizar: acompanhamento dos casos, execução das atividades ou gestão do escritório. O guia de recursos apresenta as áreas relacionadas a cada necessidade e permite preparar uma conversa comercial.'],
  ['Posso utilizar o Orvya com uma equipe?','A estrutura de planos contempla diferentes quantidades de usuários. Responsáveis, perfis de acesso e recursos de colaboração ajudam a organizar o trabalho entre as pessoas do escritório.'],
  ['Como confirmar preços, condições e cobertura?','Consulte os planos, os valores vigentes e as condições de cada ciclo em Planos e fale com a equipe do Orvya pelo e-mail suporte@orvya.net sobre as condições do seu escritório. Fontes de busca processual, publicações e serviços externos precisam ser verificados para a sua atuação.']
];

// Rótulos dos recursos do plano (mesmos do aplicativo, apps/web/src/modules/plan/PlanCards.tsx).
export const planFeatures = [
  ['financial','Gestão financeira'],['billing','Contratos e honorários'],['customerPortal','Portal do cliente'],['signatures','Assinatura digital'],
  ['kanban','Gestão CRM'],['workflows','Modelos de atividades'],['publications','Publicações'],['lawsuitSearch','Busca automática de processos'],['calculations','Cálculos']
];
