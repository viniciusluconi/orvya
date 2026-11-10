#!/usr/bin/env bash
# Portal do cliente: cliente@silva.demo só vê o próprio contato; sessão de portal × rotas de escritório e vice-versa.
source /root/orvya-php/review/lib.sh
login cliente@silva.demo >/dev/null
S=cmw9u1jse4hwe07pfocpviihi; O=cmw9u1uvz4jid07pfh6rtwygy
CID=cmw9u1jvf4hxq07pfiu9d05gd
OWN_M=cmw9u1kva4i3807pf76kjez1h
DOC_NOT_SHARED=cmw9u1tpc4j6d07pf3yxrzmbr; DOC_SHARED=cmw9u27654l8507pfza356cle
OTHER_M=$(sql "SELECT id FROM \"Matter\" WHERE \"tenantId\"='$S' AND id NOT IN (SELECT \"matterId\" FROM \"MatterParty\" WHERE \"contactId\"='$CID') AND \"deletedAt\" IS NULL LIMIT 1")
OTHER_DOC=$(sql "SELECT id FROM \"Document\" WHERE \"tenantId\"='$S' AND \"shareWithClient\" AND \"deletedAt\" IS NULL AND (\"contactId\" IS NULL OR \"contactId\"<>'$CID') AND (\"matterId\" IS NULL OR \"matterId\" NOT IN (SELECT \"matterId\" FROM \"MatterParty\" WHERE \"contactId\"='$CID' AND \"isClient\")) LIMIT 1")
OLIV_M=$(sql "SELECT id FROM \"Matter\" WHERE \"tenantId\"='$O' LIMIT 1"); OLIV_DOC=$(sql "SELECT id FROM \"Document\" WHERE \"tenantId\"='$O' AND \"shareWithClient\" LIMIT 1")
c() { grep -o 'HTTP [0-9]*$'; }
echo "outro processo Silva=$OTHER_M  doc compartilhado de outro cliente=$OTHER_DOC  oliveira=$OLIV_M/$OLIV_DOC"
printf '%-55s %s\n' "GET /portal/me" "$(req GET /portal/me | c)"
r=$(req GET /portal/matters); printf '%-55s %s  ids=%s\n' "GET /portal/matters" "$(echo "$r" | c)" "$(echo "$r" | grep -o '"id":"[a-z0-9]*"' | sort -u | tr '\n' ' ')"
r=$(req GET /portal/matters/$OWN_M); printf '%-55s %s  movs=%s docs=%s\n' "GET /portal/matters/<próprio>" "$(echo "$r" | c)" "$(echo "$r" | python3 -c 'import sys,json;d=json.loads(sys.stdin.read().rsplit("\n",2)[0]);print(len(d["movements"]))' 2>/dev/null)" "$(echo "$r" | grep -o "$DOC_NOT_SHARED\|$DOC_SHARED" | sort -u | tr '\n' ' ')"
echo "   movimentos compartilhados no banco: $(sql "SELECT count(*) FROM \"Movement\" WHERE \"matterId\"='$OWN_M' AND \"shareWithClient\"")"
printf '%-55s %s\n' "GET /portal/matters/<outro processo Silva>" "$(req GET /portal/matters/$OTHER_M | c)"
printf '%-55s %s\n' "GET /portal/matters/<processo Oliveira>" "$(req GET /portal/matters/$OLIV_M | c)"
printf '%-55s %s\n' "GET /portal/documents/<não compartilhado>/download" "$(req GET /portal/documents/$DOC_NOT_SHARED/download "" -o /dev/null | c)"
printf '%-55s %s\n' "GET /portal/documents/<compartilhado próprio>/download" "$(req GET /portal/documents/$DOC_SHARED/download "" -o /dev/null | c)"
printf '%-55s %s\n' "GET /portal/documents/<de outro cliente>/download" "$(req GET /portal/documents/$OTHER_DOC/download "" -o /dev/null | c)"
printf '%-55s %s\n' "GET /portal/documents/<Oliveira>/download" "$(req GET /portal/documents/$OLIV_DOC/download "" -o /dev/null | c)"
r=$(req GET /portal/invoices); printf '%-55s %s  clientIds=%s\n' "GET /portal/invoices" "$(echo "$r" | c)" "$(echo "$r" | grep -o '"id":"[^"]*"' | wc -l)"
echo "   faturas no banco para o contato: $(sql "SELECT count(*) FROM \"Bill\" WHERE \"clientId\"='$CID' AND status<>'CANCELED'")  total escritório: $(sql "SELECT count(*) FROM \"Bill\" WHERE \"tenantId\"='$S'")"
echo "-- sessão de portal em rotas de escritório (esperado 404)"
for p in /matters /contacts /contacts/$CID /documents/$DOC_SHARED /activities /workspace/summary /office /events/stream /me/profile /auth/sessions /search?q=a /lookups/members; do
  printf '   %-50s %s\n' "$p" "$(req GET "$p" "" -m 5 | c)"
done
printf '   %-50s %s\n' "PUT /contacts/$CID" "$(req PUT /contacts/$CID '{"name":"REV-x"}' | c)"
printf '   %-50s %s\n' "POST /auth/switch-tenant" "$(req POST /auth/switch-tenant "{\"tenantId\":\"$S\"}" | c)"
echo "-- sessão de escritório em rotas de portal (esperado 404)"
use coordenador@silva.demo
for p in /portal/me /portal/matters /portal/matters/$OWN_M /portal/invoices /portal/documents/$DOC_SHARED/download; do
  printf '   %-50s %s\n' "$p" "$(req GET "$p" "" -o /dev/null | c)"
done
