#!/usr/bin/env python3
"""Gera casos de borda para cada par (schema Zod original, schema PHP): base válida + mutação campo a campo."""
import json, sys, copy
A='App\\Core\\Shared\\Schemas\\'; M='App\\Modules\\'
D='2026-03-10'; DT='2026-03-10T10:00:00-03:00'
PAIRS = [
 # (ts, php, base)
 ('loginSchema', A+'Auth::login', {'email':'a@b.com','password':'x','remember':True}),
 ('loginCodeRequestSchema', A+'Auth::loginCodeRequest', {'email':'a@b.com'}),
 ('loginCodeVerifySchema', A+'Auth::loginCodeVerify', {'token':'t'*40,'code':'123456'}),
 ('loginLinkVerifySchema', A+'Auth::loginLinkVerify', {'token':'t'*40,'secret':'A'*43}),
 ('forgotPasswordSchema', A+'Auth::forgotPassword', {'email':'a@b.com'}),
 ('resetPasswordSchema', A+'Auth::resetPassword', {'token':'t'*12,'password':'abcdef'}),
 ('acceptInviteSchema', A+'Auth::acceptInvite', {'gender':'MALE','token':'t'*12,'name':'Fulano','password':'abcdef'}),
 ('changePasswordSchema', A+'Auth::changePassword', {'currentPassword':'a','newPassword':'abcdef','confirm':'abcdef'}),
 ('switchTenantSchema', A+'Auth::switchTenant', {'tenantId':'x'}),
 ('signupSchema', A+'Auth::signup', {'name':'Fulano','email':'a@b.com','password':'abcdef','officeName':'Esc','gender':'FEMALE','attribution':{'sources':['GOOGLE','OTHER'],'other':'amigo'}}),
 ('signupVerifySchema', A+'Auth::signupVerify', {'token':'t'*40,'code':'123456'}),
 ('signupResendSchema', A+'Auth::signupResend', {'token':'t'*40,'email':'a@b.com'}),
 ('googlePasswordSchema', A+'Auth::googlePassword', {'password':'x'}),
 ('googleIdentityStartSchema', A+'Auth::googleIdentityStart', {'next':'/x','remember':True}),
 ('googleIdentityCredentialSchema', A+'Auth::googleIdentityCredential', {'credential':'abc'}),
 ('googleSignupSchema', A+'Auth::googleSignup', {'name':'Fulano','officeName':'Esc'}),
 ('googleStartSchema', A+'Auth::googleStart', {'purpose':'INVITE','gender':'MALE','next':'/x'}),
 ('officeSchema', A+'Office::office', {'name':'Escritório','document':'11.222.333/0001-81','email':'X@Y.COM','address':{'zipCode':'01000-000','street':'Rua','number':'1','district':'Centro','city':'SP','state':'SP'},'practiceAreas':['Cível']}),
 ('billingSettingsSchema', A+'Office::billingSettings', {'nextInvoiceNumber':'5','taxes':[{'name':'ISS','pct':'5','minRetention':0}],'notes':'n'}),
 ('inviteMemberSchema', A+'Office::inviteMember', {'name':'Fulano','email':'a@b.com','profile':'COLLABORATOR'}),
 ('updateMemberSchema', A+'Office::updateMember', {'profile':'COORDINATOR','status':'ACTIVE'}),
 ('membersQuery', A+'Office::membersQuery', {'q':'a','activeOnly':'true'}),
 ('portalClientSchema', A+'Office::portalClient', {'contactId':'c','email':'a@b.com'}),
 ('inline:portalClientUpdate', A+'Office::portalClientUpdate', {'status':'ACTIVE'}),
 ('teamSchema', A+'Office::team', {'name':'Equipe','memberIds':['u1']}),
 ('certificateSchema', A+'Office::certificate', {'label':'L','password':'p','oabUf':'sp','oabNumber':'123'}),
 ('maintenanceConfirmSchema', A+'Office::maintenanceConfirm', {'confirm':'x'}),
 ('profileSchema', A+'Office::profile', {'name':'Fulano','nickname':'F','gender':'MALE'}),
 ('preferencesSchema', A+'Office::preferences', {'timezone':'America/Sao_Paulo','notificationPrefs':{'a':1},'widgetsConfig':{'w':True}}),
 ('contactSchema', M+'Contacts\\Schemas::contact', {'name':'Fulano','kind':'PERSON','isDeceased':True,'deathDate':D,'birthDate':D,'comments':'c','phones':[{'number':'11 9999'}],'emails':[{'address':'A@B.COM'}],'websites':[{'url':'x.com'}],'addresses':[{'zipCode':'1','street':'r','number':'1','district':'d','city':'c','state':'s','country':'Brasil'}],'documents':{'cpf':'529.982.247-25','rg':{'number':'1','issuedAt':D}},'bankAccount':{'type':'CHECKING','bank':'001'}}),
 ('contactBatchSchema', M+'Contacts\\Schemas::batch', {'ids':['a'],'action':'DELETE'}),
 ('contactsQuery', M+'Contacts\\Schemas::query', {'limit':'10','letter':'a','isClient':'true','ids':'a,b','notifications':'WITH'}),
 ('contactMergeSchema', M+'Contacts\\Schemas::merge', {'keepId':'a','mergeIds':['b'],'fieldChoices':{'name':'b'}}),
 ('contactNotificationSchema', M+'Contacts\\Schemas::notification', {'type':'MOVEMENTS','email':'A@B.COM'}),
 ('consultationCreateSchema', M+'Consultations\\Schemas::create', {'clientIds':['c'],'subject':'Assunto','noteHtml':'<p>x</p>','matterId':'','responsibleId':'u'}),
 ('consultationUpdateSchema', M+'Consultations\\Schemas::update', {'clientIds':['c'],'subject':'Assunto'}),
 ('consultationNoteSchema', M+'Consultations\\Schemas::note', {'contentHtml':'x','occurredAt':DT}),
 ('consultationListQuerySchema', M+'Consultations\\Schemas::listQuery', {'limit':'5','status':'ALL','from':D,'to':''}),
 ('consultationConvertSchema', M+'Consultations\\Schemas::convert', {'type':'CASE'}),
 ('portalProfileSchema', M+'Portal\\Schemas::profile', {'phones':[{'number':'1'}],'emails':[{'address':'a@b.com'}],'addresses':[]}),
 ('kanbanBoardSchema', A+'Kanban::kanbanBoard', {'name':'Quadro','columns':[{'name':'A','position':'1','mapsToStatus':''}]}),
 ('kanbanCardsQuery', A+'Kanban::kanbanCardsQuery', {'from':D,'to':DT,'responsibleIds':'a,b','types':'TASK','limit':'5'}),
 ('kanbanMoveSchema', A+'Kanban::kanbanMove', {'columnId':'c','position':'2'}),
 ('workflowSchema', A+'Workflows::workflow', {'title':'Fluxo','description':'d','steps':[{'title':'Passo','days':'3','sign':-1,'responsibleMode':'SPECIFIC_USER','responsibleUserId':'u'}]}),
 ('workflowPreviewSchema', A+'Workflows::workflowPreview', {'baseDate':D}),
 ('inline:draftPreview', A+'Workflows::draftPreview', {'baseDate':D,'steps':[{'sign':'-1','days':'2'}]}),
 ('workspaceCalendarQuery', A+'Workspace::workspaceCalendarQuery', {}),
 ('activityCreateSchema', A+'Activities::activityCreate', {'type':'EVENT','title':'Reunião','startAt':DT,'endAt':'2026-03-10T11:00:00-03:00','responsibleId':'u','externalEmails':['A@B.COM'],'meetingUrl':'https://x.y','alertAmount':'2','alertUnit':'HOURS','priority':'1'}),
 ('activityUpdateSchema', A+'Activities::activityUpdate', {'title':'T','version':'3','dueDate':''}),
 ('activityRecordSchema', A+'Activities::activityRecord', {'contentHtml':'x','matterId':'m','date':D,'time':'10:00'}),
 ('activityScopeQuery', A+'Activities::activityScopeQuery', {'scope':'following'}),
 ('activityListQuery', A+'Activities::activityListQuery', {'types':'TASK,EVENT','status':'OVERDUE','from':D,'to':DT,'responsibleIds':'a, b','includeOverdue':'1','priority':'2','limit':'10'}),
 ('activityQuickSchema', A+'Activities::activityQuick', {'dueDate':D}),
 ('activityCompleteSchema', A+'Activities::activityComplete', {'result':'ok'}),
 ('inline:activityCancel', A+'Activities::activityCancel', {'result':'ok','sourceMovementId':'m'}),
 ('rescheduleSchema', A+'Activities::reschedule', {'preset':'DATE','date':D}),
 ('checklistSchema', A+'Activities::checklist', {'title':'C','items':[{'text':'i'}]}),
 ('commentSchema', A+'Activities::comment', {'text':'oi','mentions':['u']}),
 ('applyWorkflowSchema', A+'Activities::applyWorkflow', {'workflowId':'w'}),
 ('taskListSchema', A+'Activities::taskList', {'name':'Lista'}),
 ('taskListReorderSchema', A+'Activities::taskListReorder', {'ids':['a']}),
 ('holidaySchema', A+'Activities::holiday', {'date':D,'name':'F','scope':'MUNICIPAL','uf':'SP','city':'X'}),
 ('inline:holidayList', A+'Activities::holidayListQuery', {'year':'2026'}),
 ('alertListQuery', A+'Activities::alertListQuery', {'category':'DEADLINE','unread':'true','limit':'10'}),
 ('alertImportantSchema', A+'Activities::alertImportant', {'important':True}),
 ('myActivitiesQuery', A+'Activities::myActivitiesQuery', {'period':'TODAY','responsibleIds':'a','scope':'ALL'}),
 ('inline:summaryQuery', None, {'responsibleIds':'a,b'}),
 ('activityTitleItemSchema', A+'Activities::activityTitleItem', {'name':'N','defaultDescription':'d'}),
 ('inline:toggleItem', None, {'done':True}),
 ('inline:alertBulk', M+'Alerts\\AlertsController::bulkBody', {'category':'DEADLINE','important':True}),
 ('inline:vote', M+'Alerts\\AlertsController::voteBody', {'vote':'UP'}),
 ('inline:alertRead', None, {'createdAt':'2026-03-10T10:00:00.000Z'}),
 ('inline:searchQuery', M+'Search\\Schemas::searchQuery', {'q':'x','type':'task','limit':'5'}),
 ('inline:suggestQuery', M+'Search\\Schemas::suggestQuery', {'type':'client','q':'x','limit':'5'}),
 ('inline:createRole', M+'Search\\Schemas::createRole', {'name':'Autor','oppositeName':'Réu'}),
 ('inline:periodQuery', M+'Dashboards\\DashboardsController::periodQuery', {'period':'year','responsibleIds':'a'}),
 ('inline:overviewQuery', M+'Dashboards\\DashboardsController::overviewQuery', {'period':'2026','clientId':'c'}),
 ('matterSchema', M+'Matters\\Schemas::matter', {'type':'LAWSUIT','parties':[{'contactId':'c','roleId':'r','isClient':True,'isMainClient':True}],'cnjNumber':'0000001-02.2026.8.26.0100','responsibleId':'u','claimValue':'10.5','distributedAt':D,'tribunalUrl':'https://x.y','visibility':'TEAM','teamId':'t'}),
 ('matterLookupSchema', M+'Matters\\Schemas::matterLookup', {'cnjNumber':'0000001-02.2026.8.26.0100'}),
 ('matterFiltersSchema', M+'Matters\\Schemas::matterFilters', {'status':'ALL','lastMovement':{'kind':'CREATED','from':D,'to':''},'responsibleIds':['u'],'monitorStatus':['LINKED'],'instances':['FIRST'],'q':' x '}),
 ('matterSearchSchema', M+'Matters\\Schemas::matterSearch', {'limit':'10','cursor':None,'sort':'title'}),
 ('matterBulkSchema', M+'Matters\\Schemas::matterBulk', {'action':'CHANGE_CLIENT','ids':['a'],'params':{'clientId':'c'}}),
 ('matterImportantSchema', M+'Matters\\Schemas::matterImportant', {'important':False}),
 ('matterHonoraryBannerSchema', M+'Matters\\Schemas::matterHonoraryBanner', {}),
 ('matterCurrentInstanceSchema', M+'Matters\\Schemas::matterCurrentInstance', {'instance':'FIRST'}),
 ('matterAttachSchema', M+'Matters\\Schemas::matterAttach', {'childId':'c'}),
 ('matterAttachToSchema', M+'Matters\\Schemas::matterAttachTo', {'parentId':'c'}),
 ('matterPartyUpsertSchema', M+'Matters\\Schemas::matterPartyUpsert', {'contactName':'Fulano','roleId':'r','isClient':True}),
 ('matterInstanceSchema', M+'Matters\\Schemas::matterInstance', {'kind':'APPEAL','mode':'AUTO','instance':'SECOND','courtId':'c','searchType':'CNJ','cnjNumber':'0000001-02.2026.8.26.0100'}),
 ('movementSchema', M+'Matters\\Schemas::movement', {'contentHtml':'x','date':D,'time':'09:30','shareWithClient':True}),
 ('movementsQuerySchema', M+'Matters\\Schemas::movementsQuery', {'limit':'10','source':'MANUAL'}),
 ('movementPositionQuerySchema', M+'Matters\\Schemas::movementPositionQuery', {'q':'x','source':'ALL'}),
 ('demandSchema', M+'Matters\\Schemas::demand', {'subject':'S','originalValue':1000,'baseDate':D,'interestType':'1','interestPct':'1,5','risk':'2','provisionPct':50}),
]
EMO='\U0001F600'
PALETTE=['__ABSENT__',None,'','   ',' x ','abc','0','1','2','-1','1.5','1e3',' 7 ','0x10',0,1,2,-1,1.5,True,False,'true','false','1',[],{},['a'],['a','a'],'a,b',
 D,'2026-02-30','2026-3-1','10/03/2026',DT,'2026-03-10T10:00:00Z','2026-03-10T10:00:00','2026-03-10T10:00:00.123456Z','2026-03-10T10:00:00Z\n','2026-03-10\n',
 'A@B.COM','a@b.com\n',' a@b.com ','a..b@c.com','MALE','male','x'*2,'99:99','23:59','24:00','https://x','http://a b','javascript:x','SP','sp','ACTIVE','00000000000','529.982.247-25','52998224725','11222333000181',
 'UTC','america/sao_paulo','Etc/GMT+3','+03:00',' x ','x​',EMO]
