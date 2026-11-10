#!/usr/bin/env bash
# CSRF e limites de tentativa (moderado). Usa X-Forwarded-For com IP de documentação (TEST-NET-3) para não
# consumir o balde por IP compartilhado pelos outros revisores (o host é rede privada, portanto proxy confiável,
# como no original com trust proxy 'loopback, linklocal, uniquelocal').
source /root/orvya-php/review/lib.sh
c() { grep -o 'HTTP [0-9]*$'; }
use coordenador@silva.demo
T=$(_csrf "$REV_JAR")
echo "-- CSRF"
printf '   %-45s %s\n' "POST /contacts sem X-CSRF-Token" "$(_curl "$REV_JAR" -H 'Content-Type: application/json' -X POST "$BASE/contacts" -d '{}' -w '\nHTTP %{http_code}\n' | tr '\n' ' ' | cut -c1-160)"
printf '   %-45s %s\n' "POST /contacts token errado" "$(_curl "$REV_JAR" -H 'X-CSRF-Token: errado' -H 'Content-Type: application/json' -X POST "$BASE/contacts" -d '{}' -w '\nHTTP %{http_code}\n' | tr '\n' ' ' | cut -c1-160)"
printf '   %-45s %s\n' "DELETE /auth/sessions/x sem token" "$(_curl "$REV_JAR" -X DELETE "$BASE/auth/sessions/x" -w '\nHTTP %{http_code}\n' | c)"
printf '   %-45s %s\n' "POST /auth/login sem cookie/token" "$(curl -s -m 20 -H 'Content-Type: application/json' -X POST "$BASE/auth/login" -d '{"email":"x@y.z","password":"a"}' -w '\nHTTP %{http_code}\n' | tr '\n' ' ' | cut -c1-160)"
printf '   %-45s %s\n' "GET /ical/x.ics (SkipCsrf, GET)" "$(curl -s -m 20 "$BASE/ical/xxxxxxxx.ics" -w '\nHTTP %{http_code}\n' | c)"
echo "-- login: par e-mail+IP (5 em 15 min) com e-mail inexistente"
J=$(mktemp); _curl "$J" "$BASE/auth/csrf" -o /dev/null; JT=$(_csrf "$J")
for i in $(seq 1 7); do
  r=$(_curl "$J" -H "X-Forwarded-For: 203.0.113.$((RANDOM % 200 + 10))" -H "X-CSRF-Token: $JT" -H 'Content-Type: application/json' -X POST "$BASE/auth/login" -d '{"email":"rev-aut-inexistente@example.test","password":"errada-123"}' -w '\nHTTP %{http_code}\n')
  echo "   tentativa $i (IP variando): $(echo "$r" | c) $(echo "$r" | grep -o '"code":"[A-Z_]*"')"
done
XFF=203.0.113.77
for i in $(seq 1 7); do
  r=$(_curl "$J" -H "X-Forwarded-For: $XFF" -H "X-CSRF-Token: $JT" -H 'Content-Type: application/json' -X POST "$BASE/auth/login" -d '{"email":"rev-aut-inexistente2@example.test","password":"errada-123"}' -w '\nHTTP %{http_code}\n')
  echo "   tentativa $i (IP fixo $XFF): $(echo "$r" | c) $(echo "$r" | grep -o '"code":"[A-Z_]*"')"
done
echo "-- código de login: cooldown de 60 s por e-mail"
for i in 1 2; do
  r=$(_curl "$J" -H "X-Forwarded-For: 203.0.113.88" -H "X-CSRF-Token: $JT" -H 'Content-Type: application/json' -X POST "$BASE/auth/login/code" -d '{"email":"rev-aut-inexistente3@example.test"}' -w '\nHTTP %{http_code}\n')
  echo "   envio $i: $(echo "$r" | c) $(echo "$r" | head -1 | cut -c1-120)"
done
echo "-- convite: token inválido"
printf '   %-45s %s\n' "GET /auth/invite/<inválido>" "$(_curl "$J" "$BASE/auth/invite/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" -w '\nHTTP %{http_code}\n' | tr '\n' ' ' | cut -c1-160)"
rm -f "$J"
