#!/usr/bin/env bash
# Escrita entre escritórios: coordenador@silva.demo cria/edita registros próprios usando IDs do Oliveira no corpo.
# Esperado: 4xx (422 campo inválido / 404). Qualquer 2xx é vazamento; o script mostra o registro criado.
source /root/orvya-php/review/lib.sh
use coordenador@silva.demo
O=cmw9u1uvz4jid07pfh6rtwygy
q() { sql "SELECT id FROM \"$1\" WHERE \"tenantId\"='$O' ${2:-} LIMIT 1"; }
OM=$(q Matter); OC=$(q Contact); OU=cmw9u1uvn4jic07pfnbnt62wi; OTEAM=$(q Team); OTL=$(q TaskList); OCONS=$(q Consultation)
OACT=$(q Activity); OKB=$(q KanbanBoard); OKC=$(q KanbanColumn); OPUB=$(q Publication); OMOV=$(q Movement); OTI=$(q ActivityTitleItem)
OWF=$(q Workflow); OTPL=$(q DocumentTemplate); OFA=$(q FinancialAccount); OFC=$(q FinancialCategory); OCC=$(q CostCenter); OFOLD=$(q Folder)
OHON=$(q Honorary); ODOC=$(q Document); OINST=$(q MatterInstance); OPARTY=$(q MatterParty)
ME=cmw9u1jri4hwd07pfpwkhhj0c; TL=cmw9u1jtd4hxe07pf8uv13lf2; SM=cmw9u1ld74i5907pf15w3lu7x; SC=cmw9u1jvf4hxq07pfiu9d05gd
SFA=cmw9u1jt34hx907pf13jk873n; SFC=cmw9u1jso4hwh07pf0y60sjg8
show() { local label="$1"; shift; local r; r=$(req "$@"); local code; code=$(echo "$r" | grep -o 'HTTP [0-9]*$');
  local flag=ok; [[ "$code" == "HTTP 2"* ]] && flag='!!! 2xx'
  printf '%-8s %-60s %s  %s\n' "$flag" "$label" "$code" "$(echo "$r" | head -1 | cut -c1-220)"; }
