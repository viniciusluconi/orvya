#!/usr/bin/env bash
# Abre N streams SSE simultâneos com a mesma sessão e conta quantos recebem "event: ready" em T segundos.
# Uso: sse_capacity.sh <jar> [N=18] [T=15]
source /root/orvya-php/review/lib.sh
JAR="$1"; N="${2:-18}"; T="${3:-15}"; D=$(mktemp -d)
for i in $(seq 1 "$N"); do
  curl -s -N --max-time "$T" -b "$JAR" "$BASE/events/stream" -o "$D/$i.out" -w '%{http_code} %{time_starttransfer}\n' > "$D/$i.meta" &
done
wait
ok=0; for i in $(seq 1 "$N"); do
  if grep -q 'event: ready' "$D/$i.out"; then ok=$((ok+1)); r=ready; else r=SEM_READY; fi
  echo "stream $i: $r http=$(cut -d' ' -f1 "$D/$i.meta") 1º byte=$(cut -d' ' -f2 "$D/$i.meta")s"
done
echo "streams com ready: $ok/$N em ${T}s"
rm -rf "$D"
