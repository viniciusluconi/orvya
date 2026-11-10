#!/usr/bin/env bash
# Uso: ip-probe.sh <rótulo>  — login no demo com X-Forwarded-For forjado e IP gravado na sessão.
cd "$(dirname "$0")/../../.."
J=$(mktemp); B=http://127.0.0.1:8088/api/v1
curl -s -c $J -b $J $B/auth/csrf -o /dev/null; sed -i 's/\tTRUE\t/\tFALSE\t/' $J
T=$(awk '$6=="orvya_csrf"{print $7}' $J | tail -1)
code=$(curl -s -c $J -b $J -o /dev/null -w '%{http_code}' -H "X-CSRF-Token: $T" -H 'Content-Type: application/json' -H 'X-Forwarded-For: 127.0.0.1' -X POST $B/auth/login -d '{"email":"coordenador@silva.demo","password":"Orvya-Dev-2026!"}')
ip=$(docker compose exec -T postgres psql -U orvya -d orvya -tAc "select ip from \"Session\" s join \"User\" u on u.id=s.\"userId\" where u.email='coordenador@silva.demo' order by s.\"createdAt\" desc limit 1")
# Limite por IP: 12 logins errados com e-mails distintos, todos forjando 127.0.0.1 (isento).
codes=""; for i in $(seq 1 12); do codes="$codes $(curl -s -b $J -o /dev/null -w '%{http_code}' -H "X-CSRF-Token: $T" -H 'Content-Type: application/json' -H 'X-Forwarded-For: 127.0.0.1' -X POST $B/auth/login -d "{\"email\":\"rev-ip-$i-$RANDOM@teste.local\",\"password\":\"errada\"}")"; done
echo "$1 | login=$code | ip na sessão=$ip | 12 logins errados:$codes"
rm -f $J
