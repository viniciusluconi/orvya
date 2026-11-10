// Referências de conferência: páginas públicas, modules/plan, reports, workflows,
// financial e charges. Somente leitura do app.
const article=(slug,category,title,description,appPath,before,steps,note,related,questions)=>({
 slug,category,title,description,appPath,before,steps,note,related,
 keywords:description+' '+title,
 stages:[{title:'Prepare o próximo passo',end:2},{title:'Conclua e confira',end:steps.length}],
 result:'Confira a situação apresentada no aplicativo. Se precisar de ajuda, escreva para suporte@orvya.net e informe em qual etapa encontrou a dificuldade.',
 questions:questions.map(([question,answer])=>({question,answer})),
});
export const supportHelpArticles=[
 article('recuperar-acesso','conta','Recuperar o acesso à conta','Redefina a senha ou resolva dificuldades de login.','/forgot-password',
 'Use o e-mail da sua própria conta e tenha acesso à caixa de entrada.',[
 'Abra a tela de acesso do aplicativo e clique em <strong>Esqueceu sua senha?</strong>.',
 'Informe o e-mail e confirme a solicitação. Por segurança, a resposta não confirma se esse endereço está cadastrado.',
 'Se houver uma conta ativa, procure a mensagem na caixa de entrada e no spam. Abra o link recebido e defina a nova senha.',
 'Se o link estiver expirado ou já tiver sido usado, solicite outro pela mesma tela. Entre novamente após redefinir a senha.',
 'Se a dificuldade continuar, escreva para suporte@orvya.net e informe o tipo de erro, sem enviar sua senha. Se o acesso for gerenciado pelo escritório, consulte também o administrador da conta.',
 ],'Após a redefinição, as sessões anteriores são encerradas. Em caso de bloqueio por tentativas, aguarde o período indicado ou conclua a recuperação de senha.',
 ['alterar-senha','convidar-equipe','configurar-notificacoes'],[
 ['Entro com Google. Posso usar esse botão?','O login com Google depende de estar habilitado e de a conta estar vinculada. Use a forma de acesso já configurada para a sua conta.'],
 ['Meu convite expirou. É a mesma recuperação?','Não. O administrador pode reenviar o convite na administração de acessos.'],
 ]),
 article('contratar-plano','assinatura','Escolher e contratar um plano','Compare ciclos, limites e formas de pagamento antes de confirmar a contratação.','/app/plan',
 'Entre no aplicativo como administrador do escritório. Confira os dados de cobrança do ambiente.',[
 'Abra <strong>Plano de uso</strong> no menu da conta e consulte os planos disponíveis.',
 'Compare usuários, armazenamento, processos monitorados e recursos. Escolha o ciclo mensal ou anual; no anual, o equivalente por mês não representa uma cobrança mensal.',
 'Use <strong>Contratar</strong> no plano desejado e revise os dados e a forma de pagamento oferecida na tela.',
 'Se tiver um cupom, informe-o antes de confirmar e confira o valor final. A validade depende do plano, ciclo e regras do cupom.',
 'Revise o total, a periodicidade e as condições. Confirme a contratação e siga o pagamento na página indicada pelo aplicativo.',
 'Acompanhe a confirmação em Plano de uso. Emitir a cobrança não significa que ela foi paga; a ativação depende da confirmação do provedor.',
 ],'Valores e condições vêm do catálogo vigente. A contratação depende das suas permissões e dos dados de cobrança do escritório.',
 ['consultar-faturas','gerenciar-assinatura','convidar-equipe'],[
 ['Posso informar meu cartão por e-mail?','Não. Use somente a página segura de pagamento indicada pelo aplicativo. Não envie dados do cartão por e-mail ou mensagem.'],
 ['Por que não vejo a contratação?','Confira se você é administrador do escritório e a situação atual da assinatura.'],
 ]),
 article('consultar-faturas','assinatura','Consultar faturas e pagamentos','Encontre as cobranças da assinatura e confira o estado do pagamento.','/app/plan',
 'Use uma conta com permissão para gerenciar o plano do escritório.',[
 'Abra <strong>Plano de uso</strong> e localize <strong>Faturas e pagamentos</strong>.',
 'Confira o valor, o vencimento e a situação da fatura antes de pagar.',
 'Use a opção de pagamento disponibilizada para a fatura. PIX, boleto e cartão dependem das condições exibidas no fluxo.',
 'Se você já pagou e o estado ainda não mudou, aguarde a confirmação do provedor antes de fazer outro pagamento. Se a situação continuar, escreva para suporte@orvya.net.',
 ],'A situação da fatura depende da confirmação do provedor de pagamento. O envio de um comprovante não confirma o pagamento.',
 ['contratar-plano','gerenciar-assinatura','usar-cobrancas'],[
 ['A fatura foi emitida. Meu plano já está ativo?','A emissão e a confirmação do pagamento são etapas diferentes. Consulte a situação da assinatura após a confirmação pelo provedor.'],
 ['Esta tela mostra as cobranças dos meus clientes?','Não. Faturas e pagamentos em Plano de uso são da assinatura do Orvya. As cobranças dos clientes ficam no módulo Cobranças.'],
 ]),
 article('gerenciar-assinatura','assinatura','Alterar ou cancelar a assinatura','Revise o plano, a renovação e as mudanças disponíveis para o escritório.','/app/plan',
 'Entre como administrador e consulte a situação atual em Plano de uso.',[
 'Abra <strong>Plano de uso</strong> e confira o plano, o ciclo e a próxima renovação.',
 'Para mudar de plano, escolha uma opção disponível e revise os limites e o resumo da mudança.',
 'Confira a data de vigência e eventuais ajustes de valor antes de confirmar. Mudanças podem ter efeitos imediatos ou na renovação, conforme a proposta.',
 'Para encerrar a renovação, use <strong>Cancelar assinatura</strong> e leia o efeito e a data informados na confirmação.',
 'Consulte novamente a assinatura para conferir a mudança ou o cancelamento agendado. Operação pendente não significa alteração concluída.',
 ],'Cancelar a renovação não apaga imediatamente o escritório nem elimina obrigações de períodos utilizados. A proposta exibida determina a vigência e as condições aplicáveis.',
 ['consultar-faturas','contratar-plano','convidar-equipe'],[
 ['Posso desfazer um cancelamento agendado?','Confira em Plano de uso as opções disponíveis para a situação da assinatura. Se tiver dúvidas, escreva para suporte@orvya.net antes de confirmar uma nova operação.'],
 ['É possível estender o período de teste?','Não há extensão garantida para toda conta. Para tirar dúvidas sobre a sua situação, escreva para suporte@orvya.net.'],
 ]),
 article('gerar-relatorios','gestao','Gerar relatórios e exportar dados','Aplique filtros e gere arquivos dos registros disponíveis para seu acesso.','/app/reports',
 'Confira se existem registros na área desejada e se sua conta pode acessá-los.',[
 'Abra <strong>Relatórios</strong> e escolha o tipo de relatório disponível.',
 'Defina o modelo e os filtros. Se o relatório exigir um registro específico, selecione-o nas sugestões.',
 'Clique em <strong>Aplicar filtros</strong> após mudar os critérios. Confira a quantidade de registros encontrada.',
 'Use <strong>Gerar PDF</strong>. Quando houver exportação de dados para esse modelo, use <strong>Exportar planilha</strong> ou <strong>Exportar CSV</strong>.',
 'Confira o arquivo aberto ou baixado. Para recomeçar a seleção, use <strong>Restaurar padrão</strong> e aplique os critérios necessários.',
 ],'Os relatórios financeiros exigem permissão para essa área. Os formatos e filtros disponíveis variam conforme o tipo escolhido.',
 ['usar-agenda','registrar-saida-financeira','registrar-entrada-financeira'],[
 ['Por que Gerar PDF está desabilitado?','Confira se há filtros pendentes de aplicação, datas inválidas, seleção obrigatória, carregamento ou nenhum registro encontrado.'],
 ['O arquivo usa os filtros que acabei de digitar?','A geração usa os filtros aplicados. Clique em Aplicar filtros para atualizar a quantidade e liberar a geração.'],
 ]),
 article('criar-workflow','agenda','Criar modelos de atividades com workflows','Prepare sequências reutilizáveis de atividades para a rotina do escritório.','/app/workflows',
 'O recurso deve estar incluído no plano. A criação e edição exigem acesso administrativo e um ambiente que permita alterações.',[
 'Abra <strong>Workflows</strong> na administração do escritório.',
 'Clique em <strong>Criar workflow</strong> e informe o título e a descrição do modelo.',
 'Adicione as atividades e configure os campos apresentados em cada etapa.',
 'Revise a sequência, os responsáveis e as datas ou regras aplicáveis antes de salvar o modelo.',
 'Volte à lista de Workflows e confira o título e a quantidade de atividades. Utilize o modelo no fluxo de criação de atividades que oferecer essa opção.',
 ],'O modelo organiza atividades predefinidas. Excluir um workflow não exclui as atividades que já foram criadas a partir dele.',
 ['criar-tarefa','cadastrar-prazo','usar-agenda'],[
 ['Não encontro Criar workflow.','Confira com o administrador o recurso do plano, seu perfil e se o ambiente está em modo de leitura.'],
 ['Alterar o modelo altera tudo que já foi criado?','Confira as atividades existentes separadamente. Não trate a edição de um modelo como uma atualização automática de registros já gerados.'],
 ]),
 article('usar-cobrancas','financeiro','Consultar e criar cobranças de clientes','Entenda os requisitos do módulo Cobranças e acompanhe a emissão.','/app/charges',
 'Você precisa ter acesso às cobranças e uma conta credenciada no Financeiro para o provedor de pagamento.',[
 'Abra <strong>Cobranças</strong> no aplicativo. Se a tela pedir credenciamento, confira as contas nas configurações do Financeiro.',
 'Com a conta disponível, use <strong>Adicionar cobrança</strong>.',
 'Preencha o cliente, os valores, o vencimento e os demais campos solicitados. Confira os dados antes de confirmar.',
 'Acompanhe a situação apresentada na listagem e consulte os detalhes da cobrança para verificar o retorno do provedor.',
 'Se houver erro, leia a mensagem e confira se a cobrança já existe antes de repetir. Se o problema continuar, revise a configuração do Financeiro com o administrador do escritório.',
 ],'Uma cobrança emitida não é um pagamento confirmado. Este módulo é diferente das faturas da assinatura do Orvya, que ficam em Plano de uso.',
 ['configurar-financeiro','registrar-entrada-financeira','consultar-faturas'],[
 ['Por que não consigo adicionar uma cobrança?','Confira sua permissão, o modo de leitura do ambiente e o credenciamento da conta. A opção também pode aguardar o carregamento das contas.'],
 ['O registro de uma receita já cobra o cliente?','Não. Um lançamento financeiro registra valores; a emissão de uma cobrança depende do fluxo e do provedor configurados.'],
 ]),

 article('convidar-cliente-portal','gestao','Convidar um cliente para o portal','Dê acesso aos processos e documentos compartilhados com o cliente.','/app/config/access',
 'Use uma conta administrativa, com o Portal do Cliente disponível no plano. Cadastre o contato como cliente antes de convidá-lo.',[
 'Abra <strong>Configurações → Acesso</strong> e selecione a aba de clientes do portal.',
 'Clique em <strong>Adicionar cliente</strong> e selecione o contato correto.',
 'Confira o e-mail que receberá o convite e confirme o cadastro.',
 'O cliente recebe um link para definir a senha de acesso ao portal. Se necessário, use <strong>Reenviar convite</strong> na lista de acessos.',
 'Confira a situação do acesso. Revise os processos e documentos compartilhados antes de orientar o cliente a consultá-los no portal.',
 ],'O cliente não recebe acesso à administração do escritório. Os acessos do portal não consomem vagas de usuários da equipe.',
 ['cadastrar-contato','convidar-equipe','recuperar-acesso'],[
 ['Cadastrar o contato já libera o portal?','Não. O convite e a configuração de acesso ao portal são etapas próprias.'],
 ['O cliente vê todos os processos do escritório?','Não. O portal apresenta somente os processos e conteúdos disponibilizados para esse cliente. Confira os vínculos e o compartilhamento.'],
 ]),
 article('registrar-honorarios','financeiro','Registrar honorários e despesas do caso','Organize os valores vinculados ao cliente, processo ou atendimento.','/app/financial/honoraries',
 'Confira o recurso do plano e sua permissão para gerenciar honorários. Tenha o cliente e o contexto do registro disponíveis.',[
 'Abra <strong>Financeiro → Honorários</strong> e selecione a área que deseja consultar.',
 'Use <strong>Adicionar honorário</strong> para registrar o serviço ou a opção de despesa para registrar gastos do caso.',
 'Preencha o cliente, o vínculo, a descrição e os valores solicitados. Para honorários de êxito, confira os critérios específicos do formulário.',
 'Revise os dados e salve. No caso de despesa com anexos, confira também se o envio dos arquivos terminou.',
 'Consulte os indicadores e a situação do registro. Acompanhe separadamente o faturamento, o recebimento ou o reembolso.',
 ],'Registrar um honorário ou uma despesa não confirma o pagamento. Se os dados forem salvos e os anexos falharem, siga a orientação do formulário para não duplicar o registro.',
 ['registrar-entrada-financeira','usar-cobrancas','gerar-relatorios'],[
 ['Por que não encontro esta área?','Confira os recursos do plano e seu perfil com o administrador. O modo de leitura também restringe alterações.'],
 ['Os valores lançados e recebidos são iguais?','Eles representam etapas diferentes. Consulte os indicadores de lançado, faturado, recebido e a faturar conforme a área.'],
 ]),
];
