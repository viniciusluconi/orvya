#!/usr/bin/env bash
# Prova da manutenção nos streams, pelo nginx do demo. Uso: SCRATCH=<dir> stream-demo.sh <rótulo>
# Antes: recriar só o `app` com DATABASE_CONTROL_DIR=/tmp/orvya-control-demo (sobreposição do compose), copiar
# maint.php e pub.php para /tmp do contêiner. O volume de controle do demo não é tocado. Para o stream PHP de
# contingência, rodar com `docker compose stop realtime`. Depois: recriar o `app` sem a sobreposição.
cd "$(dirname "$0")/../../.."
S=${SCRATCH:?defina SCRATCH}
B=http://127.0.0.1:8088/api/v1; J=$S/stream.jar; : > $J
curl -s -c $J -b $J $B/auth/csrf -o /dev/null; sed -i 's/\tTRUE\t/\tFALSE\t/' $J
T=$(awk '$6=="orvya_csrf"{print $7}' $J | tail -1)
curl -s -c $J -b $J -o /dev/null -H "X-CSRF-Token: $T" -H 'Content-Type: application/json' -X POST $B/auth/login -d '{"email":"coordenador@silva.demo","password":"Orvya-Dev-2026!"}'; sed -i 's/\tTRUE\t/\tFALSE\t/' $J
pub() { docker compose exec -T app php /tmp/pub.php "$1" >/dev/null; }
maint() { docker compose exec -T -u www-data app php /tmp/maint.php "$1"; }
echo "== $1"
curl -s -N -b $J -D $S/s1.h $B/events/stream -o $S/s1.out -m 60 & P=$!
sleep 2; pub antes; sleep 1
maint on; sleep 1
t0=$(date +%s.%N); pub durante; pub durante2
wait $P; t1=$(date +%s.%N)
echo "-- stream aberto antes da manutenção (encerrou $(printf '%.1f' $(echo "$t1-$t0" | bc)) s depois do evento publicado durante):"; head -1 $S/s1.h; sed 's/^data: {"type":"synthetic","payload":{"marker":"\([a-z0-9]*\)".*/data: …marker \1…/' $S/s1.out
echo "-- abertura durante a manutenção:"; curl -s -b $J -D - $B/events/stream -m 10 | sed -n '1p;/^[Cc]ontent-[Tt]ype/p;/^retry/p;/^event/p'
echo "-- rota comum durante a manutenção:"; curl -s -b $J -o /dev/null -w '%{http_code}\n' $B/alerts
maint off
curl -s -N -b $J $B/events/stream -o $S/s2.out -m 5 & P=$!
sleep 2; pub depois; wait $P
echo "-- depois da manutenção:"; sed 's/^data: {"type":"synthetic","payload":{"marker":"\([a-z0-9]*\)".*/data: …marker \1…/' $S/s2.out
