#!/usr/bin/env bash
# Helper de revisão: sessões curl contra o demo orvya-php (nginx interno 127.0.0.1:8088).
# Uso:
#   source review/lib.sh
#   login coordenador@silva.demo        # cria/renova o jar review/.jars/<email>.txt e seleciona o usuário
#   req GET /contacts                   # usa o usuário selecionado
#   req POST /contacts '{"name":"x"}'
#   as autonomo@silva.demo GET /matters # chama com outro usuário (precisa de login antes)
#   anon GET /public/settings           # sem sessão (com CSRF válido)
# ATENÇÃO: não rode `login ... | tail` (subshell perde REV_JAR); use `login x >/dev/null` ou `login x | tail` seguido de `use x`.
BASE="${BASE:-http://127.0.0.1:8088/api/v1}"
PASS="${PASS:-Orvya-Dev-2026!}"
JARDIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/.jars"
mkdir -p "$JARDIR"

# Os cookies vêm com Secure; via http o curl não os reenviaria. Tiramos a flag do jar depois de cada chamada.
_unsecure() { [ -f "$1" ] && sed -i 's/^\(\(#HttpOnly_\)\?[^\t]*\t[^\t]*\t[^\t]*\t\)TRUE\t/\1FALSE\t/' "$1"; }
_csrf() { awk '$6=="orvya_csrf"{print $7}' "$1" | tail -1; }
_curl() { local jar="$1"; shift; curl -s -m 60 -b "$jar" -c "$jar" "$@"; local rc=$?; _unsecure "$jar"; return $rc; }

use() { REV_JAR="$JARDIR/$1.txt"; }

login() {
  local email="$1" pass="${2:-$PASS}"
  use "$email"; rm -f "$REV_JAR"; : > "$REV_JAR"
  _curl "$REV_JAR" "$BASE/auth/csrf" -o /dev/null
  _curl "$REV_JAR" -H "X-CSRF-Token: $(_csrf "$REV_JAR")" -H 'Content-Type: application/json' \
    -X POST "$BASE/auth/login" -d "{\"email\":\"$email\",\"password\":\"$pass\"}" -w '\nHTTP %{http_code}\n'
  _curl "$REV_JAR" "$BASE/auth/csrf" -o /dev/null
}

# req <METHOD> <path> [json-body] [args extras do curl...]
req() {
  [ -n "${REV_JAR:-}" ] || { echo "REV_JAR vazio: rode login/use" >&2; return 1; }
  local m="$1" p="$2" b="${3:-}"; if [ $# -ge 3 ]; then shift 3; else shift $#; fi
  local t; t=$(_csrf "$REV_JAR")
  if [ -n "$b" ]; then
    _curl "$REV_JAR" -H "X-CSRF-Token: $t" -H 'Content-Type: application/json' -X "$m" "$BASE$p" -d "$b" -w '\nHTTP %{http_code}\n' "$@"
  else
    _curl "$REV_JAR" -H "X-CSRF-Token: $t" -X "$m" "$BASE$p" -w '\nHTTP %{http_code}\n' "$@"
  fi
}

# as <email> <METHOD> <path> [body] : executa com outro usuário sem trocar o selecionado
as() { local keep="${REV_JAR:-}"; use "$1"; shift; req "$@"; REV_JAR="$keep"; }

anon() {
  local j; j=$(mktemp); _curl "$j" "$BASE/auth/csrf" -o /dev/null
  local t; t=$(_csrf "$j")
  if [ -n "${3:-}" ]; then _curl "$j" -H "X-CSRF-Token: $t" -H 'Content-Type: application/json' -X "$1" "$BASE$2" -d "$3" -w '\nHTTP %{http_code}\n'
  else _curl "$j" -H "X-CSRF-Token: $t" -X "$1" "$BASE$2" -w '\nHTTP %{http_code}\n'; fi
  rm -f "$j"
}

# sql "<consulta>": psql no banco do demo (papel owner). Use só SELECT.
sql() { docker compose --project-directory /root/orvya-php exec -T postgres psql -U orvya -d orvya -At -F $'\t' -c "$1" </dev/null; }
