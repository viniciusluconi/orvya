#!/usr/bin/env bash
# Escrita entre escritórios, 2ª rodada: corpos válidos (que passam no schema) com um único ID estrangeiro por vez.
# Cada linha "controle" usa só IDs do Silva e deve dar 2xx; as demais devem dar 4xx.
source /root/orvya-php/review/lib.sh
use coordenador@silva.demo
O=cmw9u1uvz4jid07pfh6rtwygy
q() { sql "SELECT id FROM \"$1\" WHERE \"tenantId\"='$O' ${2:-} LIMIT 1"; }
OM=$(q Matter); OC=$(q Contact); OU=cmw9u1uvn4jic07pfnbnt62wi; OCONS=$(q Consultation); OHON=$(q Honorary); OEXP=$(q Expense)
OTPL=$(q DocumentTemplate); OMEM=$(q Membership "AND \"isCustomerPortal\"=false AND \"userId\"<>'$OU'"); OPORTAL=$(q Membership "AND \"isCustomerPortal\"")
OTEAM=$(q Team); OACT=$(q Activity); OTL=$(q TaskList); OKB=$(q KanbanBoard); OKC=$(q KanbanColumn); OTI=$(q ActivityTitleItem)
ME=cmw9u1jri4hwd07pfpwkhhj0c; SM=cmw9u1ld74i5907pf15w3lu7x; SC=cmw9u1jvf4hxq07pfiu9d05gd; TL=cmw9u1jtd4hxe07pf8uv13lf2
TI=task_title_a887b16fc0a30602240c703da34227ca; STEAM=cmw9u1kt54i3207pfshhkqbd6; STPL=cmw9u1toe4j6907pfltnmi4us
SC2=$(sql "SELECT id FROM \"Contact\" WHERE \"tenantId\"='cmw9u1jse4hwe07pfocpviihi' AND id<>'$SC' AND \"deletedAt\" IS NULL AND name LIKE 'REV-%' LIMIT 1")
show() { local label="$1"; shift; local r; r=$(req "$@"); local code; code=$(echo "$r" | grep -o 'HTTP [0-9]*$')
  local flag=ok; [[ "$code" == "HTTP 2"* ]] && flag='2xx'
  printf '%-5s %-52s %s  %s\n' "$flag" "$label" "$code" "$(echo "$r" | head -1 | sed -E 's/"requestId":"[^"]*"//' | cut -c1-170)"; }
act() { echo "{\"type\":\"TASK\",\"title\":\"REV-aut2 $1\",\"titleItemId\":\"${4:-$TI}\",\"responsibleId\":\"${2:-$ME}\",\"taskListId\":\"${3:-$TL}\"$5}"; }
show "atividade controle" POST /activities "$(act ctl)"
show "atividade matterId estrangeiro" POST /activities "$(act m '' '' '' ",\"matterId\":\"$OM\"")"
show "atividade responsibleId estrangeiro" POST /activities "$(act r "$OU")"
show "atividade taskListId estrangeiro" POST /activities "$(act tl '' "$OTL")"
show "atividade titleItemId estrangeiro" POST /activities "$(act ti '' '' "$OTI")"
show "atividade consultationId estrangeiro" POST /activities "$(act c '' '' '' ",\"consultationId\":\"$OCONS\"")"
show "atividade parentActivityId estrangeiro" POST /activities "$(act p '' '' '' ",\"parentActivityId\":\"$OACT\"")"
show "atividade kanbanColumn estrangeira" POST /activities "$(act k '' '' '' ",\"kanbanBoardId\":\"$OKB\",\"kanbanColumnId\":\"$OKC\"")"
show "atividade participantIds estrangeiro" POST /activities "$(act part '' '' '' ",\"participantIds\":[\"$OU\"]")"
show "atividade equipe estrangeira" POST /activities "{\"type\":\"TASK\",\"title\":\"REV-aut2 team\",\"titleItemId\":\"$TI\",\"responsibleTeamId\":\"$OTEAM\",\"taskListId\":\"$TL\"}"
H() { echo "{\"kind\":\"FIXED\",\"items\":[{\"dueDate\":\"2026-12-01\",\"value\":10,\"description\":\"REV-aut2\"}],\"matterId\":\"$1\",\"clientId\":\"$2\",\"responsibleId\":\"$3\"$4}"; }
show "honorário controle" POST /honoraries "$(H $SM $SC $ME)"
show "honorário matter estrangeiro" POST /honoraries "$(H $OM $SC $ME)"
show "honorário client estrangeiro" POST /honoraries "$(H $SM $OC $ME)"
show "honorário responsible estrangeiro" POST /honoraries "$(H $SM $SC $OU)"
show "honorário consultation estrangeira" POST /honoraries "{\"kind\":\"FIXED\",\"items\":[{\"dueDate\":\"2026-12-01\",\"value\":10,\"description\":\"REV-aut2\"}],\"consultationId\":\"$OCONS\",\"clientId\":\"$SC\",\"responsibleId\":\"$ME\"}"
E() { echo "{\"items\":[{\"date\":\"2026-11-01\",\"value\":5,\"description\":\"REV-aut2\"}],\"matterId\":\"$1\",\"clientId\":\"$2\",\"responsibleId\":\"$3\"}"; }
show "despesa controle" POST /expenses "$(E $SM $SC $ME)"
show "despesa matter estrangeiro" POST /expenses "$(E $OM $SC $ME)"
show "despesa client estrangeiro" POST /expenses "$(E $SM $OC $ME)"
show "PUT despesa própria -> matter estrangeiro" PUT /expenses/$(sql "SELECT id FROM \"Expense\" WHERE \"tenantId\"='cmw9u1jse4hwe07pfocpviihi' AND \"matterId\"='$SM' LIMIT 1") "{\"matterId\":\"$OM\"}"
show "fatura com honorário estrangeiro" POST /financial/bills "{\"clientId\":\"$SC\",\"honoraryIds\":[\"$OHON\"],\"dueDate\":\"2026-12-10\"}"
show "fatura com despesa estrangeira" POST /financial/bills "{\"clientId\":\"$SC\",\"expenseIds\":[\"$OEXP\"],\"dueDate\":\"2026-12-10\"}"
show "fatura client estrangeiro" POST /financial/bills "{\"clientId\":\"$OC\",\"honoraryIds\":[\"$OHON\"],\"dueDate\":\"2026-12-10\"}"
show "documento link controle" POST /documents/link "{\"description\":\"REV-aut2 link\",\"url\":\"https://example.test/x\",\"matterId\":\"$SM\"}"
show "documento link matter estrangeiro" POST /documents/link "{\"description\":\"REV-aut2 link\",\"url\":\"https://example.test/x\",\"matterId\":\"$OM\"}"
show "documento link contact estrangeiro" POST /documents/link "{\"description\":\"REV-aut2 link\",\"url\":\"https://example.test/x\",\"contactId\":\"$OC\"}"
show "documento link consultation estrangeira" POST /documents/link "{\"description\":\"REV-aut2 link\",\"url\":\"https://example.test/x\",\"consultationId\":\"$OCONS\"}"
show "documento link responsible estrangeiro" POST /documents/link "{\"description\":\"REV-aut2 link\",\"url\":\"https://example.test/x\",\"matterId\":\"$SM\",\"responsibleId\":\"$OU\"}"
show "documento from-template estrangeiro" POST /documents/from-template "{\"templateId\":\"$OTPL\",\"matterId\":\"$SM\",\"clientId\":\"$SC\",\"title\":\"REV-aut2 tpl\"}"
show "documento from-template client estrangeiro" POST /documents/from-template "{\"templateId\":\"$STPL\",\"matterId\":\"$SM\",\"clientId\":\"$OC\",\"title\":\"REV-aut2 tpl\"}"
show "template render client estrangeiro" POST /document-templates/$STPL/render "{\"matterId\":\"$SM\",\"clientId\":\"$OC\"}"
show "template render matter estrangeiro" POST /document-templates/$STPL/render "{\"matterId\":\"$OM\",\"clientId\":\"$SC\"}"
show "consulta clientIds estrangeiro" POST /consultations "{\"clientIds\":[\"$OC\"],\"subject\":\"REV-aut2\",\"responsibleId\":\"$ME\"}"
show "consulta matter estrangeiro" POST /consultations "{\"clientIds\":[\"$SC\"],\"subject\":\"REV-aut2\",\"matterId\":\"$OM\",\"responsibleId\":\"$ME\"}"
show "consulta responsible estrangeiro" POST /consultations "{\"clientIds\":[\"$SC\"],\"subject\":\"REV-aut2\",\"responsibleId\":\"$OU\"}"
show "merge com contato estrangeiro" POST /contacts/merge "{\"keepId\":\"$SC\",\"mergeIds\":[\"$OC\"]}"
show "merge mantendo contato estrangeiro" POST /contacts/merge "{\"keepId\":\"$OC\",\"mergeIds\":[\"$SC\"]}"
show "attach filho estrangeiro" POST /matters/$SM/attach "{\"childId\":\"$OM\"}"
show "bulk CHANGE_CLIENT p/ contato estrangeiro" POST /matters/bulk "{\"ids\":[\"$SM\"],\"action\":\"CHANGE_CLIENT\",\"clientId\":\"$OC\"}"
show "bulk CHANGE_RESPONSIBLE estrangeiro" POST /matters/bulk "{\"ids\":[\"$SM\"],\"action\":\"CHANGE_RESPONSIBLE\",\"responsibleId\":\"$OU\"}"
show "bulk CLOSE processo estrangeiro" POST /matters/bulk "{\"ids\":[\"$OM\"],\"action\":\"CLOSE\"}"
show "PATCH membro estrangeiro" PATCH /office/members/$OMEM "{\"profile\":\"COLLABORATOR\"}"
show "DELETE membro estrangeiro" DELETE /office/members/$OMEM
show "resend-invite membro estrangeiro" POST /office/members/$OMEM/resend-invite "{}"
show "PATCH portal-client estrangeiro" PATCH /office/portal-clients/$OPORTAL "{\"status\":\"INACTIVE\"}"
show "PUT equipe estrangeira" PUT /office/teams/$OTEAM "{\"name\":\"REV-hack\",\"memberIds\":[\"$ME\"]}"
show "DELETE equipe estrangeira" DELETE /office/teams/$OTEAM
show "portal-client com contato estrangeiro" POST /office/portal-clients "{\"contactId\":\"$OC\",\"email\":\"rev-aut2-portal@example.test\"}"
show "switch-tenant p/ escritório sem vínculo" POST /auth/switch-tenant "{\"tenantId\":\"$O\"}"
show "kanban board PUT estrangeiro" PUT /kanban/boards/$OKB "{\"name\":\"REV-hack\"}"
show "task-list PUT estrangeira" PUT /task-lists/$OTL "{\"name\":\"REV-hack\"}"
show "DELETE task-list estrangeira" DELETE /task-lists/$OTL
echo "--- criados nesta rodada (devem ser só os controles):"
sql "SELECT 'Activity',id,\"tenantId\",\"matterId\" FROM \"Activity\" WHERE title LIKE 'REV-aut2%' UNION ALL SELECT 'Document',id,\"tenantId\",\"matterId\" FROM \"Document\" WHERE description LIKE 'REV-aut2%' UNION ALL SELECT 'Honorary',id,\"tenantId\",\"matterId\" FROM \"Honorary\" WHERE description LIKE 'REV-aut2%' OR id IN (SELECT id FROM \"Honorary\" WHERE \"createdAt\" > now() - interval '5 minutes') UNION ALL SELECT 'Consultation',id,\"tenantId\",\"matterId\" FROM \"Consultation\" WHERE subject LIKE 'REV-aut2%'"
echo "--- Oliveira intacto? (nome do time, membro):"
sql "SELECT name FROM \"Team\" WHERE id='$OTEAM'"; sql "SELECT profile,status FROM \"Membership\" WHERE id='$OMEM'"
