#!/usr/bin/env bash
# Agente de troca de versão do Orvya (roda no SERVIDOR, como root, disparado pelo systemd: orvya-deploy.path).
# O Super Admin › Painel › Alterar versão grava storage/host-bridge/deploy/requests/<id>.version (+ <id>.changelog.md).
# Este script troca APP_VERSION no .env, reconstrói as imagens a partir do código desta pasta, recria TODOS os
# contêineres (o serviço setup aplica as migrations a cada subida) e devolve a situação e o log em
# storage/host-bridge/deploy/status/<id>.{status,log}. Em falha, volta à versão anterior (as imagens ficam marcadas
# com a versão, então a anterior continua disponível).
# As notas da versão já vêm salvas no CHANGELOG.md (e no commit) pela gaveta Alterar versão, antes do pedido; a entrada
# do pedido só é acrescentada quando a versão ainda não está no arquivo (notas salvas sem o executor de revisões).
#
# O docker compose usa COMPOSE_FILE e COMPOSE_PROFILES do .env, como na instalação.
# Variáveis: DEPLOY_DRY_RUN=1 (não executa o docker), HEALTH_URL (padrão http://127.0.0.1:<APP_PORT>/api/v1/readyz).
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIR="$ROOT/storage/host-bridge/deploy"
REQ="$DIR/requests"
ST="$DIR/status"
DRY="${DEPLOY_DRY_RUN:-0}"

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

prepend_changelog() { # prepend_changelog <arquivo-da-entrada> <versão>
    local entry="$1" version="$2" tmp
    # Entrada já salva antes do commit: nunca repete a versão.
    if [[ -f CHANGELOG.md ]] && grep -q "^## \[${version//./\\.}\]" CHANGELOG.md; then
        echo "CHANGELOG.md já tem a entrada da versão $version."
        return 0
    fi
    tmp="$(mktemp)"
    {
        printf '# Histórico de versões\n\n'
        cat "$entry"
        printf '\n'
        if [[ -f CHANGELOG.md ]]; then sed '1{/^# Histórico de versões$/d}' CHANGELOG.md | sed '1{/^$/d}'; fi
    } > "$tmp"
    mv "$tmp" CHANGELOG.md
    chmod 644 CHANGELOG.md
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
    PREV="$(env_get APP_VERSION)"; PREV="${PREV:-1.0.0}"
    PREV_SHA="$(env_get GIT_SHA)"

    if [[ ! "$version" =~ ^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$ ]]; then
        echo "Versão inválida: $version" >> "$log"
        echo failed > "$status"
    elif deploy "$version" >> "$log" 2>&1; then
        [[ -f "$entry" ]] && prepend_changelog "$entry" "$version" >> "$log"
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
