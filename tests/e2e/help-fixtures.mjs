// Dados fictícios usados somente nas capturas locais da ajuda.
const date = '2026-11-03';
const user = { id: 'demo-ana', name: 'Ana Martins', email: 'ana@example.test', hasPhoto: false, platformRole: 'NONE', platformAreas: [], isPrimarySuperAdmin: false };
const members = [
  { userId: user.id, name: user.name, email: user.email, profile: 'COORDINATOR', isAdmin: true, status: 'ACTIVE' },
  { userId: 'demo-pedro', name: 'Pedro Costa', email: 'pedro@example.test', profile: 'LAWYER', isAdmin: false, status: 'ACTIVE' },
];
const session = {
  sessionKind: 'APP', user,
  tenant: { id: 'demo-office', name: 'Escritório de demonstração', status: 'ACTIVE', readOnly: false, subscriptionStatus: 'ACTIVE', trialEndsAt: null, trialDaysLeft: null },
  membership: { userId: user.id, profile: 'COORDINATOR', isAdmin: true, canAccessFinancial: true, canAccessHonoraries: true, teamIds: [] },
  memberships: [], impersonation: null,
  plan: { limits: { planCode: 'DEMO', planName: 'Demonstração', features: { financial: true, publications: true, signatures: true, kanban: true, calculations: true }, maxUsers: 10, storageBytes: 10737418240, monitoredLawsuits: 100, publicationNames: 5 }, usage: { users: 2, storageBytes: 0, monitoredLawsuits: 0, publicationNames: 0 } },
  features: { financial: true, publications: true, kanban: true, workflows: true, lawsuitSearch: true, calculations: true },
  preferences: { timezone: 'America/Sao_Paulo', notificationPrefs: {}, widgetsConfig: {}, helpTipsSeen: ['contacts', 'matters', 'invite-colleagues', 'kanban', 'workspace'], onboardingState: { matters: { __hidden: date } }, icalToken: '' },
};
const schedule = [
  ['TASK', 'Revisar contrato de prestação de serviços', '2026-11-02', 9, 2, user.id],
  ['EVENT', 'Reunião de alinhamento da equipe', date, 9, 0, user.id],
  ['HEARING', 'Audiência de conciliação', date, 11, 1, 'demo-pedro'],
  ['DEADLINE', 'Protocolar manifestação', date, 15, 2, user.id],
  ['TASK', 'Organizar documentos do atendimento', date, 16, 0, 'demo-pedro'],
  ['EVENT', 'Reunião com cliente', '2026-11-04', 10, 0, user.id],
  ['TASK', 'Preparar proposta de honorários', '2026-11-04', 14, 1, 'demo-pedro'],
  ['HEARING', 'Audiência de instrução', '2026-11-05', 10, 1, user.id],
  ['DEADLINE', 'Apresentar documentos complementares', '2026-11-05', 15, 2, 'demo-pedro'],
  ['EVENT', 'Planejamento da próxima semana', '2026-11-06', 14, 0, user.id],
];
const activities = schedule.map(([type, title, dueDate, hour, priority, responsibleId], i) => ({
  id: 'demo-activity-' + i, type, title, titleItemId: null, description: null, status: 'OPEN', priority,
  dueDate, startAt: `${dueDate}T${String(hour + 3).padStart(2, '0')}:00:00Z`,
  endAt: `${dueDate}T${String(hour + 4).padStart(2, '0')}:00:00Z`, allDay: type === 'TASK' || type === 'DEADLINE',
  responsibleId, responsibleTeamId: null, responsibleTeam: null, createdById: user.id, participantIds: [],
  taskListId: type === 'TASK' ? 'demo-list' : null, matterId: null, consultationId: null,
  parentActivityId: null, kanbanBoardId: null, kanbanColumnId: null, kanbanPosition: 0,
  recurrenceRule: null, recurrenceUntil: null, recurrenceParentId: null, completedAt: null,
  version: 1, createdAt: '2026-11-01T12:00:00Z', updatedAt: '2026-11-01T12:00:00Z',
  overdue: dueDate < date, commentCount: i % 3, checklistCount: 0, matter: null, consultation: null,
  kanbanColumn: null, location: null, modality: null, courthouse: null, courtRoom: null, meetingUrl: null,
  alertAmount: null, alertUnit: null, externalEmails: [], permissions: { canEdit: true, canDelete: true, canComplete: true },
}));
const paged = items => ({ items, total: items.length, grandTotal: items.length, nextCursor: null });
const matters = [
  ['Marina Exemplo x Empresa Horizonte', 'Consultoria contratual', 'Revisão das condições de prestação de serviços'],
  ['Lucas Exemplo x Construtora Modelo', 'Obrigação de fazer', 'Acompanhamento de contrato imobiliário'],
  ['Comercial Exemplo x Fornecedor Modelo', 'Cobrança', 'Análise dos documentos e valores'],
  ['Beatriz Exemplo x Empresa Modelo', 'Indenização', 'Organização de provas e documentos'],
  ['Rafael Exemplo x Seguradora Modelo', 'Revisão contratual', 'Acompanhamento das condições da apólice'],
  ['Ana Exemplo x Imobiliária Modelo', 'Locação', 'Assessoria e negociação contratual'],
].map(([title, actionType, subject], i) => ({
  id: `demo-matter-${i}`, recordNumber: String(101 + i), title, type: i % 2 ? 'LAWSUIT' : 'CASE', status: 'ACTIVE',
  instance: null, cnjNumber: null, clientNames: [title.split(' x ')[0]], clientIds: [`demo-contact-${i}`],
  folder: null, actionType, subject, forum: null, lastMovementAt: `2026-11-0${3 - i % 3}T12:00:00Z`,
  distributedAt: null, closedAt: null, isImportant: i === 0, isMonitored: false, monitorStatus: null,
   responsibleId: i % 2 ? 'demo-pedro' : user.id, createdById: user.id, parentMatterId: null, attachedCount: 0,
}));
const documents = [
  ['Contrato de prestação de serviços', 'contrato-servicos.pdf', 0],
  ['Procuração para representação', 'procuracao.pdf', 1],
  ['Proposta de honorários', 'proposta-honorarios.docx', 2],
  ['Documentos para análise do caso', 'documentos-iniciais.pdf', 3],
  ['Relatório de acompanhamento', 'relatorio.pdf', 4],
  ['Minuta de acordo', 'minuta-acordo.docx', 5],
].map(([description, fileName, i]) => ({
  id: `demo-document-${i}`, kind: 'FILE', description, fileName, mimeType: fileName.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  sizeBytes: 128000 + i * 65000, url: null, templateId: null, template: null, matterId: matters[i].id,
  matter: { id: matters[i].id, title: matters[i].title, type: matters[i].type }, consultationId: null, consultation: null,
  contactId: `demo-contact-${i}`, contact: { id: `demo-contact-${i}`, name: matters[i].clientNames[0] },
  responsibleId: matters[i].responsibleId, createdById: user.id, shareWithClient: false, canEdit: true,
  createdAt: '2026-11-01T12:00:00Z', updatedAt: '2026-11-03T12:00:00Z',
}));
const categories = [
  { id: 'demo-fees', name: 'Honorários', direction: 'IN', color: '#1e5cc6', parentId: null, isActive: true },
  { id: 'demo-office', name: 'Despesas do escritório', direction: 'OUT', color: '#64748b', parentId: null, isActive: true },
  { id: 'demo-costs', name: 'Custas e diligências', direction: 'OUT', color: '#d97706', parentId: null, isActive: true },
];
const entries = [
  ['Honorários — consultoria contratual', '8500', 'IN', true, 0],
  ['Honorários — acompanhamento do caso', '6500', 'IN', true, 1],
  ['Honorários — assessoria jurídica', '5000', 'IN', true, 2],
  ['Serviços e assinaturas do escritório', '1550', 'OUT', true, 3],
  ['Honorários — revisão de contrato', '6000', 'IN', false, 4],
  ['Honorários — negociação de acordo', '3800', 'IN', false, 5],
  ['Despesas administrativas', '2600', 'OUT', false, 0],
  ['Custas e diligências do mês', '1600', 'OUT', false, 1],
].map(([description, value, direction, settled, i], index) => ({
  id: `demo-entry-${index}`, direction, kind: direction === 'IN' ? 'HONORARY' : 'EXPENSE', settled,
  dueDate: `2026-11-${settled ? '02' : '10'}`, settledAt: settled ? '2026-11-02' : null,
  counterpartId: `demo-contact-${i}`, counterpart: { id: `demo-contact-${i}`, name: matters[i].clientNames[0] },
  description, value, documentNumber: null, categoryId: direction === 'IN' ? categories[0].id : categories[1].id,
  category: direction === 'IN' ? categories[0] : categories[1], costCenterId: null, costCenter: null,
  accountId: 'demo-account', account: { id: 'demo-account', name: 'Conta do escritório', chargeEnabled: false, chargeProvider: null },
  matterId: direction === 'IN' ? matters[i].id : null, matter: direction === 'IN' ? matters[i] : null,
  recurringMonthly: false, recurrenceGroupId: null, transferId: null, billId: null, status: settled ? 'settled' : 'pending',
  isTransfer: false, chargeExternalId: null, chargeStatus: null, chargeUrl: null, boletoUrl: null, identificationField: null, pixPayload: null,
}));
const board = { id: 'demo-board', name: 'Atendimento e acompanhamento', isDefault: false, columns: [
  { id: 'demo-new', name: 'A organizar', position: 0, mapsToStatus: null },
  { id: 'demo-progress', name: 'Em andamento', position: 1, mapsToStatus: null },
  { id: 'demo-review', name: 'Em revisão', position: 2, mapsToStatus: null },
] };
const cards = [
  ['Reunir documentos do novo atendimento', 'demo-new', 0],
  ['Agendar conversa inicial', 'demo-new', 1],
  ['Preparar proposta de serviços', 'demo-new', 2],
  ['Revisar contrato com o cliente', 'demo-progress', 3],
  ['Acompanhar retorno da negociação', 'demo-progress', 4],
  ['Conferir minuta de acordo', 'demo-review', 5],
].map(([title, column, i]) => ({ ...activities[4], id: `demo-card-${i}`, title, dueDate: '2026-11-05', overdue: false,
  kanbanBoardId: board.id, kanbanColumnId: column, kanbanPosition: i, responsibleId: matters[i].responsibleId,
  matterId: matters[i].id, matter: { id: matters[i].id, title: matters[i].title, type: matters[i].type, cnjNumber: null },
  commentCount: i % 3,
}));
const contacts = matters.map((matter, i) => ({ id: `demo-contact-${i}`, kind: 'PERSON', isClient: true, name: matter.clientNames[0], nickname: null, phones: [{ number: '(11) 99999-0000', type: 'MOBILE' }], emails: [{ address: `cliente${i+1}@example.test`, type: 'PERSONAL' }], documents: {}, createdAt: '2026-11-01T12:00:00Z', notificationsCount: 0, canEdit: true, canDelete: true }));
const consultations = contacts.slice(0,3).map((contact, i) => ({ id:`demo-consultation-${i}`, subject: ['Orientação inicial sobre contrato','Reunião de acompanhamento','Análise de documentos'][i], status:'ACTIVE', clientIds:[contact.id], clients:[{id:contact.id,name:contact.name}], matter:matters[i], responsibleId:user.id, responsibleName:user.name, lastNoteAt:'2026-11-03T12:00:00Z', notesCount:2, closedAt:null, createdAt:'2026-11-01T12:00:00Z' }));
const publication = { id:'demo-publication',searchId:null,source:'MANUAL',publishedAt:date,journal:'Diário de demonstração',content:'Publicação de exemplo: intimação para apresentação de documentos. Confira o processo, revise o conteúdo recebido e registre as providências necessárias.',cnjNumber:null,cnjFormatted:null,status:'RECEIVED',matterId:matters[0].id,matter:{id:matters[0].id,label:matters[0].title,sublabel:'Ficha 101'},matterSuggestion:null,treatedByName:null,treatedAt:null,activitiesCount:0 };
const template = {id:'demo-template',title:'Contrato de prestação de serviços',fileName:'Contrato de serviços',kind:'DOCX',storageKey:'demo-template.docx',customVariables:[{name:'objeto',label:'Objeto dos serviços'},{name:'condicoes',label:'Condições de pagamento'}],createdAt:'2026-11-01T12:00:00Z',updatedAt:'2026-11-01T12:00:00Z'};
const envelope = complete => ({id:complete?'demo-complete':'demo-envelope',title:'Contrato de prestação de serviços',message:'Confira o documento e assine para concluir.',documentId:documents[0].id,status:complete?'COMPLETED':'IN_PROGRESS',sequential:false,activeGroup:null,expiresInDays:30,expiresAt:'2026-12-03T12:00:00Z',publicCode:'DEMONSTRACAO',signers:[{id:'demo-signer',name:'Marina Exemplo',email:'marina@example.test',cpf:null,delivery:'LINK',group:1,requireEmailCode:false,requireIdPhotos:false,status:complete?'SIGNED':'INVITED',signedAt:complete?'2026-11-03T13:00:00Z':null,viewedAt:null,invitedAt:'2026-11-03T12:00:00Z',refusalReason:null}],fields:[],fieldsVersion:1,pages:[{w:595,h:842}],canManage:true,createdAt:'2026-11-03T12:00:00Z',sentAt:'2026-11-03T12:00:00Z',completedAt:complete?'2026-11-03T13:00:00Z':null,sealStatus:complete?'READY':null,sealInfo:null,lastError:null,cancelReason:null,refusedReason:null,artifacts:[],chainIntact:true,evidences:[{id:'event-1',seq:1,text:'Envelope enviado para assinatura',occurredAt:'2026-11-03T12:00:00Z',hash:'demo'},{id:'event-2',seq:2,text:complete?'Assinatura concluída pelo signatário':'Convite disponibilizado para o signatário',occurredAt:'2026-11-03T13:00:00Z',hash:'demo'}]});
export function helpFixture(url, method) {
  const path = url.pathname.replace('/api/v1','');
  if(path.startsWith('/activity-title-items/')) return [{id:'demo-title',name:({TASK:'Preparar documentos para a reunião',DEADLINE:'Apresentar manifestação',HEARING:'Audiência de conciliação'})[path.split('/').pop()]||'Reunião',isActive:true}];
  if(path==='/auth/me') return session;
  if(path==='/alerts/counts') return {unread:0};
  if(path==='/lookups/members') return members;
  if(path==='/task-lists') return [{id:'demo-list',name:'Rotina do escritório',openCount:4,isDefault:true,sortOrder:0}];
  if(path==='/activities') return paged(activities.filter(item=>!url.searchParams.get('types')||url.searchParams.get('types').includes(item.type)));
  if(path==='/workspace/summary') return {commitments:{today:4,overdue:1,next7Days:5},matters:{newMovementsToday:8,withoutMovements30dActive:3,withoutMovements60dActive:1},signatures:{pending:4,signedToday:2,canceled:0}};
  if(path==='/contacts/import') return {created:2,rejectedCsv:'nome,tipo,cliente,cpf_cnpj,email,telefone\nContato Exemplo,PF,sim,000,contato@example.test,',errors:[{line:4,message:'CPF/CNPJ inválido. Confira a identificação ou deixe o campo em branco.'}]};
  if(path==='/contacts') return {...paged(contacts),totalAll:contacts.length};
  if(path==='/consultations') return paged(consultations);
  if(path==='/documents/demo-document-0') return documents[0];
  if(path==='/documents') return paged(documents);
  if(path==='/document-templates') return [template];
  if(path==='/document-templates/capabilities') return {pdfAvailable:true};
  if(path==='/kanban/boards') return [board];
  if(path.endsWith('/cards')) return paged(cards.filter(card=>path.includes(`/columns/${card.kanbanColumnId}/`)));
  if(path==='/matters/search') return paged(matters);
  if(path==='/financial/accounts') return [{id:'demo-account',name:'Conta do escritório',kind:'CHECKING',isActive:true,isDefault:true,chargeEnabled:false,openingBalance:'0',balance:'18450',startDate:'2026-11-01',bankCode:null,agency:null,accountNumber:null}];
  if(path==='/financial/categories') return {count:categories.length,items:categories};
  if(path==='/financial/entries') return {...paged(entries),totals:{in:'29800',out:'5750',balance:'24050',inSettled:'20000',outSettled:'1550',settledBalance:'18450',settledCount:4,inPending:'9800',inPendingCount:2,outPending:'4200',outPendingCount:2}};
  if(path==='/publications/demo-publication') return publication;
  if(path==='/publications/demo-publication/suggestions') return {suggestions:[{type:'DEADLINE',title:'Apresentar documentos',dueDate:'2026-11-10',startAt:null,reason:'Revisar a providência e conferir a data antes de salvar.'}]};
  if(path==='/publications/counts') return {RECEIVED:1,ASSIGNED:0,REJECTED:0,searches:1};
  if(path==='/publications') return paged([publication]);
  if(path==='/lawsuit-monitors/quota') return {limit:100,used:0,active:0,suspended:0,available:100,remaining:100,provider:'mock',sandbox:true};
  if(path==='/lawsuit-monitors/catalog') return {items:[]};
  if(path==='/lawsuit-monitors') return paged([{id:'demo-search',mode:'CNJ',status:'FOUND',cnjNumber:null,cnjFormatted:'Consulta CNJ de demonstração',oabNumber:null,oabUf:null,court:null,matterId:null,matterTitle:null,result:[],resultCount:1,importableCount:1,createdAt:'2026-11-03T12:00:00Z',finishedAt:'2026-11-03T12:01:00Z'}]);
  if(path==='/calculations/indices') return {items:[]};
  if(path==='/office/usage') return {seats:{max:10,used:2,available:8}};
  if(path==='/office/members') return members.map((member,i)=>({...member,id:'demo-membership-'+i,isMe:i===0,canAccessFinancial:i===0,canAccessHonoraries:i===0,inviteExpiresAt:null,lastLoginAt:'2026-11-03T12:00:00Z',createdAt:'2026-11-01T12:00:00Z'}));
  if(path==='/me/preferences') return session.preferences;
  if(path==='/me/ical-url') return {url:'https://app.example.test/agenda/demonstracao.ics',webcalUrl:'webcal://app.example.test/agenda/demonstracao.ics'};
  if(path==='/signatures/demo-envelope') return envelope(false);
  if(path==='/signatures/demo-complete') return envelope(true);
  if(path==='/signatures') return paged([envelope(false),envelope(true)]);
  if(path==='/activities/trash') return paged([]);
  return [];
}
