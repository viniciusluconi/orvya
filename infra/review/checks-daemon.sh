#!/usr/bin/env bash
# Contêiner review-checks: atende os pedidos de verificação das revisões por IA, um por vez.
#
# Protocolo (pasta compartilhada só com o executor de revisões, REVIEW_CHECKS_DIR):
#   <id>.tar  arquivos do repositório que a revisão pode usar (o executor já tirou segredos, .git e dependências);
#   <id>.req  {"check": "<nome>", "filter": "<filtro opcional>"} ou, para a correção do estilo,
#             {"op": "fix", "check": "backend-style"};
#   <id>.cancel (opcional) interrompe a verificação em andamento;
#   respostas: <id>.out (saída) e <id>.status (código de saída: 3 cópia não preparada, 4 dependências diferentes
#   das da imagem, 130 cancelada); na correção, também <id>.fixed.json com o novo conteúdo de cada arquivo PHP do
#   backend que o Pint mudou e o sha1 do conteúdo recebido (o executor só aplica se o arquivo não mudou desde o pedido).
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

# Arquivos PHP do backend com o sha1 de cada um ("before"), e depois os que mudaram, com o conteúdo novo ("after").
# Roda como o checker: não segue links e não lê nada fora da cópia.
STYLE_PHP='
  [$mode, $root, $state] = [$argv[1], rtrim($argv[2], "/"), $argv[3]];
  $skip = ["backend/vendor", "backend/storage", "backend/bootstrap/cache", "backend/node_modules"];
  $scan = function () use ($root, $skip) {
    $files = [];
    $filter = new RecursiveCallbackFilterIterator(new RecursiveDirectoryIterator("$root/backend", FilesystemIterator::SKIP_DOTS), function ($f) use ($root, $skip) {
      $rel = substr($f->getPathname(), strlen($root) + 1);
      return ! $f->isLink() && ($f->isDir() ? ! in_array($rel, $skip, true) : str_ends_with($rel, ".php"));
    });
    foreach (new RecursiveIteratorIterator($filter) as $f) {
      if ($f->isFile()) { $files[substr($f->getPathname(), strlen($root) + 1)] = sha1_file($f->getPathname()); }
    }
    return $files;
  };
  if ($mode === "before") { exit(file_put_contents($state, json_encode($scan())) === false ? 1 : 0); }
  $before = json_decode((string) file_get_contents($state), true);
  if (! is_array($before)) { exit(1); }
  $changed = [];
  foreach ($scan() as $rel => $sha) {
    if (isset($before[$rel]) && $before[$rel] !== $sha) {
      $changed[] = ["path" => $rel, "before" => $before[$rel], "content" => base64_encode((string) file_get_contents("$root/$rel"))];
    }
  }
  exit(file_put_contents($argv[4], json_encode(["files" => $changed], JSON_UNESCAPED_SLASHES)) === false ? 1 : 0);
'

# Cópia extraída e dependências conferidas; senão grava o status (3 ou 4) e devolve 1.
ready() {
  local id="$1" out="$DIR/$1.out" drift
  if [ ! -f "$DIR/$id.tar" ] || ! prepare "$DIR/$id.tar" >> "$out" 2>&1; then
    echo "Não foi possível preparar a cópia do repositório para a verificação." >> "$out"; echo 3 > "$DIR/$id.status"; return 1
  fi
  rm -f "$DIR/$id.tar"
  drift=$(deps_drift)
  if [ -n "$drift" ]; then
    { echo "As dependências do repositório mudaram desde a construção do contêiner de verificações:"; echo "$drift"
      echo "Reconstrua o serviço: docker compose --profile review build review-checks"; } >> "$out"
    echo 4 > "$DIR/$id.status"; return 1
  fi
  if ! cmp -s "$WORK/scripts/checks.sh" "$CHECKS_SH"; then
    echo "Aviso: scripts/checks.sh do repositório difere do contêiner de verificações; reconstrua review-checks para usar a versão nova." >> "$out"
  fi
  rm -rf /tmp/checker && install -d -o checker -g checker /tmp/checker /tmp/checker/cache
}

# Roda o checks.sh da imagem como o checker, numa sessão própria (o cancelamento encerra o grupo inteiro de
# processos). Devolve o código de saída (130 se cancelado).
execute() {
  local id="$1" out="$DIR/$1.out" pid code
  shift
  setsid setpriv --reuid=checker --regid=checker --init-groups -- \
    env HOME=/tmp/checker TMPDIR=/tmp/checker CHECKS_ROOT="$WORK" CHECKS_TMP=/tmp/checker CI=1 \
    timeout --kill-after=30 "$TIMEOUT" bash "$CHECKS_SH" "$@" >> "$out" 2>&1 &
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
  return "$code"
}

process() {
  local id="$1" op check filter code
  mv -f "$DIR/$id.req" "$DIR/$id.running" 2>/dev/null || return 0
  # Separador fora dos espaços do IFS: campos vazios não deslocam os seguintes.
  IFS=$'\x1f' read -r op check filter < <(php -r '$d = json_decode((string) file_get_contents($argv[1]), true); echo ($d["op"] ?? "") ?: "check", "\x1f", ($d["check"] ?? ""), "\x1f", ($d["filter"] ?? ""), "\n";' "$DIR/$id.running")
  local out="$DIR/$id.out"
  : > "$out"
  case "$op" in
    check)
      if ! printf '%s\n' "${CHECKS[@]}" | grep -qxF -- "$check"; then
        echo "Verificação não permitida: $check" > "$out"; echo 2 > "$DIR/$id.status"; return 0
      fi
      if [ -n "$filter" ] && { [ "$check" != backend-tests ] || ! [[ "$filter" =~ ^[A-Za-z0-9_\\:.|\ -]{1,400}$ ]]; }; then
        echo "Filtro inválido." > "$out"; echo 2 > "$DIR/$id.status"; return 0
      fi
      ready "$id" || return 0
      execute "$id" "$check" ${filter:+"$filter"}; code=$? ;;
    fix)
      if [ "$check" != backend-style ] || [ -n "$filter" ]; then
        echo "Só backend-style tem correção automática." > "$out"; echo 2 > "$DIR/$id.status"; return 0
      fi
      ready "$id" || return 0
      if ! as_checker php -r "$STYLE_PHP" before "$WORK" /tmp/checker/style-before.json >> "$out" 2>&1; then
        echo "Não foi possível ler a cópia do backend." >> "$out"; code=3
      else
        execute "$id" fix backend-style; code=$?
        if [ "$code" -eq 0 ] && ! { as_checker php -r "$STYLE_PHP" after "$WORK" /tmp/checker/style-before.json /tmp/checker/style-fixed.json >> "$out" 2>&1 \
            && cp /tmp/checker/style-fixed.json "$DIR/$id.fixed.json.tmp" && mv -f "$DIR/$id.fixed.json.tmp" "$DIR/$id.fixed.json"; }; then
          echo "Não foi possível montar o resultado da correção." >> "$out"; code=3
        fi
      fi ;;
    *)
      echo "Operação não permitida: $op" > "$out"; echo 2 > "$DIR/$id.status"; return 0 ;;
  esac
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
  find "$DIR" -maxdepth 1 -type f \( -name '*.tar' -o -name '*.out' -o -name '*.status' -o -name '*.cancel' -o -name '*.fixed.json' \) -mmin +240 -delete 2>/dev/null
  sleep 1
done
