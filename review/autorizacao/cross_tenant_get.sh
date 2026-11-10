#!/usr/bin/env bash
# Leitura entre escritórios: coordenador@silva.demo acessa IDs reais do Oliveira e compara com ID inexistente.
# Uso: bash review/autorizacao/cross_tenant_get.sh  (requer login prévio de coordenador@silva.demo)
source /root/orvya-php/review/lib.sh
use coordenador@silva.demo
FAKE=cmw9u1zzzzzzzzzzzzzzzzzzz
O=cmw9u1uvz4jid07pfh6rtwygy
q() { sql "SELECT id FROM \"$1\" WHERE \"tenantId\"='$O' ${2:-} LIMIT 1"; }
MATTER=$(q Matter); CONTACT=$(q Contact); DOC=$(q Document "AND \"storageKey\" IS NOT NULL"); [ -z "$DOC" ] && DOC=$(q Document)
HON=$(q Honorary); EXP=$(q Expense); ACT=$(q Activity); WF=$(q Workflow); AL=$(q Alert); KB=$(q KanbanBoard); KC=$(q KanbanColumn)
TEAM=$(q Team); MEM=$(q Membership); CONS=$(q Consultation); MOV=$(q Movement); PARTY=$(q MatterParty); FA=$(q FinancialAccount)
FE=$(q FinancialEntry); TPL=$(q DocumentTemplate); BILL=$(q Bill); CC=$(q CostCenter); TR=$(q Transfer); LM=$(q LawsuitMonitor)
PUB=$(q Publication); CHK=$(q Checklist); OUSER=cmw9u1uvn4jic07pfnbnt62wi
norm() { sed -E 's/"requestId":"[^"]*"//g; s/'"$1"'/<ID>/g'; }
probe() {
  local tpl="$1" id="$2"
  local p1=${tpl//@/$id} p2=${tpl//@/$FAKE}
  local r1 r2; r1=$(req GET "$p1" | norm "$id" | tr -d '\n' | head -c 400); r2=$(req GET "$p2" | norm "$FAKE" | tr -d '\n' | head -c 400)
  local same=DIFF; [ "$r1" = "$r2" ] && same=IGUAL
  printf '%-6s %-55s real=[%s] fake=[%s]\n' "$same" "$tpl" "$(echo "$r1" | grep -o 'HTTP [0-9]*$')" "$(echo "$r2" | grep -o 'HTTP [0-9]*$')"
  [ "$same" = DIFF ] && { echo "   real: ${r1:0:300}"; echo "   fake: ${r2:0:300}"; }
}
probe /matters/@ "$MATTER"
probe /matters/@/overview "$MATTER"
probe /matters/@/report "$MATTER"
probe /matters/@/parties "$MATTER"
probe /matters/@/parties/export "$MATTER"
probe /matters/@/instances "$MATTER"
probe /matters/@/movements "$MATTER"
probe /matters/@/movements/$MOV/position "$MATTER"
probe /matters/@/demands "$MATTER"
probe /matters/@/demands/export "$MATTER"
probe /matters/@/hearing-suggestions "$MATTER"
probe "/documents?matterId=@" "$MATTER"
probe "/activities?matterId=@" "$MATTER"
probe "/honoraries?matterId=@" "$MATTER"
probe "/movements?matterId=@" "$MATTER"
probe /contacts/@ "$CONTACT"
probe /contacts/@/summary "$CONTACT"
probe /contacts/@/related/matters "$CONTACT"
probe /contacts/@/notifications "$CONTACT"
probe "/documents?contactId=@" "$CONTACT"
probe /documents/@ "$DOC"
probe /documents/@/download "$DOC"
probe /documents/@/export "$DOC"
probe /document-templates/@ "$TPL"
probe /document-templates/@/download "$TPL"
probe /honoraries/@ "$HON"
probe /expenses/@ "$EXP"
probe /expenses/@/attachments/0 "$EXP"
probe /financial/accounts/@ "$FA"
probe /activities/@ "$ACT"
probe /activities/@/checklists "$ACT"
probe /activities/@/comments "$ACT"
probe /activities/@/history "$ACT"
probe /workflows/@ "$WF"
probe /kanban/boards/@ "$KB"
probe /kanban/boards/@/summary "$KB"
probe /kanban/boards/@/columns/$KC/cards "$KB"
probe /office/teams/@ "$TEAM"
probe /consultations/@ "$CONS"
probe /consultations/@/report "$CONS"
probe /users/@/photo "$OUSER"
echo "--- rotas restantes com {id} (descobertas no mapa)"
