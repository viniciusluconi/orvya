#!/usr/bin/env bash
# Prova SSE: abre events/stream com a sessão A, revoga A pela sessão B e mede quando o stream encerra.
# Uso: sse_revoke.sh <jarA> <jarB> [max_s]
set -u
source /root/orvya-php/review/lib.sh
A="$1"; B="$2"; MAX="${3:-70}"
OUT=$(mktemp)
start=$(date +%s)
curl -s -N --max-time "$MAX" -b "$A" "$BASE/events/stream" -o "$OUT" -w 'fim HTTP %{http_code} após %{time_total}s\n' > "$OUT.meta" &
CPID=$!
sleep 3
SID=$(REV_JAR="$A" req GET /auth/sessions | head -1 | python3 -c 'import sys,json; d=json.load(sys.stdin); d=d.get("items",d) if isinstance(d,dict) else d; print([s["id"] for s in d if s.get("current")][0])')
echo "sessão A: ${SID:0:6}…"
REV_JAR="$B" req DELETE "/auth/sessions/$SID" | tail -1
echo "revogada em t=$(( $(date +%s) - start ))s; A agora: $(REV_JAR="$A" req GET /auth/me | tail -1)"
wait $CPID
cat "$OUT.meta"; echo "--- conteúdo do stream:"; cat "$OUT" | sed 's/^/  /'
rm -f "$OUT" "$OUT.meta"
