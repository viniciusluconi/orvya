#!/usr/bin/env bash
# Impersonação READ_ONLY do escritório Oliveira pelo superadmin (jar separado), escritas bloqueadas, /superadmin bloqueado, retorno.
# Não faz escrita destrutiva: só inicia e encerra a impersonação (registra auditoria).
source /root/orvya-php/review/lib.sh
O=cmw9u1uvz4jid07pfh6rtwygy
c() { grep -o 'HTTP [0-9]*$'; }
use superadmin@orvya.demo
cp "$REV_JAR" "$JARDIR/imp-ro.txt"; use imp-ro
echo "início READ_ONLY: $(req POST /superadmin/tenants/$O/impersonate '{"mode":"READ_ONLY","reason":"REV-aut revisao de autorizacao","minutes":5}' | tr '\n' ' ' | cut -c1-200)"
echo "auth/me: $(req GET /auth/me | tr -d '\n' | grep -o '"impersonat[^,]*,[^,]*' | head -3 | tr '\n' ' ')"
OM=$(sql "SELECT id FROM \"Matter\" WHERE \"tenantId\"='$O' LIMIT 1"); OA=$(sql "SELECT id FROM \"Alert\" WHERE \"tenantId\"='$O' LIMIT 1")
printf '   %-55s %s\n' "GET /matters/<Oliveira>" "$(req GET /matters/$OM | c)"
printf '   %-55s %s\n' "GET /matters/<Silva> (outro escritório)" "$(req GET /matters/cmw9u1ld74i5907pf15w3lu7x | c)"
for x in "PUT /matters/$OM {\"title\":\"REV-x\"}" "POST /contacts {\"name\":\"REV-x\",\"kind\":\"PERSON\"}" "POST /alerts/$OA/read {}" "POST /alerts/read-all {}" "PUT /me/preferences {}" "PUT /office {\"name\":\"REV-x\"}" "POST /auth/switch-tenant {\"tenantId\":\"cmw9u1jse4hwe07pfocpviihi\"}" "PUT /auth/password {\"currentPassword\":\"x\",\"newPassword\":\"y\"}" "POST /office/security/logout-all {}"; do
  set -- $x; r=$(req "$1" "$2" "$3"); printf '   %-55s %s %s\n' "$1 $2" "$(echo "$r" | c)" "$(echo "$r" | grep -o '"code":"[A-Z_]*"')"
done
printf '   %-55s %s\n' "GET /superadmin/tenants (sessão impersonada)" "$(req GET /superadmin/tenants | c)"
printf '   %-55s %s\n' "GET /superadmin/overview" "$(req GET /superadmin/overview | c)"
echo "fim: $(req POST /auth/impersonation/end '{}' | tr '\n' ' ' | cut -c1-200)"
echo "fim (rota superadmin): $(req POST /superadmin/impersonation/end '{}' | tr '\n' ' ' | cut -c1-200)"
printf '   %-55s %s\n' "GET /superadmin/tenants após o retorno" "$(req GET /superadmin/tenants | c)"
echo "-- usuário comum em /superadmin (esperado 404 para platformRole NONE)"
use coordenador@silva.demo
for p in /superadmin/tenants /superadmin/overview /superadmin/users "/superadmin/tenants/$O"; do printf '   %-55s %s\n' "$p" "$(req GET "$p" | c)"; done
printf '   %-55s %s\n' "POST /superadmin/tenants/$O/impersonate" "$(req POST /superadmin/tenants/$O/impersonate '{"mode":"READ_WRITE","reason":"REV-aut tentativa indevida"}' | c)"
printf '   %-55s %s\n' "POST /superadmin/impersonation/end (sem impersonação)" "$(req POST /superadmin/impersonation/end '{}' | c)"
