#!/usr/bin/env bash
# Agente de troca de versão do Orvya (roda no SERVIDOR, como root, disparado pelo systemd: orvya-deploy.path).
# O Super Admin › Painel › Alterar versão grava storage/host-bridge/deploy/requests/<id>.version (+ <id>.changelog.md).
# Este script troca APP_VERSION no .env, reconstrói as imagens a partir do código desta pasta, recria TODOS os
# contêineres (o serviço setup aplica as migrations a cada subida) e devolve a situação e o log em
# storage/host-bridge/deploy/status/<id>.{status,log}. Em falha, volta à versão anterior (as imagens ficam marcadas
# com a versão, então a anterior continua disponível). Concluída a troca, ficam só as imagens da versão nova e as da
# anterior (a que estava no ar antes do pedido); as mais antigas são apagadas, com o cache de build além dos
# BUILD_CACHE_KEEP mais recentes, para o disco não encher a cada versão.
# Depois da publicação, as notas do pedido são registradas no CHANGELOG.md.
#
# O docker compose usa COMPOSE_FILE e COMPOSE_PROFILES do .env, como na instalação.
# Variáveis: DEPLOY_DRY_RUN=1 (não executa o docker), HEALTH_URL (padrão http://127.0.0.1:<APP_PORT>/api/v1/readyz),
# BUILD_CACHE_KEEP (padrão 15GB: o cache de build usado mais recentemente, que acelera a próxima versão).
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIR="$ROOT/storage/host-bridge/deploy"
REQ="$DIR/requests"
ST="$DIR/status"
DRY="${DEPLOY_DRY_RUN:-0}"
BUILD_CACHE_KEEP="${BUILD_CACHE_KEEP:-15GB}"

mkdir -p "$REQ/done" "$ST"
exec 9>"$DIR/.lock"
flock -n 9 || exit 0
cd "$ROOT" || exit 1

env_get() { sed -n "s/^$1=//p" .env 2>/dev/null | tail -1; }
APP_PORT="$(env_get APP_PORT)"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:${APP_PORT:-8088}/api/v1/readyz}"

step() { printf '\n[%s] ==> %s\n' "$(date '+%H:%M:%S')" "$*"; }
run() {
    printf '$ %s\n' "$*"
    if [[ "$DRY" == "1" ]]; then return 0; fi
    "$@"
}

set_env() { # set_env CHAVE valor (no .env, lido pela interpolação do docker compose)
    if grep -q "^$1=" .env 2>/dev/null; then
        sed -i "s|^$1=.*|$1=$2|" .env
    else
        printf '%s=%s\n' "$1" "$2" >> .env
    fi
}

wait_healthy() {
    [[ "$DRY" == "1" ]] && { echo "(simulação) $HEALTH_URL"; return 0; }
    for _ in $(seq 1 90); do
        if curl -fsS -o /dev/null "$HEALTH_URL"; then echo "OK: $HEALTH_URL"; return 0; fi
        sleep 2
    done
    echo "O aplicativo não respondeu em $HEALTH_URL"
    return 1
}

# Para os workers (Horizon) e o agendador da versão em uso antes de recriar os contêineres. Sem isso, os jobs seguem
# rodando enquanto o PostgreSQL é recriado (falha de DNS "postgres") e enquanto o setup aplica migrations e o rls.sql
# (ALTER TABLE em todas as tabelas, com deadlock contra as transações dos jobs). O Horizon termina os jobs em
# andamento dentro do stop_grace_period; o "up -d" seguinte os sobe de novo só depois do setup concluído.
stop_workers() {
    run docker compose stop horizon scheduler || true
}

deploy() { # deploy <versão>
    local version="$1" sha
    step "Versão $PREV -> $version"
    set_env APP_VERSION "$version"
    sha="$(git -c safe.directory='*' rev-parse --short HEAD 2>/dev/null || true)"
    [[ -n "$sha" ]] && set_env GIT_SHA "$sha"

    step "Atualizando imagens externas (PostgreSQL, Redis, MinIO, Mailpit...)"
    run docker compose pull --ignore-buildable --ignore-pull-failures || true

    step "Construindo as imagens do Orvya $version"
    run docker compose build --pull || return 1

    step "Parando a fila e o agendador da versão $PREV"
    stop_workers

    step "Recriando todos os contêineres com a versão $version (migrations no serviço setup)"
    run docker compose up -d --remove-orphans || return 1

    step "Aguardando o aplicativo responder"
    wait_healthy || return 1

    step "Contêineres"
    [[ "$DRY" == "1" ]] || docker compose ps --format 'table {{.Name}}\t{{.Image}}\t{{.Status}}' || true
    return 0
}

