#!/usr/bin/env bash
# Contêiner de verificações (serviço "checks" do Compose, perfil "checks"): roda scripts/checks.sh sobre um pacote com
# os arquivos do repositório, uma vez, e sai. É o que o CI usa (.github/workflows/ci.yml).
#
#   run-checks.sh <pacote.tar> <verificação>...
#
# Isolamento: este contêiner não monta o repositório nem tem os segredos da aplicação; só fala com o PostgreSQL, o
# Redis, o MinIO e o Mailpit de teste, numa rede sem saída externa. A cópia é extraída e testada pelo usuário
# "checker", sem permissão de escrita nas dependências instaladas na imagem. Os nomes das verificações são fixos e o
# script que as roda é o da imagem (/opt/orvya/checks.sh), não o da cópia. Códigos de saída: 1 alguma verificação
# falhou, 3 cópia não preparada, 4 dependências diferentes das travas usadas na imagem.
set -uo pipefail

WORK="${CHECKS_WORK:-/work}"
CHECKS_SH=/opt/orvya/checks.sh
TIMEOUT="${CHECK_TIMEOUT:-3600}"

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
  # Sem o .env real (que nunca entra no pacote): um vazio evita o aviso do phpdotenv em cada teste.
  as_checker touch "$WORK/backend/.env"
  as_checker mkdir -p "$WORK/backend/storage/framework/cache" "$WORK/backend/storage/framework/sessions" "$WORK/backend/storage/framework/views" \
    "$WORK/backend/storage/framework/testing" "$WORK/backend/storage/logs" "$WORK/backend/storage/app" "$WORK/backend/bootstrap/cache"
}

# As dependências da imagem precisam corresponder às travas do repositório.
deps_drift() {
  local f
  for f in backend/composer.lock frontend/pnpm-lock.yaml services/engine/package-lock.json services/court-browser/package-lock.json; do
    if [ -f "$WORK/$f" ] && ! cmp -s "$WORK/$f" "/opt/orvya/locks/$f"; then echo "$f"; fi
  done
}

if [ $# -lt 2 ]; then
  echo "Uso: run-checks.sh <pacote.tar> <verificação>... (verificações: $(bash "$CHECKS_SH" list | tr '\n' ' '))" >&2
  exit 2
fi
tar="$1"; shift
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
