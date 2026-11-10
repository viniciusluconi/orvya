# source: rlogin <email> <jar>  — login num jar próprio (os jars de review/.jars são compartilhados entre revisores)
source /root/orvya-php/review/lib.sh
rlogin() {
  local email="$1" jar="$2"; rm -f "$jar"; : > "$jar"
  _curl "$jar" "$BASE/auth/csrf" -o /dev/null
  _curl "$jar" -H "X-CSRF-Token: $(_csrf "$jar")" -H 'Content-Type: application/json' -X POST "$BASE/auth/login" -d "{\"email\":\"$email\",\"password\":\"$PASS\"}" -w ' HTTP %{http_code}\n' | tail -c 120
  _curl "$jar" "$BASE/auth/csrf" -o /dev/null
}
