#!/usr/bin/env bash
# Contêiner review-checks: atende os pedidos de verificação das revisões por IA, um por vez.
#
# Protocolo (pasta compartilhada só com o executor de revisões, REVIEW_CHECKS_DIR):
#   <id>.tar  arquivos do repositório que a revisão pode usar (o executor já tirou segredos, .git e dependências);
#   <id>.req  {"check": "<nome>", "filter": "<filtro opcional>"};
#   <id>.cancel (opcional) interrompe a verificação em andamento;
#   respostas: <id>.out (saída) e <id>.status (código de saída).
#
# Isolamento: este contêiner não monta o repositório nem tem os segredos da aplicação; só fala com o PostgreSQL, o
# Redis e o MinIO de teste, numa rede sem saída externa. A cópia é extraída e testada pelo usuário "checker", sem
# permissão de escrita nas dependências instaladas na imagem nem nesta pasta. Os nomes das verificações são fixos e o
# script que as roda é o da imagem (/opt/orvya/checks.sh), não o da cópia.
set -uo pipefail

DIR="${REVIEW_CHECKS_DIR:-/var/lib/orvya/review-checks}"
WORK="${CHECKS_WORK:-/work}"
CHECKS_SH=/opt/orvya/checks.sh
TIMEOUT="${REVIEW_CHECK_TIMEOUT:-3600}"
mapfile -t CHECKS < <(bash "$CHECKS_SH" list)

mkdir -p "$DIR"
chown root:root "$DIR"
chmod 0700 "$DIR"

beat() {
  local list
  list=$(printf '"%s",' "${CHECKS[@]}")
  printf '{"at":%s,"checks":[%s]}\n' "$(date +%s)" "${list%,}" > "$DIR/.daemon.tmp" && mv -f "$DIR/.daemon.tmp" "$DIR/daemon.json"
}

as_checker() {
  setpriv --reuid=checker --regid=checker --init-groups -- "$@"
}

# Dependências instaladas na imagem: preservadas entre execuções, nunca graváveis pelo checker.
DEP_PRUNE=( -path "$WORK/backend/vendor" -o -path "$WORK/*/node_modules" -o -path "$WORK/*/*/node_modules" -o -path "$WORK/*/*/*/node_modules" )

prepare() {
  local tar="$1"
  as_checker find "$WORK" -mindepth 1 \( "${DEP_PRUNE[@]}" \) -prune -o \( -type f -o -type l \) -print0 | as_checker xargs -0r rm -f
  as_checker find "$WORK" -mindepth 1 \( "${DEP_PRUNE[@]}" \) -prune -o -type d -empty -print0 | as_checker xargs -0r rmdir -p --ignore-fail-on-non-empty 2>/dev/null
  # Extração pelo checker: um pacote adulterado não grava fora da área dele.
  as_checker tar -xf - -C "$WORK" --no-same-owner --no-same-permissions --no-overwrite-dir < "$tar" || return 1
  # Sem o .env real (que nunca sai do executor): um vazio evita o aviso do phpdotenv em cada teste.
  as_checker touch "$WORK/backend/.env"
  as_checker mkdir -p "$WORK/backend/storage/framework/cache" "$WORK/backend/storage/framework/sessions" "$WORK/backend/storage/framework/views" \
    "$WORK/backend/storage/framework/testing" "$WORK/backend/storage/logs" "$WORK/backend/storage/app" "$WORK/backend/bootstrap/cache"
}

# As dependências da imagem precisam corresponder às travas do repositório (a revisão não altera dependências).
deps_drift() {
  local f
  for f in backend/composer.lock frontend/pnpm-lock.yaml services/engine/package-lock.json services/court-browser/package-lock.json; do
    if [ -f "$WORK/$f" ] && ! cmp -s "$WORK/$f" "/opt/orvya/locks/$f"; then echo "$f"; fi
  done
}