base() { echo "{\"type\":\"TASK\",\"title\":\"REV-aut $1\",\"responsibleId\":\"$ME\",\"taskListId\":\"$TL\"$2}"; }
show "atividade base (controle)" POST /activities "$(base controle)"
show "atividade matterId estrangeiro" POST /activities "$(base m ",\"matterId\":\"$OM\"")"
show "atividade responsibleId estrangeiro" POST /activities "{\"type\":\"TASK\",\"title\":\"REV-aut r\",\"responsibleId\":\"$OU\",\"taskListId\":\"$TL\"}"
show "atividade responsibleTeamId estrangeiro" POST /activities "$(base t ",\"responsibleTeamId\":\"$OTEAM\"")"
show "atividade taskListId estrangeiro" POST /activities "{\"type\":\"TASK\",\"title\":\"REV-aut tl\",\"responsibleId\":\"$ME\",\"taskListId\":\"$OTL\"}"
show "atividade consultationId estrangeiro" POST /activities "$(base c ",\"consultationId\":\"$OCONS\"")"
show "atividade parentActivityId estrangeiro" POST /activities "$(base p ",\"parentActivityId\":\"$OACT\"")"
show "atividade kanbanBoard/Column estrangeiro" POST /activities "$(base k ",\"kanbanBoardId\":\"$OKB\",\"kanbanColumnId\":\"$OKC\"")"
show "atividade sourcePublicationId estrangeiro" POST /activities "$(base pub ",\"sourcePublicationId\":\"$OPUB\"")"
show "atividade sourceMovementId estrangeiro" POST /activities "$(base mov ",\"sourceMovementId\":\"$OMOV\"")"
show "atividade titleItemId estrangeiro" POST /activities "$(base ti ",\"titleItemId\":\"$OTI\"")"
show "atividade participantIds estrangeiro" POST /activities "$(base part ",\"participantIds\":[\"$OU\"]")"
show "atividade contactIds estrangeiro" POST /activities "$(base ct ",\"contactIds\":[\"$OC\"]")"
show "kanban move card estrangeiro" POST /kanban/cards/$OACT/move "{\"columnId\":\"$OKC\",\"position\":0}"
show "apply-workflow estrangeiro" POST /activities/cmw9u1qta4is207pfiu0mwdk8/apply-workflow "{\"workflowId\":\"$OWF\"}"
show "workflow preview estrangeiro" POST /workflows/$OWF/preview "{}"
show "matter parties contato estrangeiro" POST /matters/$SM/parties "{\"contactId\":\"$OC\",\"role\":\"AUTHOR\"}"
show "matter attach-to estrangeiro" POST /matters/$SM/attach-to "{\"parentId\":\"$OM\"}"
show "matter attach estrangeiro" POST /matters/$SM/attach "{\"childIds\":[\"$OM\"]}"
show "matter current-instance estrangeira" PATCH /matters/$SM/current-instance "{\"instanceId\":\"$OINST\"}"
show "matter PUT parte estrangeira" PUT /matters/$SM/parties/$OPARTY "{\"role\":\"AUTHOR\"}"
show "matter DELETE parte estrangeira" DELETE /matters/$SM/parties/$OPARTY
show "contato merge estrangeiro" POST /contacts/merge "{\"targetId\":\"$SC\",\"sourceIds\":[\"$OC\"]}"
show "documento link a processo estrangeiro" POST /documents/link "{\"title\":\"REV-aut\",\"url\":\"https://example.test/x\",\"matterId\":\"$OM\"}"
show "documento draft contato estrangeiro" POST /documents/draft "{\"title\":\"REV-aut\",\"contactId\":\"$OC\"}"
show "documento folder estrangeiro" POST /documents/draft "{\"title\":\"REV-aut\",\"folderId\":\"$OFOLD\"}"
show "documento from-template estrangeiro" POST /documents/from-template "{\"templateId\":\"$OTPL\",\"matterId\":\"$SM\"}"
show "template render estrangeiro" POST /document-templates/$OTPL/render "{\"matterId\":\"$SM\"}"
show "template duplicate estrangeiro" POST /document-templates/$OTPL/duplicate "{}"
show "honorário matter estrangeiro" POST /honoraries "{\"description\":\"REV-aut\",\"matterId\":\"$OM\",\"contactId\":\"$SC\",\"type\":\"FIXED\",\"value\":10}"
show "honorário contact estrangeiro" POST /honoraries "{\"description\":\"REV-aut\",\"matterId\":\"$SM\",\"contactId\":\"$OC\",\"type\":\"FIXED\",\"value\":10}"
show "despesa matter estrangeiro" POST /expenses "{\"description\":\"REV-aut\",\"matterId\":\"$OM\",\"value\":10,\"date\":\"2026-11-01\"}"
show "lançamento conta estrangeira" POST /financial/entries "{\"type\":\"EXPENSE\",\"description\":\"REV-aut\",\"value\":1,\"dueDate\":\"2026-11-01\",\"accountId\":\"$OFA\",\"categoryId\":\"$SFC\"}"
show "lançamento categoria estrangeira" POST /financial/entries "{\"type\":\"EXPENSE\",\"description\":\"REV-aut\",\"value\":1,\"dueDate\":\"2026-11-01\",\"accountId\":\"$SFA\",\"categoryId\":\"$OFC\"}"
show "lançamento cost center estrangeiro" POST /financial/entries "{\"type\":\"EXPENSE\",\"description\":\"REV-aut\",\"value\":1,\"dueDate\":\"2026-11-01\",\"accountId\":\"$SFA\",\"categoryId\":\"$SFC\",\"costCenterId\":\"$OCC\"}"
show "lançamento contato estrangeiro" POST /financial/entries "{\"type\":\"EXPENSE\",\"description\":\"REV-aut\",\"value\":1,\"dueDate\":\"2026-11-01\",\"accountId\":\"$SFA\",\"categoryId\":\"$SFC\",\"contactId\":\"$OC\"}"
show "lançamento matter estrangeiro" POST /financial/entries "{\"type\":\"EXPENSE\",\"description\":\"REV-aut\",\"value\":1,\"dueDate\":\"2026-11-01\",\"accountId\":\"$SFA\",\"categoryId\":\"$SFC\",\"matterId\":\"$OM\"}"
show "transferência conta estrangeira" POST /financial/transfers "{\"fromAccountId\":\"$SFA\",\"toAccountId\":\"$OFA\",\"value\":1,\"date\":\"2026-11-01\"}"
show "consulta contato estrangeiro" POST /consultations "{\"title\":\"REV-aut\",\"contactId\":\"$OC\",\"responsibleId\":\"$ME\"}"
show "consulta matter estrangeiro" POST /consultations "{\"title\":\"REV-aut\",\"contactIds\":[\"$SC\"],\"matterId\":\"$OM\",\"responsibleId\":\"$ME\"}"
show "equipe com membro estrangeiro" POST /office/teams "{\"name\":\"REV-aut team\",\"memberIds\":[\"$OU\"]}"
show "movimentação manual em processo estrangeiro" POST /matters/$OM/movements "{\"contentHtml\":\"<p>x</p>\",\"date\":\"2026-11-01\"}"
show "PUT processo estrangeiro" PUT /matters/$OM "{\"title\":\"REV-hack\"}"
show "DELETE processo estrangeiro" DELETE /matters/$OM
show "DELETE contato estrangeiro" DELETE /contacts/$OC
show "PUT contato estrangeiro" PUT /contacts/$OC "{\"name\":\"REV-hack\"}"
show "close processo estrangeiro" POST /matters/$OM/close "{}"
show "important processo estrangeiro" PATCH /matters/$OM/important "{\"important\":true}"
show "DELETE documento estrangeiro" DELETE /documents/$ODOC
show "PUT honorário estrangeiro" PUT /honoraries/$OHON "{\"description\":\"REV-hack\"}"
show "complete atividade estrangeira" POST /activities/$OACT/complete "{}"
show "comentário em atividade estrangeira" POST /activities/$OACT/comments "{\"bodyHtml\":\"<p>x</p>\"}"
show "alerta read estrangeiro" POST /alerts/$(q Alert)/read "{}"
show "matters/bulk estrangeiro" POST /matters/bulk "{\"ids\":[\"$OM\"],\"action\":\"important\",\"value\":true}"
show "contact notifications estrangeiro" POST /contacts/$OC/notifications "{\"channel\":\"EMAIL\",\"value\":\"a@b.c\"}"
show "PUT activities/records estrangeiro" PUT /activities/records/$OACT "{\"title\":\"REV-hack\"}"
show "PATCH quick atividade estrangeira" PATCH /activities/$OACT/quick "{\"title\":\"REV-hack\"}"
echo "--- linhas REV-aut criadas (tenant/vínculos):"
sql "SELECT id,\"tenantId\",\"matterId\",\"responsibleId\",\"taskListId\",\"consultationId\",\"parentActivityId\",\"kanbanColumnId\" FROM \"Activity\" WHERE title LIKE 'REV-aut%' ORDER BY \"createdAt\" DESC LIMIT 20"