LENS=[1,2,3,5,6,10,25,26,30,31,32,43,44,59,60,61,80,81,100,101,116,117,120,121,128,129,200,201,256,257,300,301,500,501,512,513,2000,2001,5000,5001,10000,10001,16384,16385]
def strings_for_len():
    out=[]
    for n in LENS:
        out.append('a'*n)
        if n%2==0: out.append(EMO*(n//2))
        out.append(EMO*(n//2)+'a'*(n%2) if n>1 else 'é')
    return out
cases=[]
for ts,php,base in PAIRS:
    if php is None: continue
    cases.append({'ts':ts,'php':php,'input':base,'name':'base'})
    cases.append({'ts':ts,'php':php,'input':{},'name':'empty'})
    cases.append({'ts':ts,'php':php,'input':dict(base,__extra__='x'),'name':'extra'})
    keys=list(base.keys())
    def mutate(path, val):
        c=copy.deepcopy(base); t=c
        for k in path[:-1]: t=t[k]
        if val=='__ABSENT__':
            t.pop(path[-1],None)
        else: t[path[-1]]=val
        return c
    def walk(obj,path):
        for k,v in list(obj.items()):
            yield path+[k]
            if isinstance(v,dict): yield from walk(v,path+[k])
            if isinstance(v,list) and v and isinstance(v[0],dict):
                yield from walk(v[0],path+[k,0])
    for path in walk(base,[]):
        vals=PALETTE+strings_for_len()
        for v in vals:
            cases.append({'ts':ts,'php':php,'input':mutate(path,v),'name':'.'.join(map(str,path))})
json.dump(cases,open(sys.argv[1],'w'),ensure_ascii=False)
print(len(cases))
