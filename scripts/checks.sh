#!/usr/bin/env bash
# Verificações do Orvya, por nome fixo. Rodam no CI (.github/workflows/ci.yml), no contêiner de verificações (serviço
# checks do Compose). Nenhuma verificação chama serviços externos pagos.
#
# Uso: scripts/checks.sh list | all | fix backend-style | <verificação> [filtro]
#   O filtro só vale para backend-tests (--filter do PHPUnit). "fix backend-style" aplica as correções do Pint (as
#   mesmas regras que backend-style confere); é a única verificação com correção automática.
#
# Requisitos: dependências instaladas (backend/vendor, frontend/node_modules, services/*/node_modules,
# tests/e2e/node_modules) e, para backend-tests, PostgreSQL com os papéis orvya, orvya_app e orvya_admin e o banco
# orvya_test, Redis e MinIO de teste nas variáveis do ambiente (DB_HOST, REDIS_HOST, S3_ENDPOINT…). Os testes do
# backend usam PostgreSQL com RLS: nunca SQLite.
set -euo pipefail

ROOT="${CHECKS_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
TMP_DIR="${CHECKS_TMP:-${TMPDIR:-/tmp}}"
CHECKS=(backend-style backend-static backend-tests frontend-types frontend-lint frontend-tests frontend-build services-tests e2e-types)

tokens() {
  (cd "$ROOT/frontend" && pnpm --filter @orvya/tokens build >/dev/null)
}

# O relatório JUnit confirma que a suíte rodou até o fim: saída antecipada (exit dentro de um teste, falha fatal)
# não conta como aprovação, e zero testes também não.
junit_ok() {
  php -r '
    $f = $argv[1];
    if (! is_file($f)) { fwrite(STDERR, "Relatório JUnit ausente: a suíte não terminou.\n"); exit(1); }
    $x = @simplexml_load_file($f);
    if (! $x) { fwrite(STDERR, "Relatório JUnit ilegível.\n"); exit(1); }
    $s = $x->testsuite ?? $x;
    $tests = (int) $s["tests"]; $fail = (int) $s["failures"] + (int) $s["errors"];
    if ($tests < 1 || $fail > 0) { fwrite(STDERR, "JUnit: $tests teste(s), $fail falha(s) ou erro(s).\n"); exit(1); }
    echo "JUnit: $tests teste(s) aprovados.\n";
  ' "$1"
}

run() {
  local check="$1" filter="${2:-}"
  case "$check" in
    backend-style)
      (cd "$ROOT/backend" && vendor/bin/pint --test) ;;
    backend-static)
      (cd "$ROOT/backend" && vendor/bin/phpstan analyse --no-progress --memory-limit=1G) ;;
    backend-tests)
      local junit="$TMP_DIR/phpunit-$$.xml"
      rm -f "$junit"
      (cd "$ROOT/backend" && DB_DATABASE=orvya_test php artisan orvya:test-db --no-ansi)
      if [ -n "$filter" ]; then
        (cd "$ROOT/backend" && php artisan test --no-ansi --log-junit "$junit" --filter="$filter")
      else
        (cd "$ROOT/backend" && php artisan test --no-ansi --log-junit "$junit")
      fi
      junit_ok "$junit" ;;
    frontend-types)
      tokens && (cd "$ROOT/frontend" && pnpm -r typecheck) ;;
    frontend-lint)
      tokens && (cd "$ROOT/frontend" && pnpm -r lint) ;;
    frontend-tests)
      tokens && (cd "$ROOT/frontend" && pnpm test) && (cd "$ROOT" && node --test site/testes/*.test.mjs) ;;
    frontend-build)
      tokens && (cd "$ROOT/frontend" && pnpm --filter @orvya/shared build && cd apps/web && pnpm exec tsc --noEmit -p tsconfig.json \
        && pnpm exec vite build --outDir "$TMP_DIR/web-build" --emptyOutDir) ;;
    services-tests)
      tokens && (cd "$ROOT/services/engine" && npm run --silent typecheck && npm test --silent) \
        && (cd "$ROOT/services/realtime" && node test.mjs) \
        && (cd "$ROOT/services/court-browser" && npx --no-install tsc --noEmit -p tsconfig.json) ;;
    e2e-types)
      (cd "$ROOT/tests/e2e" && npx --no-install tsc --noEmit -p tsconfig.json) ;;
    *)
      echo "Verificação desconhecida: $check. Use: ${CHECKS[*]}" >&2
      return 2 ;;
  esac
}

case "${1:-}" in
  list)
    printf '%s\n' "${CHECKS[@]}" ;;
  all)
    failed=()
    for c in "${CHECKS[@]}"; do
      echo "::group::$c"
      if run "$c"; then echo "✓ $c"; else echo "✗ $c"; failed+=("$c"); fi
      echo "::endgroup::"
    done
    if [ ${#failed[@]} -gt 0 ]; then echo "Falharam: ${failed[*]}" >&2; exit 1; fi ;;
  fix)
    if [ "${2:-}" != backend-style ]; then echo "Só backend-style tem correção automática." >&2; exit 2; fi
    (cd "$ROOT/backend" && vendor/bin/pint --no-ansi) ;;
  '')
    echo "Uso: scripts/checks.sh list | all | fix backend-style | <verificação> [filtro]" >&2
    exit 2 ;;
  *)
    if [ -n "${2:-}" ] && [ "$1" != backend-tests ]; then echo "Somente backend-tests aceita filtro." >&2; exit 2; fi
    if [ -n "${2:-}" ] && ! [[ "$2" =~ ^[A-Za-z0-9_\\:.|\ -]{1,400}$ ]]; then echo "Filtro inválido." >&2; exit 2; fi
    run "$1" "${2:-}" ;;
esac