rollback() {
    step "Falhou — voltando para $PREV"
    set_env APP_VERSION "$PREV"
    [[ -n "$PREV_SHA" ]] && set_env GIT_SHA "$PREV_SHA"
    stop_workers
    run docker compose up -d --remove-orphans || true
    wait_healthy || true
}

# Imagens do Orvya (orvya-php/*) que ficam depois de uma troca concluída: as da versão no ar e as de UMA versão antiga,
# a que estava no ar antes do pedido (ou, se o pedido repetiu a versão, a mais recente entre as outras). As demais
# marcações saem, menos as que algum contêiner ainda usa; depois, as camadas sem marcação e o cache de build antigo
# (fica o usado mais recentemente, até BUILD_CACHE_KEEP, para a próxima versão não recompilar tudo). Nunca falha a troca.
prune_old_versions() { # prune_old_versions <versão no ar> <versão anterior>
    local current="$1" previous="$2" used refs ref tag
    if [[ "$DRY" == "1" ]]; then echo "(simulação) ficariam só as imagens $current e $previous e $BUILD_CACHE_KEEP de cache de build"; return 0; fi
    if [[ "$previous" == "$current" ]] || ! docker image inspect "orvya-php/backend:$previous" >/dev/null 2>&1; then
        previous="$(docker images orvya-php/backend --format '{{.CreatedAt}}\t{{.Tag}}' 2>/dev/null \
            | sort -r | cut -f2 | grep -vxF -e "$current" -e '<none>' | head -1)"
    fi
    step "Removendo versões antigas (ficam a $current e a ${previous:-nenhuma anterior})"
    used="$(docker ps -a --format '{{.Image}}' 2>/dev/null | sort -u)"
    refs="$(docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep '^orvya-php/' | grep -v ':<none>$')"
    for ref in $refs; do
        tag="${ref##*:}"
        [[ "$tag" == "$current" || ( -n "$previous" && "$tag" == "$previous" ) ]] && continue
        if grep -qxF "$ref" <<< "$used"; then echo "Em uso por um contêiner, mantida: $ref"; continue; fi
        run docker image rm "$ref" || true
    done
    run docker image prune -f || true
    step "Removendo o cache de build antigo (fica o mais recente, até $BUILD_CACHE_KEEP)"
    run docker builder prune -af --keep-storage "$BUILD_CACHE_KEEP" || true
    return 0
}

write_changelog() { # write_changelog <arquivo-da-entrada> <versão>
    local entry="$1" version="$2" tmp
    tmp="$(mktemp .CHANGELOG.md.XXXXXX)" || return 1
    {
        printf '# Histórico de versões\n\n'
        awk 'NF { for (; blanks > 0; blanks--) print ""; print; next } { blanks++ }' "$entry"
        if [[ -f CHANGELOG.md ]]; then
            awk -v heading="## [$version]" '
                NR == 1 && $0 == "# Histórico de versões" { next }
                /^## \[/ { skip = index($0, heading) == 1 }
                !skip && (printed || NF) {
                    if (!printed++) print ""
                    print
                }
            ' CHANGELOG.md
        fi
    } > "$tmp" || { rm -f "$tmp"; return 1; }
    if cmp -s "$tmp" CHANGELOG.md; then
        rm -f "$tmp"
        return 0
    fi
    chmod 644 "$tmp" && mv -f "$tmp" CHANGELOG.md
}

shopt -s nullglob
for req in "$REQ"/*.version; do
    id="$(basename "$req" .version)"
    entry="$REQ/$id.changelog.md"
    log="$ST/$id.log"
    status="$ST/$id.status"
    if [[ ! "$id" =~ ^[a-z0-9]{8,40}$ ]]; then mv -f "$req" "$REQ/done/"; continue; fi

    version="$(tr -d '[:space:]' < "$req")"
    : > "$log"
    echo running > "$status"
    chmod 644 "$log" "$status"
    PREV="$(env_get APP_VERSION)"; PREV="${PREV:-2.0.0}"
    PREV_SHA="$(env_get GIT_SHA)"

    if [[ ! "$version" =~ ^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$ ]]; then
        echo "Versão inválida: $version" >> "$log"
        echo failed > "$status"
    elif deploy "$version" >> "$log" 2>&1; then
        if [[ -f "$entry" ]] && ! write_changelog "$entry" "$version" >> "$log" 2>&1; then
            echo "Não foi possível registrar as notas no CHANGELOG.md." >> "$log"
        fi
        prune_old_versions "$version" "$PREV" >> "$log" 2>&1 || true
        step "Concluído: versão $version no ar" >> "$log"
        echo success > "$status"
    else
        rollback >> "$log" 2>&1
        echo failed > "$status"
    fi
    mv -f "$req" "$REQ/done/"
    [[ -f "$entry" ]] && mv -f "$entry" "$REQ/done/"
done
exit 0