process() {
  local id="$1" check filter code pid
  mv -f "$DIR/$id.req" "$DIR/$id.running" 2>/dev/null || return 0
  IFS=$'\t' read -r check filter < <(php -r '$d = json_decode((string) file_get_contents($argv[1]), true); echo ($d["check"] ?? ""), "\t", ($d["filter"] ?? ""), "\n";' "$DIR/$id.running")
  local out="$DIR/$id.out"
  : > "$out"
  if ! printf '%s\n' "${CHECKS[@]}" | grep -qxF -- "$check"; then
    echo "Verificação não permitida: $check" > "$out"; echo 2 > "$DIR/$id.status"; return 0
  fi
  if [ -n "$filter" ] && { [ "$check" != backend-tests ] || ! [[ "$filter" =~ ^[A-Za-z0-9_\\:.|\ -]{1,400}$ ]]; }; then
    echo "Filtro inválido." > "$out"; echo 2 > "$DIR/$id.status"; return 0
  fi
  if [ ! -f "$DIR/$id.tar" ] || ! prepare "$DIR/$id.tar" >> "$out" 2>&1; then
    echo "Não foi possível preparar a cópia do repositório para a verificação." >> "$out"; echo 3 > "$DIR/$id.status"; return 0
  fi
  rm -f "$DIR/$id.tar"
  local drift
  drift=$(deps_drift)
  if [ -n "$drift" ]; then
    { echo "As dependências do repositório mudaram desde a construção do contêiner de verificações:"; echo "$drift"
      echo "Reconstrua o serviço: docker compose --profile review build review-checks"; } >> "$out"
    echo 4 > "$DIR/$id.status"; return 0
  fi
  if ! cmp -s "$WORK/scripts/checks.sh" "$CHECKS_SH"; then
    echo "Aviso: scripts/checks.sh do repositório difere do contêiner de verificações; reconstrua review-checks para usar a versão nova." >> "$out"
  fi
  rm -rf /tmp/checker && install -d -o checker -g checker /tmp/checker /tmp/checker/cache
  # Sessão própria: o cancelamento encerra o grupo inteiro de processos.
  setsid setpriv --reuid=checker --regid=checker --init-groups -- \
    env HOME=/tmp/checker TMPDIR=/tmp/checker CHECKS_ROOT="$WORK" CHECKS_TMP=/tmp/checker CI=1 \
    timeout --kill-after=30 "$TIMEOUT" bash "$CHECKS_SH" "$check" ${filter:+"$filter"} >> "$out" 2>&1 &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [ -f "$DIR/$id.cancel" ]; then
      kill -TERM -- "-$pid" 2>/dev/null; sleep 10; kill -KILL -- "-$pid" 2>/dev/null
      echo "Verificação cancelada pelo executor." >> "$out"
      break
    fi
    beat
    sleep 2
  done
  wait "$pid"; code=$?
  [ -f "$DIR/$id.cancel" ] && code=130
  echo "$code" > "$DIR/$id.status.tmp" && mv -f "$DIR/$id.status.tmp" "$DIR/$id.status"
  rm -f "$DIR/$id.running"
}

# Execução única (CI): prepara a cópia a partir de um pacote e roda as verificações pedidas, em sequência.
#   checks-daemon.sh --once <pacote.tar> <verificação>...
if [ "${1:-}" = "--once" ]; then
  tar="$2"; shift 2
  prepare "$tar" || { echo "Não foi possível preparar a cópia do repositório." >&2; exit 3; }
  drift=$(deps_drift)
  if [ -n "$drift" ]; then echo "Dependências diferentes das travas usadas na imagem: $drift" >&2; exit 4; fi
  rm -rf /tmp/checker && install -d -o checker -g checker /tmp/checker /tmp/checker/cache
  failed=()
  for check in "$@"; do
    echo "::group::$check"
    if setpriv --reuid=checker --regid=checker --init-groups -- env HOME=/tmp/checker TMPDIR=/tmp/checker CHECKS_ROOT="$WORK" CHECKS_TMP=/tmp/checker CI=1 \
      timeout --kill-after=30 "$TIMEOUT" bash "$CHECKS_SH" "$check"; then echo "✓ $check"; else echo "✗ $check"; failed+=("$check"); fi
    echo "::endgroup::"
  done
  if [ ${#failed[@]} -gt 0 ]; then echo "Falharam: ${failed[*]}" >&2; exit 1; fi
  exit 0
fi

echo "review-checks: atendendo pedidos em $DIR (${#CHECKS[@]} verificações)."
while true; do
  beat
  for req in "$DIR"/*.req; do
    [ -e "$req" ] || continue
    id="$(basename "$req" .req)"
    if [[ ! "$id" =~ ^[0-9a-z]{26}$ ]]; then rm -f "$req"; continue; fi
    process "$id"
  done
  # Pedidos abandonados (o executor desistiu ou reiniciou) não ficam acumulando.
  find "$DIR" -maxdepth 1 -type f \( -name '*.tar' -o -name '*.out' -o -name '*.status' -o -name '*.cancel' \) -mmin +240 -delete 2>/dev/null
  sleep 1
done
